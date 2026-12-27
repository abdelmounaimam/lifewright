// Can I afford it: never a yes without the cash, the reserved pots while short, waits until payday or on
// the pot, the savings route behind the emergency and safety funds, dated yeses, and the answer's fields.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AffordVerdict, EnvelopeId, Snapshot } from "../contract";
import { planLine } from "./budget";
import { ctxOf } from "./context";
import { addMonths } from "./dates";
import { engine } from "./index";
import { safeToSpend } from "./safe-to-spend";
import { shortfallPlan } from "./shortfall";
import { at, DATES, days, highFirstLevel, NOW, sp } from "./test-kit";

/** A day of a short month: £199 missing, £350 still to transfer to savings, £424 in the family pot, £22 in
 * Unexpected. */
const SHORT = "2026-10-16";
const CASH_DATES = [
	SHORT,
	"2026-11-17",
	"2026-11-30",
	"2026-12-02",
	"2027-01-02",
	"2027-02-20",
	"2027-06-20",
	"2027-07-03",
];
const RESERVED_IDS = new Set<EnvelopeId>([
	"family_travel",
	"unexpected",
	"giving",
]);
const familyLeft = (s: Snapshot) =>
	Math.max(
		0,
		engine.month(s).envelopes.find((e) => e.envelope === "family_travel")
			?.leftCents ?? 0,
	);

describe("never a yes without the cash", () => {
	it("safe to spend −£199: £90 that touches flexible money is not a yes, and the shortfall is named", () => {
		const s = at(SHORT);
		assert.ok(engine.today(s).safeToSpend.periodCents < 0);
		// Eating out is flexible money, so not now
		const a = engine.canIAfford(s, {
			amountCents: 9_000,
			envelope: "going_out",
		});
		assert.ok(!NOW.has(a.verdict), a.verdict);
		// the shortfall is a field, never a reason
		assert.equal(a.shortfallCents, -engine.today(s).safeToSpend.periodCents);
		assert.match(
			a.shortfall?.lead ?? "",
			/^You are still £199 short this month\.$/,
		);
		assert.ok(!a.reasons.some((x) => /short/.test(x)), a.reasons.join(" / "));
		const row = a.effects[0];
		assert.equal(row?.label, "Safe to spend if paid today");
		assert.equal(row?.afterCents, (row?.beforeCents ?? 0) - 9_000);
		// while short no pot covers another envelope (Personal waits)...
		for (const envelope of [undefined, "personal"] as const)
			assert.ok(
				!NOW.has(
					engine.canIAfford(s, { amountCents: 9_000, envelope }).verdict,
				),
				envelope,
			);
		// ...but a pot pays for its own purpose, safe to spend does not move: a yes from the pot,
		// with the shortfall said
		// (£20: Unexpected holds £22, and no other pot tops it up while short)
		for (const envelope of ["unexpected", "family_travel"] as const) {
			const p = engine.canIAfford(s, { amountCents: 2_000, envelope });
			assert.ok(NOW.has(p.verdict), `${envelope}: ${p.verdict}`);
			const r = p.effects[0];
			assert.equal(r?.label, "Safe to spend");
			assert.equal(r?.afterCents, r?.beforeCents);
			assert.match(p.shortfall?.lead ?? "", /still £199 short this month/);
		}
	});
	for (const d of CASH_DATES)
		it(`a yes always leaves safe to spend at zero or above, or untouched, rows as the text says (${d})`, () => {
			const s = at(d);
			for (const envelope of [
				undefined,
				"going_out",
				"groceries",
				"unexpected",
				"family_travel",
			] as const)
				for (const amt of [1_000, 3_000, 9_000, 30_000]) {
					const a = engine.canIAfford(s, { amountCents: amt, envelope });
					if (!NOW.has(a.verdict)) continue;
					const row = a.effects[0];
					assert.equal(row?.label, "Safe to spend");
					assert.ok(
						row?.afterCents === row?.beforeCents ||
							(row?.afterCents ?? -1) >= 0,
						`${envelope} ${amt}`,
					);
				}
		});
	it("money from Unexpected is already kept inside safe to spend: not taken twice, real amount shown", () => {
		const s = at("2027-02-20");
		const a = engine.canIAfford(s, {
			amountCents: 2_000,
			envelope: "unexpected",
		});
		assert.equal(a.verdict, "yes");
		const sts = a.effects[0];
		assert.equal(sts?.afterCents, sts?.beforeCents);
		const env = a.effects.find((e) => e.label.startsWith("Unexpected"));
		const real = engine
			.month(s)
			.envelopes.find((e) => e.envelope === "unexpected");
		assert.equal(
			env?.beforeCents,
			(real?.availableCents ?? 0) - (real?.spentCents ?? 0),
		);
		assert.equal(env?.afterCents, (env?.beforeCents ?? 0) - 2_000);
	});
	it("R3 speaks of promised money and only offers what closes the gap", () => {
		const r3 = engine.nudges(at(SHORT)).find((n) => n.rule === "R3");
		assert.ok(r3);
		assert.match(
			r3.message,
			/already promised \(savings transfer, envelopes, expected one-offs, buffer\)/,
		);
		// the only word of the fund is what a smaller transfer delays, never a draw on it
		assert.ok(
			!/emergency fund/.test(
				r3.message.replace(", which delays the emergency fund", ""),
			),
			r3.message,
		);
		assert.ok(!/pause/i.test(r3.message), r3.message);
		// £199 short: the transfer of £350 and the family pot of £424 close it, Unexpected (£22) does not
		assert.match(r3.message, /£199 less to savings/);
		assert.match(r3.message, /£199 from the Family, travel & gifts envelope/);
		assert.ok(!/Unexpected/.test(r3.message), r3.message);
	});
});

