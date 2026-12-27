import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { addDays } from "@lifewright/app/dates";

import { MOCK_ACCOUNT_IDS } from "#/bank/mock";

import type { AffordVerdict, Snapshot, TxRow } from "../contract";
import { alexPlans, mockSnapshot } from "./fixture";
import { engine } from "./index";

const at = (d: string, overrides: Partial<Snapshot> = {}) =>
	mockSnapshot(new Date(`${d}T10:00:00Z`), overrides);
const DATES = ["2026-11-17", "2026-12-15", "2027-03-10", "2027-07-01"];

/** Every number finite, no "undefined" or "NaN" in any string. */
function assertClean(value: unknown, path = "$"): void {
	if (typeof value === "number")
		assert.ok(Number.isFinite(value), `${path} is ${value}`);
	else if (typeof value === "string")
		assert.ok(
			!/undefined|NaN|Infinity|\[object/.test(value),
			`${path}: "${value}"`,
		);
	else if (Array.isArray(value))
		for (const [i, v] of value.entries()) assertClean(v, `${path}[${i}]`);
	else if (value && typeof value === "object")
		for (const [k, v] of Object.entries(value)) assertClean(v, `${path}.${k}`);
}

function tx(base: TxRow, patch: Partial<TxRow>): TxRow {
	return {
		...base,
		id: `test-${Math.random().toString(36).slice(2)}`,
		...patch,
	};
}

describe("safe to spend", () => {
	for (const d of DATES)
		it(`breakdown adds up on ${d}`, () => {
			const v = engine.today(at(d));
			const sts = v.safeToSpend;
			assert.equal(
				sts.breakdown.reduce((t, b) => t + b.amountCents, 0),
				sts.periodCents,
			);
			assert.equal(sts.perDayCents, Math.round(sts.periodCents / v.daysLeft));
			if (sts.periodCents >= 0) assert.ok(sts.weekCents <= sts.periodCents);
			assert.ok(v.daysLeft >= 1);
			assert.equal(v.nextPayday, addDays(engine.month(at(d)).end, 1));
		});

	it("goes red and pushes R3 when the main account cannot cover what is promised", () => {
		const base = at("2026-11-17");
		const accounts = base.accounts.map((a) =>
			a.role === "main"
				? { ...a, balanceCents: 5_000, availableCents: 5_000 }
				: a,
		);
		const s = { ...base, accounts };
		const v = engine.today(s);
		assert.ok(v.safeToSpend.periodCents < 0);
		assert.equal(v.safeToSpend.status, "alert");
		const r3 = engine.nudges(s).find((n) => n.rule === "R3");
		assert.ok(r3?.push);
		assert.equal(v.nudges[0]?.rule, "R3");
	});
});

describe("savings rate and flows", () => {
	it("keeps pockets, the loan and exceptional income out of the savings rate", () => {
		const base = at("2026-11-17");
		const before = engine.month(base);
		const main =
			base.transactions.find(
				(t) =>
					t.accountId === MOCK_ACCOUNT_IDS.main &&
					t.bookingDate === "2026-11-17",
			) ?? (base.transactions[0] as TxRow);
		const extra: TxRow[] = [
			tx(main, {
				amountCents: -40_000,
				category: "SAVINGS",
				envelope: null,
				internalTransfer: true,
				description: "To pocket GBP Savings",
				status: "booked",
			}),
			tx(main, {
				amountCents: -20_000,
				category: "DEBT",
				envelope: null,
				isDebtRepayment: true,
				description: "To Sam: Loan repayment",
				counterparty: "Sam",
				status: "booked",
			}),
			tx(main, {
				amountCents: 50_000,
				category: "INCOME",
				envelope: null,
				exceptional: true,
				description: "Payment from a friend",
				status: "booked",
			}),
		];
		const after = engine.month({
			...base,
			transactions: [...extra, ...base.transactions],
		});
		assert.equal(after.savingsRate.actual, before.savingsRate.actual);
		assert.equal(after.flow.inCents, before.flow.inCents);
		assert.equal(after.flow.outCents, before.flow.outCents);
		assert.equal(after.flow.setAsideCents, before.flow.setAsideCents + 60_000);
		assert.equal(
			after.flow.exceptionalInCents,
			before.flow.exceptionalInCents + 50_000,
		);
	});

	it("splits the yearly bonus out of the pay it came with", () => {
		const s = at("2027-01-05");
		const dec = engine.month(s, "2026-12");
		assert.equal(dec.start, "2026-11-30");
		assert.equal(dec.flow.exceptionalInCents, 90_000);
		// the pay of £2,150 plus £120 of meal vouchers
		assert.equal(dec.flow.inCents, 227_000);
		assert.equal(
			dec.savingsRate.actual,
			(dec.flow.inCents - dec.flow.outCents) / dec.flow.inCents,
		);
	});

	it("counts meal vouchers in income and in groceries", () => {
		const v = engine.month(at("2027-03-10"), "2027-02");
		const groceries = v.envelopes.find((e) => e.envelope === "groceries");
		assert.equal(groceries?.planCents, 26_000 + 12_000);
		assert.ok((groceries?.spentCents ?? 0) >= 12_000);
	});

	it("counts a month's own meal vouchers instead of the monthly amount, that month only", () => {
		const base = at("2026-12-15");
		const withMonth = (cents: number) =>
			at("2026-12-15", {
				settings: {
					...base.settings,
					mealVouchersByMonth: { "2026-12": cents },
				},
			});
		const groceriesOf = (s: Snapshot, m: string) =>
			engine.month(s, m).envelopes.find((e) => e.envelope === "groceries");
		const s = withMonth(7_000);
		const usual = groceriesOf(base, "2026-12");
		const own = groceriesOf(s, "2026-12");
		assert.ok(usual?.mealVouchers && own?.mealVouchers);
		// plan line: the main account's line plus this month's £70, not the usual £120
		assert.equal(own.mealVouchers.planCents, 7_000);
		assert.equal(own.planCents, usual.planCents - 5_000);
		// spent on the card, pro rata over the month's days on the month's own amount
		const dec = engine.month(s, "2026-12");
		const total = 31; // 30 Nov to 30 Dec
		const elapsed = 16; // 30 Nov to 15 Dec
		assert.equal(dec.start, "2026-11-30");
		assert.equal(
			own.mealVouchers.spentCents,
			Math.round((7_000 * elapsed) / total),
		);
		assert.equal(
			own.spentCents - own.mealVouchers.spentCents,
			(usual.spentCents ?? 0) - usual.mealVouchers.spentCents,
		);
		// income: £50 less of vouchers that month
		assert.equal(
			dec.flow.inCents,
			engine.month(base, "2026-12").flow.inCents - 5_000,
		);
		// the month before keeps the monthly amount
		assert.equal(
			groceriesOf(s, "2026-11")?.mealVouchers?.planCents,
			base.settings.mealVouchersMonthlyCents,
		);
		// 0: no vouchers that month, the groceries plan is the main account's line alone
		const none = groceriesOf(withMonth(0), "2026-12");
		assert.equal(none?.mealVouchers, undefined);
		assert.equal(none?.planCents, usual.planCents - 12_000);
	});
});

describe("envelopes", () => {
	it("carries provisions over from month to month", () => {
		const s = at("2027-03-10");
		for (const [prevKey, key] of [
			["2027-01", "2027-02"],
			["2027-02", "2027-03"],
		] as const) {
			const prev = engine
				.month(s, prevKey)
				.envelopes.find((e) => e.envelope === "family_travel");
			const cur = engine
				.month(s, key)
				.envelopes.find((e) => e.envelope === "family_travel");
			assert.ok(prev && cur);
			assert.equal(
				cur.availableCents,
				Math.max(0, prev.availableCents - prev.spentCents) + cur.planCents,
			);
		}
	});

	it("fills a provision's pot from the month of the first plan, not from the bank's older months", () => {
		const start = alexPlans().find((p) => p.id === "plan-studio");
		assert.ok(start);
		const s = at("2026-12-10", {
			plans: [{ ...start, effectiveMonth: "2026-11" }],
		});
		const pot = (m: string) =>
			engine.month(s, m).envelopes.find((e) => e.envelope === "family_travel");
		const nov = pot("2026-11");
		assert.ok(nov);
		assert.equal(nov.availableCents, nov.planCents);
		assert.ok((pot("2026-12")?.availableCents ?? 0) <= 2 * nov.planCents);
	});

	it("never shows a provision red while its pot covers the spending", () => {
		for (const d of DATES) {
			const v = engine.month(at(d));
			for (const e of v.envelopes.filter((x) => x.kind === "provision"))
				if (e.spentCents <= e.availableCents)
					assert.notEqual(e.status, "alert", `${d} ${e.envelope}`);
		}
	});

	it("explains the gap with envelopes and merchants", () => {
		const v = engine.month(at("2026-11-17"));
		assert.ok(v.explanation.length >= 1);
		assertClean(v.explanation);
	});
});

describe("recurring", () => {
	it("finds the yearly Amazon Prime and the monthly subscriptions", () => {
		const items = engine.recurring(at("2026-11-17"));
		const by = (m: string) => items.find((r) => r.merchant === m);
		const prime = by("Amazon Prime");
		assert.equal(prime?.cadence, "yearly");
		assert.equal(prime?.amountCents, 9_500);
		assert.equal(prime?.nextDay, "2027-09-17");
		for (const m of [
			"Spotify",
			"Netflix",
			"OpenAI",
			"Peak Gym",
			"Northside Lettings",
			"Bright Energy",
			"City Transport Pass",
		])
			assert.equal(by(m)?.cadence, "monthly", m);
		assert.equal(by("Spotify")?.annualCents, 1_199 * 12);
		assert.equal(by("Spotify")?.stopped, false);
		assert.equal(by("Tesco"), undefined);
	});

	it("flags a recent price change", () => {
		const netflix = engine
			.recurring(at("2027-04-10"))
			.find((r) => r.merchant === "Netflix");
		assert.deepEqual(netflix?.priceChange, {
			fromCents: 1_099,
			toCents: 1_399,
		});
		assert.equal(netflix?.amountCents, 1_399);
	});
});

/** Alex has a loan and follows zakat, so both views are there. */
const loanOf = (s: Snapshot) => {
	const { debt } = engine.goals(s);
	assert.ok(debt);
	return debt;
};
const zakatOf = (s: Snapshot) => {
	const { zakat } = engine.goals(s);
	assert.ok(zakat);
	return zakat;
};

describe("the loan", () => {
	it("totals match the loan transfers", () => {
		for (const d of DATES) {
			const s = at(d);
			const out = s.transactions
				.filter((t) => t.description.startsWith("To Sam") && t.amountCents < 0)
				.reduce((t, x) => t - x.amountCents, 0);
			const debt = loanOf(s);
			assert.equal(debt.repaidCents, out, d);
			assert.equal(debt.leftCents, 240_000 - out);
			assert.equal(
				debt.payments.length,
				s.transactions.filter((t) => t.description.startsWith("To Sam")).length,
			);
		}
	});

	it("is neutral before its schedule starts in February 2027", () => {
		assert.equal(loanOf(at("2026-11-17")).status, "neutral");
		const later = loanOf(at("2027-03-10"));
		assert.notEqual(later.status, "neutral");
		assert.ok(later.monthsLeftAtPace !== null && later.monthsLeftAtPace > 0);
	});

	it("counts a manual cash repayment", () => {
		const base = at("2027-03-10");
		const s = {
			...base,
			manual: [
				{
					id: "m1",
					kind: "debt_repayment" as const,
					day: "2027-03-05",
					amountCents: 10_000,
					label: "Cash",
					envelope: null,
					note: null,
				},
			],
		};
		assert.equal(loanOf(s).repaidCents, loanOf(base).repaidCents + 10_000);
	});
});

describe("zakat", () => {
	it("shows both readings until they decide", () => {
		const z = zakatOf(at("2026-12-15"));
		assert.equal(z.decided, false);
		assert.deepEqual(
			z.readings.map((r) => r.basis),
			["silver", "gold"],
		);
		assert.equal(z.readings[0]?.nisabCents, Math.round(595 * 1.1 * 100));
		assert.equal(z.readings[1]?.nisabCents, Math.round(85 * 92 * 100));
		for (const r of z.readings) {
			if (r.aboveNisab)
				assert.equal(r.estimatedDueCents, Math.round(r.zakatableCents * 0.025));
			else assert.equal(r.estimatedDueCents, 0);
			if (r.hawlStart) assert.equal(r.dueDay, addDays(r.hawlStart, 354));
		}
		assertClean(z);
	});

	it("shows one reading once decided, with debts deducted when chosen", () => {
		const base = at("2027-03-10");
		const settings = {
			...base.settings,
			zakat: {
				...base.settings.zakat,
				nisab: "silver" as const,
				continuity: "start_end" as const,
				deductDebts: true,
			},
		};
		const z = zakatOf({ ...base, settings });
		assert.equal(z.decided, true);
		assert.equal(z.readings.length, 1);
		assert.equal(z.deductedDebtCents, loanOf(base).leftCents);
		const plain = zakatOf(base).readings[0];
		assert.ok(
			(z.readings[0]?.zakatableCents ?? 0) <= (plain?.zakatableCents ?? 0),
		);
	});
});

describe("nudges", () => {
	for (const d of DATES)
		it(`are few, unique and well written on ${d}`, () => {
			const s = at(d);
			const all = engine.nudges(s);
			const today = engine.today(s).nudges;
			assert.ok(today.length <= 3);
			assert.equal(new Set(all.map((n) => n.key)).size, all.length);
			assert.equal(new Set(today.map((n) => n.key)).size, today.length);
			const push = new Set(["E1", "E3", "F1", "F2", "F5", "R3"]);
			for (const n of all) {
				assertClean(n);
				assert.equal(n.push, push.has(n.rule), n.key);
				assert.ok(!n.message.includes("!"), n.message);
				assert.ok(n.actions.length >= 1);
				assert.ok(
					!/£\d{4,}/.test(n.message),
					`amount without thousands separator: ${n.message}`,
				);
				assert.ok(
					!/£\d+,\d{1,2}\b(?!\d)/.test(n.message),
					`amount with a decimal comma: ${n.message}`,
				);
			}
			// alerts first
			const sev = { alert: 0, watch: 1, info: 2, good: 3, neutral: 4 };
			for (let i = 1; i < all.length; i++)
				assert.ok(
					sev[(all[i - 1] as (typeof all)[0]).status] <=
						sev[(all[i] as (typeof all)[0]).status],
				);
		});

	it("respects dismissed entries", () => {
		const base = at("2026-11-17");
		const first = engine.nudges(base)[0];
		assert.ok(first);
		const s = {
			...base,
			nudgeLog: [
				{
					key: first.key,
					firstSeenAt: base.now,
					pushedAt: null,
					dismissedAt: base.now,
				},
			],
		};
		assert.ok(!engine.nudges(s).some((n) => n.key === first.key));
	});

	it("shows a win when nothing is wrong", () => {
		const v = engine.today(at("2027-07-01"));
		assert.ok(v.nudges.some((n) => n.win));
	});

	it("pushes E1 when payday passed without the savings transfer", () => {
		const base = at("2027-02-01");
		const transactions = base.transactions.filter(
			(t) => !(t.category === "SAVINGS" && t.bookingDate >= "2027-01-29"),
		);
		const e1 = engine
			.nudges({ ...base, transactions })
			.find((n) => n.rule === "E1");
		assert.ok(e1?.push);
		assert.match(e1.message, /£515/);
		assert.ok(engine.nudges(base).some((n) => n.rule === "E2" && n.win));
	});

	it("pushes E3 when the pay is well above the expected net, in the words of the country", () => {
		const plans = alexPlans().map((p) =>
			p.id === "plan-raise" ? { ...p, expectedNetCents: 220_000 } : p,
		);
		const e3 = (country: string) =>
			engine
				.nudges(at("2027-02-05", { plans, country }))
				.find((n) => n.rule === "E3");
		assert.ok(e3("GB")?.push);
		assert.match(e3("GB")?.message ?? "", /payslip/);
		assert.match(e3("FR")?.message ?? "", /impots\.gouv/);
	});

	it("flags interest and split payments, only for someone who refuses interest", () => {
		const base = at("2026-07-10");
		const main = base.transactions[0] as TxRow;
		const split = tx(main, {
			amountCents: -9_900,
			category: "SHOPPING",
			envelope: "personal",
			description: "KLARNA PAYMENT 2 OF 3",
			merchant: "Klarna",
			internalTransfer: false,
			bookingDate: "2026-07-08",
		});
		const interest = tx(main, {
			amountCents: 184,
			category: "INCOME",
			envelope: null,
			description: "Savings interest",
			merchant: "Savings interest",
			internalTransfer: false,
			bookingDate: "2026-07-09",
		});
		const s = {
			...base,
			transactions: [interest, split, ...base.transactions],
		};
		const nudges = engine.nudges(s);
		assert.ok(nudges.find((n) => n.rule === "F2")?.push);
		const f1 = nudges.find((n) => n.rule === "F1");
		assert.ok(f1?.push);
		assert.match(f1.message, /£1\.84/);
		// interest is no income
		assert.equal(engine.month(s).flow.inCents, engine.month(base).flow.inCents);
		const settings = {
			...s.settings,
			rules: { interestFree: false, zakat: false },
		};
		assert.ok(
			!engine
				.nudges({ ...s, settings })
				.some((n) => n.rule === "F1" || n.rule === "F2"),
		);
	});

	it("warns 14 days before the bank consent expires", () => {
		const base = at("2026-11-17");
		const consent = { ...base.consent, validUntil: "2026-11-28T10:00:00.000Z" };
		const f5 = engine.nudges({ ...base, consent }).find((n) => n.rule === "F5");
		assert.ok(f5?.push);
		assert.match(f5.message, /Sat 28 Nov/);
	});
});

describe("history and review", () => {
	for (const d of DATES)
		it(`never paints the past red (${d})`, () => {
			const s = at(d);
			const h = engine.history(s);
			assert.ok(h.length <= 12 && h.length > 0);
			assert.ok(
				h.every(
					(p) =>
						p.verdict === "good" ||
						p.verdict === "watch" ||
						p.verdict === "neutral",
				),
			);
			for (let i = 1; i < h.length; i++)
				assert.ok(
					(h[i - 1] as (typeof h)[0]).month < (h[i] as (typeof h)[0]).month,
				);
			const r = engine.review(s);
			assert.equal(r.successCount.total, h.length);
			assert.equal(
				r.successCount.good,
				h.filter((p) => p.verdict === "good").length,
			);
			assert.ok(r.toConfirm.length <= 10);
			assert.ok(r.questions.length === 3);
			assert.match(
				r.progressLine,
				/^## \w{3} \d{1,2} \w{3,4} \d{4}: review of \w+ \d{4}\n/,
			);
			// no dash used as punctuation in the journal line
			assert.ok(!/ [-–—] /.test(r.progressLine), r.progressLine);
			assertClean(r);
		});

	it("derives the planned net worth from the plan versions and the expected one-offs", () => {
		const h = engine.history(at("2027-03-10"));
		const planned = (m: string) =>
			h.find((p) => p.month === m)?.plannedNetWorthCents as number;
		// from the starting point (October 2026, minus £1,150): November keeps 410 + 75 and the bonus of
		// 30/11 (£900, paid with the closing pay); December and January, still at the old pay, keep £485;
		// February keeps 515 + 300
		assert.equal(planned("2026-11"), (-1_150 + 485 + 900) * 100);
		assert.equal(planned("2026-12") - planned("2026-11"), 48_500);
		assert.equal(planned("2027-01") - planned("2026-12"), 48_500);
		assert.equal(planned("2027-02") - planned("2027-01"), 81_500);
		// a plan change moves the trajectory with it: no stored row can go stale
		const s = at("2027-03-10");
		const raised = engine.history({
			...s,
			plans: s.plans.map((p) =>
				p.effectiveMonth === "2026-12"
					? { ...p, savingsTargetCents: p.savingsTargetCents + 10_000 }
					: p,
			),
			// a stored row after the start is ignored
			trajectory: [...s.trajectory, { month: "2027-01", netWorthCents: 0 }],
		});
		assert.equal(
			raised.find((p) => p.month === "2027-02")?.plannedNetWorthCents,
			planned("2027-02") + 2 * 10_000,
		);
		assert.equal(
			h.find((p) => p.month === "2026-05")?.plannedNetWorthCents,
			null,
		);
	});

	it("closes a month consistently with the month view", () => {
		for (const d of DATES) {
			const s = at(d);
			const key = engine.history(s).at(-1)?.month as string;
			const close = engine.closeMonth(s, key);
			const view = engine.month(s, key);
			assert.equal(close.incomeCents, view.flow.inCents);
			assert.equal(close.spentCents, view.flow.outCents);
			assert.equal(close.savingsRate, view.savingsRate.actual);
			assert.equal(
				close.savedCents + close.debtRepaidCents,
				view.flow.setAsideCents,
			);
			assert.equal(close.exceptionalInCents, view.flow.exceptionalInCents);
			assert.deepEqual(
				close.envelopes,
				view.envelopes.map((e) => ({
					envelope: e.envelope,
					planCents: e.planCents,
					spentCents: e.spentCents,
				})),
			);
		}
	});
});

describe("can I afford it", () => {
	const rank: Record<AffordVerdict, number> = {
		yes: 0,
		yes_from_envelope: 1,
		wait: 2,
		choice: 2,
		no: 3,
	};
	for (const d of DATES)
		it(`gets stricter as the amount grows (${d})`, () => {
			const s = at(d);
			const amounts = [
				500, 2_000, 5_000, 15_000, 40_000, 100_000, 300_000, 1_000_000,
				5_000_000,
			];
			const verdicts = amounts.map(
				(a) =>
					engine.canIAfford(s, { amountCents: a, envelope: "groceries" })
						.verdict,
			);
			for (let i = 1; i < verdicts.length; i++)
				assert.ok(
					rank[verdicts[i] as AffordVerdict] >=
						rank[verdicts[i - 1] as AffordVerdict],
					verdicts.join(","),
				);
			assert.ok(new Set(verdicts).size >= 2, verdicts.join(","));
			assert.equal(verdicts.at(-1), "no");
			const small = engine.canIAfford(s, {
				amountCents: 500,
				envelope: "groceries",
			});
			assert.equal(
				small.hoursOfLife,
				Math.round((500 / s.settings.hourlyRateCents) * 10) / 10,
			);
			// "Safe to spend", or "Safe to spend if paid today" when the answer is not yes (17 Nov, already short)
			const sts = small.effects.find((e) =>
				e.label.startsWith("Safe to spend"),
			);
			assert.equal(sts?.afterCents, (sts?.beforeCents ?? 0) - 500);
			const wait = engine.canIAfford(s, { amountCents: 300_000 });
			if (wait.verdict === "wait")
				assert.ok(wait.waitMonths || (wait.waitUntil ?? "") > s.today);
			assertClean(wait);
		});

	it("answers yes from a goal that holds the money", () => {
		const base = at("2026-11-17");
		const goals = base.goals.map((g) =>
			g.id === "goal-coat" ? { ...g, manualCents: 8_000 } : g,
		);
		const a = engine.canIAfford(
			{ ...base, goals },
			{ amountCents: 7_000, goalId: "goal-coat" },
		);
		assert.equal(a.verdict, "yes");
		assert.ok(a.effects.some((e) => e.label === "Winter coat"));
	});
});

describe("stars and goals", () => {
	it("shows the three stars with formatted values", () => {
		const v = engine.today(at("2026-11-17"));
		assert.deepEqual(
			v.stars.map((s) => s.id),
			["savings_rate", "emergency_months", "debt_left"],
		);
		assert.match(v.stars[0]?.display ?? "", /^\d+%$/);
		assert.match(v.stars[1]?.display ?? "", /^\d+\.\d\u00a0months?$/);
		assert.match(v.stars[2]?.display ?? "", /^£2,250$/);
		assert.equal(v.isDemo, true);
		assert.equal(v.freshness.stale, false);
	});

	it("keeps the big project inactive until October 2027 and lists emergency milestones", () => {
		const g = engine.goals(at("2026-11-17")).goals;
		const project = g.find((x) => x.goal.id === "goal-project");
		assert.equal(project?.active, false);
		assert.equal(project?.status, "neutral");
		const firstLevel = g.find((x) => x.goal.id === "goal-emergency");
		assert.equal(firstLevel?.milestones?.length, 3);
		assert.equal(
			g.find((x) => x.goal.id === "goal-project")?.currentCents,
			at("2026-11-17").accounts.find((a) => a.role === "project")?.balanceCents,
		);
	});
});

describe("60 consecutive days", () => {
	it("no view throws and no number is NaN", () => {
		for (let i = 0; i < 60; i++) {
			const d = addDays("2026-11-10", i);
			const s = at(d);
			const views = {
				today: engine.today(s),
				month: engine.month(s),
				goals: engine.goals(s),
				recurring: engine.recurring(s),
				history: engine.history(s),
				review: engine.review(s),
				weekly: engine.weekly(s),
				nudges: engine.nudges(s),
				afford: engine.canIAfford(s, { amountCents: 12_345 }),
				close: engine.closeMonth(s, engine.month(s).month),
				plan: engine.planFor(s, engine.month(s).month),
			};
			assertClean(views, d);
			assert.ok(views.today.nudges.length <= 3, d);
			assert.equal(views.month.month, engine.monthOf(s, d).month);
		}
	});

	it("works on a day inside a month without salary", () => {
		const s = at("2026-05-15");
		const v = engine.today(s);
		assert.equal(v.month, "2026-05");
		assertClean({
			v,
			m: engine.month(s),
			r: engine.review(s),
			g: engine.goals(s),
		});
	});
});

describe("empty snapshot", () => {
	it("a new owner with no data gets views, not errors", () => {
		const base = at("2026-11-17");
		const s: Snapshot = {
			...base,
			accounts: [],
			transactions: [],
			dailyBalances: [],
			plans: [],
			goals: [],
			expected: [],
			trajectory: [],
			lastSyncAt: null,
			consent: { status: "none", validUntil: null, aspsp: null },
		};
		const views = {
			today: engine.today(s),
			month: engine.month(s),
			goals: engine.goals(s),
			recurring: engine.recurring(s),
			history: engine.history(s),
			review: engine.review(s),
			weekly: engine.weekly(s),
			afford: engine.canIAfford(s, { amountCents: 1_000 }),
		};
		assertClean(views);
		assert.equal(views.today.freshness.stale, true);
		assert.equal(views.month.month, "2026-11");
	});
});