describe("a reserved pot pays while safe to spend is negative", () => {
	const s = at(SHORT);
	it("£40 from Family, travel & gifts: yes from the pot, safe to spend unchanged, the shortfall first", () => {
		assert.ok(engine.today(s).safeToSpend.periodCents < 0);
		const a = engine.canIAfford(s, {
			amountCents: 4_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "yes");
		assert.equal(a.waitUntil, null);
		const sts = a.effects[0];
		assert.equal(sts?.label, "Safe to spend");
		assert.equal(sts?.afterCents, sts?.beforeCents);
		const pot = a.effects.find((e) => e.label.startsWith("Family"));
		assert.equal(pot?.afterCents, (pot?.beforeCents ?? 0) - 4_000);
		const why = a.reasons.join(" / ");
		assert.match(why, /paid from the pot, safe to spend does not move/);
		assert.match(
			a.shortfall?.lead ?? "",
			/^You are still £199 short this month\.$/,
		);
		assert.ok(!/short this month/.test(why), why);
		// R3 offers the same pot to close the gap: what is left of it for that, with the numbers
		assert.match(
			why,
			/Family, travel & gifts is also one way to close that gap: after these £40 it has £384 left, still enough for the £199/,
		);
	});
	it("a bigger draw on the pot says it no longer covers the gap", () => {
		const a = engine.canIAfford(s, {
			amountCents: 30_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "yes");
		assert.match(
			a.reasons.join(" / "),
			// and says plainly who closes the rest: a smaller savings transfer
			/after these £300 it has £124 left, so £75\.29 of the gap has to come from moving £75\.29 less to savings this month, which delays the emergency fund/,
		);
	});
	it("an amount that touches flexible money while safe to spend is negative is never a yes", () => {
		for (const envelope of [
			"going_out",
			"groceries",
			"personal",
			"family_travel",
		] as const)
			for (let amt = 500; amt <= 400_000; amt = Math.round(amt * 1.2)) {
				const a = engine.canIAfford(s, { amountCents: amt, envelope });
				if (!NOW.has(a.verdict)) continue;
				const row = a.effects[0];
				assert.equal(row?.afterCents, row?.beforeCents, `${envelope} ${amt}`);
			}
	});
});

describe("while short, a pot pays only for its own purpose", () => {
	const s = at(SHORT);
	it("£30 Uncategorised and £90 of shopping wait like £4 of groceries, and the wait says how to close the gap", () => {
		assert.ok(engine.today(s).safeToSpend.periodCents < 0);
		for (const [amountCents, envelope] of [
			[400, "groceries"],
			[3_000, "other"],
			[9_000, "personal"],
		] as const) {
			const a = engine.canIAfford(s, { amountCents, envelope });
			assert.equal(a.verdict, "wait", `${envelope}: ${a.verdict}`);
			assert.deepEqual(a.takes, []);
			// the shortfall and what closes it are fields, not reasons
			assert.match(a.shortfall?.lead ?? "", /£199 short this month/);
			assert.match(
				a.shortfall?.option ?? "",
				/^Two ways to close it: take £199 from the Family, travel & gifts envelope/,
			);
		}
	});
	it("no short day has an envelope covered by another", () => {
		for (const d of [SHORT, "2026-11-17", "2026-12-20"]) {
			const day = at(d);
			assert.ok(engine.today(day).safeToSpend.periodCents < 0, d);
			for (const envelope of [
				"going_out",
				"personal",
				"groceries",
				"other",
				"family_travel",
				"unexpected",
				"giving",
			] as const)
				for (const amountCents of [500, 3_000, 9_000, 30_000]) {
					const a = engine.canIAfford(day, { amountCents, envelope });
					assert.notEqual(a.verdict, "yes_from_envelope", `${d} ${envelope}`);
					if (a.verdict === "yes" && !RESERVED_IDS.has(envelope))
						assert.fail(`${d} ${envelope} ${amountCents}: yes while short`);
				}
		}
	});
	it("the family pot pays for itself beyond its share of the gap only with the savings transfer named", () => {
		const free = engine.canIAfford(s, {
			amountCents: 3_000,
			envelope: "family_travel",
		});
		assert.equal(free.verdict, "yes");
		assert.match(free.reasons.join(" / "), /still enough for the £199/);
		for (let amt = 3_000; amt <= 42_000; amt += 1_000) {
			const a = engine.canIAfford(s, {
				amountCents: amt,
				envelope: "family_travel",
			});
			if (!NOW.has(a.verdict)) continue;
			const why = a.reasons.join(" / ");
			assert.ok(
				/still enough for the £199/.test(why) ||
					/less to savings this month, which delays the emergency fund/.test(
						why,
					),
				why,
			);
		}
	});
});

describe("a purchase at a later date gets no shortfall caveat", () => {
	it("£30 in April asked in a short month: no 'short this month', no word of this month's pot", () => {
		const s = at(SHORT);
		for (const envelope of ["family_travel", "personal"] as const) {
			const a = engine.canIAfford(s, {
				amountCents: 3_000,
				envelope,
				day: "2027-04-10",
			});
			assert.equal(a.verdict, "yes");
			const why = a.reasons.join(" / ");
			assert.ok(!/short this month/.test(why), why);
			assert.ok(!/close that gap|of that gap/.test(why), why);
		}
	});
});

describe("every donor is named, and the takes are in the answer", () => {
	it("10 Aug, £200 of bills: Unexpected, Personal and the family pot, all in takes and in the reason", () => {
		const a = engine.canIAfford(at("2026-08-10"), {
			amountCents: 20_000,
			envelope: "bills",
		});
		assert.equal(a.verdict, "yes_from_envelope");
		const takes = a.takes ?? [];
		assert.deepEqual(
			takes.map((t) => t.envelope),
			["unexpected", "personal", "family_travel"],
		);
		for (const t of takes)
			assert.match(
				a.reasons[0] ?? "",
				new RegExp(
					`\\(£${(t.amountCents / 100).toFixed(t.amountCents % 100 ? 2 : 0)} of`,
				),
			);
	});
	it("10 Aug, £200 of shopping: the family pot never pays for an everyday envelope", () => {
		const a = engine.canIAfford(at("2026-08-10"), {
			amountCents: 20_000,
			envelope: "personal",
		});
		assert.ok(
			!(a.takes ?? []).some((t) => t.envelope === "family_travel"),
			JSON.stringify(a.takes),
		);
		assert.ok(!/Family, travel & gifts/.test(a.reasons.join(" ")));
	});
});

describe("a structured answer: the hours and the shortfall as fields", () => {
	const RANGE = [
		SHORT,
		"2026-11-17",
		"2026-11-25",
		"2026-12-02",
		"2027-02-20",
		"2027-06-10",
	];
	it("reasons never hold the hours sentence nor the shortfall; the fields are always set", () => {
		for (const d of RANGE) {
			const s = at(d);
			const sts = engine.today(s).safeToSpend.periodCents;
			for (const envelope of [
				undefined,
				"personal",
				"groceries",
				"family_travel",
			] as const)
				for (const amountCents of [400, 9_000, 40_000]) {
					const a = engine.canIAfford(s, { amountCents, envelope });
					const why = a.reasons.join(" / ");
					assert.ok(!/hours/.test(why), why);
					assert.ok(!/short this month|short before payday/.test(why), why);
					assert.equal(a.shortfallCents, Math.max(0, -sts), d);
					assert.equal(
						a.shortfall === null,
						sts >= 0,
						`${d}: ${a.shortfall?.lead}`,
					);
					if (a.shortfall) {
						assert.match(
							a.shortfall.lead,
							/^You are still .+ short this month\.$/,
						);
						assert.ok(a.shortfall.option);
					}
					// every row says what it is about; the envelope row says when it was a default
					assert.ok(
						a.effects.every((e) => e.kind),
						JSON.stringify(a.effects),
					);
					assert.equal(a.effects[0]?.kind, "safe_to_spend");
					const own = a.effects.filter((e) => e.kind === "envelope");
					assert.equal(own.length, 1);
					assert.equal(own[0]?.defaulted, envelope === undefined);
					assert.equal(
						a.effects.filter((e) => e.kind === "donor").length,
						a.verdict === "yes_from_envelope" ? (a.takes ?? []).length : 0,
					);
					assert.equal(
						a.effects.filter((e) => e.kind === "emergency").length,
						1,
					);
					if (a.verdict !== "wait") assert.equal(a.waitSavingsCutCents, 0);
				}
		}
	});
	it("a purchase at a later date has no shortfall, even from a short month", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 3_000,
			envelope: "personal",
			day: "2027-04-10",
		});
		assert.ok((a.shortfallCents ?? 0) > 0);
		assert.equal(a.shortfall, null);
	});
	it("a wait that counts on a smaller savings transfer says how much", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 50_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "wait");
		assert.equal(a.waitSavingsCutCents, 16_529);
	});
});

describe("what goes less to savings, for every verdict", () => {
	it("a yes from the pot beyond its share of the gap: the cut, a savings take, the fund after the transfer", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 30_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "yes");
		assert.equal(a.savingsCutCents, 7_529);
		assert.equal(a.savingsCutDelays, "the emergency fund");
		assert.equal(a.forNow, true);
		assert.deepEqual(a.takes, [
			{ envelope: "savings", amountCents: 7_529, month: "2026-10" },
		]);
		const fund = a.effects.find((e) => e.kind === "emergency");
		assert.equal((fund?.beforeCents ?? 0) - (fund?.afterCents ?? 0), 7_529);
	});
	it("a wait that counts on a smaller transfer: savingsCutCents equals waitSavingsCutCents", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 50_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "wait");
		assert.equal(a.savingsCutCents, a.waitSavingsCutCents);
		assert.ok((a.savingsCutCents ?? 0) > 0);
	});
	it("every answer sets savingsCutCents and forNow; a no never cuts savings", () => {
		for (const d of [SHORT, "2026-11-17", "2026-12-05", "2027-03-10"])
			for (const amountCents of [1_000, 20_000, 90_000, 900_000])
				for (const envelope of ["personal", "family_travel"] as const) {
					const a = engine.canIAfford(at(d), { amountCents, envelope });
					assert.equal(typeof a.savingsCutCents, "number");
					assert.equal(a.forNow, true);
					if (a.verdict === "no") assert.equal(a.savingsCutCents, 0);
					if ((a.savingsCutCents ?? 0) === 0)
						assert.equal(a.savingsCutDelays, null);
				}
	});
});

describe("verdicts only get stricter as the amount grows, and expected income is timed", () => {
	const rank: Record<AffordVerdict, number> = {
		yes: 0,
		yes_from_envelope: 1,
		wait: 2,
		choice: 2,
		no: 3,
	};
	it("a £90 shopping purchase on 20 Feb never takes the family pot: payday, on next month's envelopes", () => {
		// Personal and Unexpected cannot cover it this month; the family pot is not for everyday spending
		const a = engine.canIAfford(at("2027-02-20"), { amountCents: 9_000 });
		assert.equal(a.verdict, "wait");
		assert.equal(a.waitUntil, "2027-02-26");
		assert.ok(!/Family/.test(a.reasons.join(" ")), a.reasons.join(" / "));
		assert.equal(a.effects.find((e) => e.kind === "envelope")?.defaulted, true);
	});
	for (const d of DATES)
		it(`is monotonic and never takes from Eating out (${d})`, () => {
			const s = at(d);
			let prev = -1;
			for (let amt = 500; amt <= 400_000; amt += amt < 20_000 ? 500 : 10_000) {
				const a = engine.canIAfford(s, { amountCents: amt });
				assert.ok(rank[a.verdict] >= prev, `${amt}: ${a.verdict}`);
				prev = rank[a.verdict];
				assert.notEqual(a.fromEnvelope, "going_out");
				assert.notEqual(a.fromEnvelope, "groceries");
				for (const r of a.reasons) assert.ok(!/Eating out/.test(r), r);
			}
		});
	it("times expected income: the tax refund of April does not pay for January", () => {
		// the first level alone: the safety fund (active from February) would hold the purchase past April
		const base = at("2027-01-02");
		const s = {
			...base,
			goals: base.goals.filter((g) => g.id !== "goal-safety-fund"),
		};
		const without = {
			...s,
			expected: s.expected.filter((e) => e.id !== "exp-tax-refund"),
		};
		const a = engine.canIAfford(s, { amountCents: 80_000 });
		const b = engine.canIAfford(without, { amountCents: 80_000 });
		assert.equal(a.verdict, "wait");
		assert.ok(a.waitMonths && a.waitMonths.months < 4);
		assert.deepEqual(a.waitMonths, b.waitMonths);
	});
	it("says what is free after the savings and debt targets", () => {
		// the plan of the month of the purchase (without the safety fund, before the loan is repaid)
		const base = at("2027-01-02");
		const a = engine.canIAfford(
			{
				...base,
				goals: base.goals.filter((g) => g.id !== "goal-safety-fund"),
			},
			{ amountCents: 80_000 },
		);
		assert.ok(
			a.reasons.some((r) => /after the plan .*savings.*Sam/.test(r)),
			a.reasons.join(" / "),
		);
	});
});

describe("surplus, leftover cash and a requested date", () => {
	it("3 Jul 2027 without a safety fund to fill: £300 fits in safe to spend beyond the flexible plan", () => {
		const s = at("2027-07-03");
		const bare = {
			...s,
			goals: s.goals.filter((g) => g.id !== "goal-safety-fund"),
		};
		const sts = safeToSpend(ctxOf(bare));
		assert.ok(sts.safe.periodCents - sts.parts.flexibleLeft >= 30_000);
		const a = engine.canIAfford(bare, { amountCents: 30_000 });
		assert.equal(a.verdict, "yes");
		assert.ok((a.effects[0]?.afterCents ?? -1) >= sts.parts.flexibleLeft);
	});
	it("2 Jan 2027: the leftover cash counts, the first level is full around the end of January", () => {
		const s = highFirstLevel("2027-01-02", 260_000);
		const m = engine.goals(s).goals.find((g) => g.goal.id === "goal-emergency");
		assert.ok(
			m?.projectedDay && m.projectedDay < "2027-02-15",
			m?.projectedDay ?? "",
		);
		const a = engine.canIAfford(s, { amountCents: 80_000 });
		assert.ok(
			a.reasons.some((r) => /full around Fri 29 Jan/.test(r)),
			a.reasons.join(" / "),
		);
	});
	it("a date on or after the wait date is a yes for that date, before it a wait", () => {
		const s = at("2027-02-20");
		const w = engine.canIAfford(s, { amountCents: 9_000 });
		assert.equal(w.verdict, "wait");
		const day = w.waitUntil ?? "";
		assert.equal(
			engine.canIAfford(s, { amountCents: 9_000, day }).verdict,
			"yes",
		);
		const early = engine.canIAfford(s, {
			amountCents: 9_000,
			day: "2027-02-25",
		});
		assert.equal(early.verdict, "wait");
	});
	it("saving for it says months, never a day: the funds come first, and nobody can promise one", () => {
		for (const d of days("2026-11-17", "2027-08-01", 21))
			for (const amountCents of [30_000, 80_000, 150_000]) {
				const a = engine.canIAfford(at(d), { amountCents });
				if (!a.reasons.some((r) => /aside|savings transfer/.test(r))) continue;
				if (a.verdict !== "wait") continue;
				assert.equal(a.waitUntil, null, `${d} ${amountCents}`);
				assert.ok((a.waitMonths?.months ?? 0) >= 1);
				assert.ok(!/possible around/.test(a.reasons.join(" ")));
			}
	});
});

describe("a dated yes says what it leans on", () => {
	it("£600 from the family pot by 5 Nov: next month's Personal and £199 less to savings, in the reason and the takes", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 60_000,
			envelope: "family_travel",
			day: "2026-11-05",
		});
		assert.equal(a.verdict, "yes");
		assert.match(
			sp(a.reasons[0] ?? ""),
			/^By Thu 5 Nov it fits, with £66\.01 from next month's Personal & shopping and £199 less to savings this month\.$/,
		);
		assert.deepEqual(a.takes, [
			{ envelope: "personal", amountCents: 6_601, month: "2026-11" },
			{ envelope: "savings", amountCents: 19_928, month: "2026-10" },
		]);
	});
	it("£400: the pot covers it once part of the gap moves to savings, only that part is said", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 40_000,
			envelope: "family_travel",
			day: "2026-11-05",
		});
		assert.equal(a.verdict, "yes");
		assert.match(
			sp(a.reasons[0] ?? ""),
			/with £65\.29 less to savings this month\.$/,
		);
		assert.deepEqual(a.takes, [
			{ envelope: "savings", amountCents: 6_529, month: "2026-10" },
		]);
	});
	it("a plain wait returns no takes, and an everyday envelope never leans on the family pot", () => {
		const s = at(SHORT);
		const w = engine.canIAfford(s, {
			amountCents: 50_000,
			envelope: "family_travel",
		});
		assert.equal(w.verdict, "wait");
		assert.deepEqual(w.takes, []);
		for (const env of ["going_out", "personal", "groceries"] as const) {
			const a = engine.canIAfford(s, {
				amountCents: 25_000,
				envelope: env,
				day: "2026-11-05",
			});
			assert.ok(
				!(a.takes ?? []).some((x) => x.envelope === "family_travel"),
				env,
			);
			assert.ok(!a.reasons.some((r) => /Family, travel/.test(r)), env);
		}
	});
});

describe("the wait date counts what the family pot holds", () => {
	it("a trip of £500 from the pot (£424 in it): the next payday, and paying today costs only the part beyond the pot", () => {
		const s = at(SHORT);
		const left = familyLeft(s);
		const period = engine.today(s).safeToSpend.periodCents;
		assert.ok(period < 0);
		const a = engine.canIAfford(s, {
			amountCents: 50_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "wait");
		assert.equal(a.waitUntil, "2026-10-30");
		const row = a.effects.find((e) => e.label.startsWith("Safe to spend"));
		assert.equal(row?.afterCents, period - (50_000 - left));
	});
	it("£800 while the emergency fund is far from full: the pot alone, payday by payday, not the savings route", () => {
		const a = engine.canIAfford(highFirstLevel(SHORT, 500_000), {
			amountCents: 80_000,
			envelope: "family_travel",
		});
		assert.equal(a.verdict, "wait");
		assert.equal(a.waitUntil, "2027-01-29");
		assert.ok(a.reasons.some((r) => /pot gets £110 each payday/.test(r)));
		assert.ok(!a.reasons.some((r) => /emergency fund comes first/.test(r)));
	});
	it("26 Dec: the whole pot is needed for the gap, so a trip of all it holds waits for the paydays to refill it", () => {
		const s = highFirstLevel("2026-12-26", 500_000);
		const a = engine.canIAfford(s, {
			amountCents: familyLeft(s),
			envelope: "family_travel",
		});
		assert.equal(a.waitUntil, "2027-03-31");
	});
	it("never later than the pot covers it, the part of the gap only the pot can close set aside", () => {
		for (let d = Date.parse("2026-11-01"); d < Date.parse("2027-04-01");) {
			const day = new Date(d).toISOString().slice(0, 10);
			d += 9 * 86_400_000;
			const s = at(day);
			const c = ctxOf(s);
			const sts = safeToSpend(c);
			const p = sts.safe.periodCents < 0 ? shortfallPlan(c) : null;
			const onlyPot = p
				? Math.max(
						0,
						(p.expected.family_travel ?? 0) -
							Math.max(0, sts.parts.savings - (p.expected.savings ?? 0)),
					)
				: 0;
			const left = familyLeft(s);
			for (const extra of [5_000, 10_000, 20_000]) {
				const amountCents = left + extra;
				const a = engine.canIAfford(s, {
					amountCents,
					envelope: "family_travel",
				});
				let pot = Math.max(0, left - onlyPot);
				const full = c.cal.months
					.filter((m) => m.key > c.current.key)
					.slice(0, 14)
					.find((m) => {
						pot += planLine(c, m, "family_travel");
						return pot >= amountCents;
					})?.start;
				if (!full) continue;
				assert.notEqual(a.verdict, "no", `${day} ${amountCents}`);
				if (a.verdict === "wait")
					assert.ok(
						a.waitUntil ? a.waitUntil <= full : a.waitMonths,
						`${day} ${amountCents}: ${a.waitUntil} after ${full}`,
					);
			}
		}
	});
});

describe("a dated wait on the family pot that leans on the savings cut also gives the date without it", () => {
	it("whenever a pot wait counts the savings cut, a reason gives the date without touching savings", () => {
		let seen = 0;
		for (const d of days("2026-08-01", "2027-11-29", 4)) {
			const s = at(d);
			const left = Math.max(
				0,
				engine.month(s).envelopes.find((e) => e.envelope === "family_travel")
					?.leftCents ?? 0,
			);
			for (const extra of [0, 3_000, 10_000, 30_000]) {
				const a = engine.canIAfford(s, {
					amountCents: left + extra,
					envelope: "family_travel",
				});
				// a wait dated by the pot that counts the savings cut
				if (a.verdict !== "wait" || !a.waitSavingsCutCents) continue;
				if (
					!a.reasons.some((r) =>
						/^After payday .* pot holds|pot gets/.test(sp(r)),
					)
				)
					continue;
				seen++;
				const plain = a.reasons.find((r) =>
					/^Without touching savings/.test(sp(r)),
				);
				assert.ok(plain, `${d} ${a.reasons.join(" | ")}`);
				assert.match(sp(plain), /after payday on |within a year/);
			}
		}
		assert.ok(seen > 0);
	});
});

describe("the safety fund is never spent silently", () => {
	const s = at("2027-06-20");
	it("20 Jun 2027, safety fund £4,695 of £6,500: £800 waits for it, with the date it would move to", () => {
		const a = engine.canIAfford(s, {
			amountCents: 80_000,
			envelope: "personal",
		});
		assert.equal(a.verdict, "wait");
		assert.ok((a.waitMonths?.months ?? 0) > 1);
		const why = a.reasons.join(" / ");
		assert.match(
			why,
			/The safety fund comes next, £4,695 of £6,500, full around/,
		);
		assert.match(
			why,
			/Bought anyway from the savings transfer, it would be full around .* instead/,
		);
	});
	it("a dated purchase on 15 Jul is not a yes while the safety fund fills", () => {
		const a = engine.canIAfford(s, {
			amountCents: 80_000,
			envelope: "personal",
			day: "2027-07-15",
		});
		assert.notEqual(a.verdict, "yes");
	});
	it("a wait taken from the projection has no day, even when it would land on payday", () => {
		// without the safety fund, £800 waits for the 30 Jun savings transfer: a projection, not an envelope
		const base = at("2027-06-20");
		const goals = base.goals.map((g) =>
			g.id === "goal-safety-fund" ? { ...g, archived: true } : g,
		);
		const x = engine.canIAfford(
			{ ...base, goals },
			{ amountCents: 80_000, envelope: "personal" },
		);
		assert.equal(x.verdict, "wait");
		assert.equal(x.waitUntil, null);
		assert.equal(x.waitMonths?.months, 1);
	});
	it("the emergency fund never shows below zero, the envelope its real end", () => {
		const no = engine.canIAfford(at("2026-11-17"), { amountCents: 2_000_000 });
		assert.equal(no.verdict, "no");
		const fund = no.effects.find((e) => e.label === "Emergency fund");
		assert.ok(fund && fund.afterCents >= 0, JSON.stringify(fund));
	});
});

describe("the safety fund counts while the first level still fills", () => {
	for (const d of ["2027-02-10", "2027-03-15"])
		it(`${d}: £300 waits for both funds and says so`, () => {
			const s = highFirstLevel(d, 500_000);
			const a = engine.canIAfford(s, {
				amountCents: 30_000,
				envelope: "personal",
			});
			assert.equal(a.verdict, "wait");
			const why = a.reasons.join(" / ");
			assert.match(why, /The emergency fund comes first/);
			assert.match(
				why,
				/The safety fund comes next, £[\d,]+ of £6,500, full around/,
			);
			assert.match(
				why,
				/Bought anyway from the savings transfer, it would be full around/,
			);
			assert.match(
				why,
				/Once the emergency fund and then the safety fund are full, the savings transfer can go to this purchase/,
			);
			assert.ok(!/can go to it\b/.test(why), why);
			// not before the safety fund is full
			const full = engine
				.goals(s)
				.goals.find((x) => x.goal.id === "goal-safety-fund")?.projectedDay;
			const c = ctxOf(s);
			const months = a.waitMonths?.months ?? 0;
			const key = addMonths(c.current.key, months);
			assert.ok(full && c.cal.byKey(key).end >= full, `${months} ${full}`);
			// the plan named is the plan of the month of the purchase
			const plan = c.plan(key);
			const savings = /envelopes, £([\d,]+) of savings/.exec(why)?.[1];
			assert.equal(
				Number(savings?.replace(/,/g, "")),
				plan.savingsTargetCents / 100,
				why,
			);
		});
	it("10 Sep 2027, safety fund £6,240: full once this month's transfer is made, not 'around today'", () => {
		const a = engine.canIAfford(at("2027-09-10"), {
			amountCents: 80_000,
			envelope: "personal",
		});
		const why = a.reasons.join(" / ");
		assert.match(
			why,
			/£6,240 of £6,500, full once this month's transfer is made/,
		);
		assert.ok(!/full around Fri 10 Sep/.test(why), why);
	});
});

describe("the safety fund counts from its start date inside the wait", () => {
	it("£1,000 and £1,500 of shopping get the same date asked on 29 Jan and on 3 Feb 2027", () => {
		for (const amountCents of [100_000, 150_000]) {
			const before = engine.canIAfford(at("2027-01-29"), {
				amountCents,
				envelope: "personal",
			});
			const after = engine.canIAfford(at("2027-02-03"), {
				amountCents,
				envelope: "personal",
			});
			assert.equal(before.waitUntil, after.waitUntil, String(amountCents));
			assert.ok(
				before.reasons.some((r) =>
					/safety fund comes next from Mon 1 Feb/.test(r),
				),
			);
		}
	});
});

describe("a purchase goal short of the price", () => {
	it("a purchase goal short of the price: never negative, the rest said as not saved for", () => {
		const s = at("2026-11-20");
		const goal = s.goals.find((g) => g.name === "New glasses");
		assert.ok(goal);
		const a = engine.canIAfford(s, {
			amountCents: 20_000,
			envelope: "personal",
			goalId: goal.id,
		});
		const row = a.effects.find((e) => e.label === goal.name);
		assert.ok(row && row.afterCents >= 0);
		assert.ok(a.reasons.some((r) => /not saved for yet/.test(r)));
	});
});

describe("rows and alternatives", () => {
	it("no envelope named: the row says Personal & shopping was a default", () => {
		const a = engine.canIAfford(at("2026-11-20"), { amountCents: 1_000 });
		assert.ok(
			a.effects.some((e) => e.label === "Personal & shopping (default) left"),
		);
		const named = engine.canIAfford(at("2026-11-20"), {
			amountCents: 1_000,
			envelope: "personal",
		});
		assert.ok(
			named.effects.some((e) => e.label === "Personal & shopping left"),
		);
	});
	it("groceries while short: what the envelope has, the month short, no list nor second hand", () => {
		const a = engine.canIAfford(at(SHORT), {
			amountCents: 6_000,
			envelope: "groceries",
		});
		assert.equal(a.verdict, "wait");
		assert.deepEqual(a.alternatives, []);
		assert.ok(
			a.reasons.some((r) =>
				/^Groceries still has £197 left, but the whole month is short/.test(r),
			),
		);
	});
});

describe("a dated purchase later than the wait is answered on its own day", () => {
	const ask = (
		today: string,
		amount: number,
		envelope: EnvelopeId,
		day: string,
	) =>
		engine.canIAfford(at(today), { amountCents: amount * 100, envelope, day });
	it("the family pot as it is on that day: only the cut still needed, or none", () => {
		// asked 16 Oct: on 10 Dec the pot holds the £600 only with £155.29 less to savings this month
		const dec = ask(SHORT, 600, "family_travel", "2026-12-10");
		assert.equal(dec.verdict, "yes");
		assert.equal(dec.savingsCutCents, 15_529);
		// on 5 Jan it holds one more plan line: £45.29 is still needed
		const jan = ask(SHORT, 600, "family_travel", "2027-01-05");
		assert.equal(jan.verdict, "yes");
		assert.equal(jan.savingsCutCents, 4_529);
		assert.deepEqual(jan.takes, [
			{ envelope: "savings", amountCents: 4_529, month: "2026-10" },
		]);
		assert.match(sp(jan.reasons[0] ?? ""), /with £45\.29 less to savings/);
		// in February nothing is needed, neither next month's Personal nor a savings cut
		const feb = ask(SHORT, 600, "family_travel", "2027-02-15");
		assert.equal(feb.verdict, "yes");
		assert.equal(feb.savingsCutCents, 0);
		assert.deepEqual(feb.takes, []);
		// asked 10 Feb, £300 on 15 May: the pot alone, a plain yes
		const may = ask("2027-02-10", 300, "family_travel", "2027-05-15");
		assert.equal(may.verdict, "yes");
		assert.deepEqual(may.takes, []);
		assert.equal(may.savingsCutCents, 0);
	});
	it("a flexible envelope on the plan of that day's month, named", () => {
		const a = engine.canIAfford(highFirstLevel(SHORT, 500_000), {
			amountCents: 14_000,
			envelope: "personal",
			day: "2027-03-15",
		});
		assert.equal(a.verdict, "yes");
		assert.deepEqual(a.takes, [
			{ envelope: "unexpected", amountCents: 5_500, month: "2027-03" },
		]);
		assert.match(
			sp(a.reasons[0] ?? ""),
			/from March 2027's Unexpected & health/,
		);
	});
	it("a purchase after this month has no 'if paid today' rows", () => {
		const a = ask(SHORT, 600, "family_travel", "2027-04-15");
		assert.ok(
			a.effects.every(
				(e) => e.kind !== "safe_to_spend" && e.kind !== "envelope",
			),
			JSON.stringify(a.effects),
		);
		// this month's purchase keeps them
		const now = engine.canIAfford(at(SHORT), {
			amountCents: 2_000,
			envelope: "going_out",
		});
		assert.ok(now.effects.some((e) => e.kind === "safe_to_spend"));
	});
});
