// Safe to spend: what it reserves, payday before the pay is booked, one definition of a short month,
// expected one-offs before and after their date, and where money beyond the plan goes.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ExpectedEvent, Snapshot, TxRow } from "../contract";
import { ctxOf } from "./context";
import { alexExpected, mockSnapshot } from "./fixture";
import { engine } from "./index";
import { emergencyPath, reachDay } from "./projection";
import { isShort, moveContext, RESERVED, safeToSpend } from "./safe-to-spend";
import { shortfallPlan } from "./shortfall";
import { at, behind, DATES, days, sp } from "./test-kit";

/** Payday morning before the pay is booked: today's salary removed, main balance lowered by it. */
function beforePay(iso: string): Snapshot {
	const s0 = mockSnapshot(new Date(iso));
	const day = iso.slice(0, 10);
	const drop = s0.transactions.filter(
		(t) => t.bookingDate === day && t.amountCents > 0 && t.isSalary,
	);
	const sum = drop.reduce((t, x) => t + x.amountCents, 0);
	return {
		...s0,
		transactions: s0.transactions.filter((t) => !drop.includes(t)),
		accounts: s0.accounts.map((a) =>
			a.role === "main"
				? {
						...a,
						balanceCents: a.balanceCents - sum,
						availableCents: (a.availableCents ?? a.balanceCents) - sum,
					}
				: a,
		),
	};
}
const withoutPassport = (s: Snapshot): Snapshot => ({
	...s,
	expected: s.expected.filter((e) => e.id !== "exp-passport"),
});
/** what safe to spend frees: the period plus the leftover it routes to the emergency fund */
const freed = (s: Snapshot) => {
	const sts = safeToSpend(ctxOf(s));
	return sts.safe.periodCents + sts.parts.toEmergency;
};
/** A £115 card payment for the passport on `day` (a copy of a real line, so the shape is the bank's). */
const passportPaid = (s: Snapshot, day: string): TxRow => {
	const base = s.transactions.find((t) => t.amountCents < 0 && t.envelope);
	assert.ok(base);
	return {
		...base,
		id: `passport-${day}`,
		bookingDate: day,
		valueDate: day,
		amountCents: -11_500,
		// booked: only a booked line matches an expected one-off (the base may be a pending one)
		status: "booked",
		description: "PASSPORT OFFICE",
		merchant: "Passport Office",
	};
};

describe("safe to spend reserves every promise", () => {
	for (const d of DATES)
		it(`keeps the provisions' pots and adds up (${d})`, () => {
			const s = at(d);
			const v = engine.today(s);
			const sts = v.safeToSpend;
			assert.equal(
				sts.breakdown.reduce((t, b) => t + b.amountCents, 0),
				sts.periodCents,
			);
			const envs = engine.month(s).envelopes;
			const pots = ["family_travel", "unexpected", "giving"]
				.map((id) => envs.find((e) => e.envelope === id))
				.reduce(
					(t, e) => t + (e ? Math.max(0, e.availableCents - e.spentCents) : 0),
					0,
				);
			const line = sts.breakdown.find((b) =>
				b.label.startsWith("Provisions and giving"),
			);
			// a zero line is hidden
			assert.equal((line?.amountCents ?? 0) + pots, 0);
			assert.ok(sts.breakdown.slice(1).every((b) => b.amountCents !== 0));
		});
	it("keeps the bonus aside until it is moved", () => {
		const sts = engine.today(at("2026-11-30")).safeToSpend;
		const exc = sts.breakdown.find((b) => b.label.startsWith("Exceptional"));
		assert.equal(exc?.amountCents, -90_000);
	});
	it("moves cash left from earlier months to the emergency fund, never below zero", () => {
		// the first level is full, the safety fund active: the leftover goes on to the safety fund, never into
		// the flexible plan still to spend
		for (const d of ["2027-02-03", "2027-07-03"]) {
			const sts = engine.today(at(d)).safeToSpend;
			const left = sts.breakdown.find((b) => b.label.startsWith("Left over"));
			assert.ok(left && left.amountCents < 0, d);
			assert.ok(sts.periodCents >= 0, d);
			assert.ok(sts.perDayCents <= sts.paceCents * 1.1, d);
		}
		// without a safety fund to fill, nothing is moved
		const s = at("2027-07-03");
		const bare = engine.today({
			...s,
			goals: s.goals.filter((g) => g.id !== "goal-safety-fund"),
		}).safeToSpend;
		assert.ok(!bare.breakdown.some((b) => b.label.startsWith("Left over")));
	});
});

describe("one list of reserved pots", () => {
	it("safe to spend's provisions line and can I afford it share it", () => {
		assert.deepEqual([...RESERVED], ["family_travel", "unexpected", "giving"]);
	});
});

describe("payday before the pay is booked", () => {
	it("counts the bonus due with the pay and raises no R3", () => {
		const s = beforePay("2026-11-30T05:00:00Z");
		const v = engine.today(s);
		const sts = v.safeToSpend;
		assert.ok(sts.breakdown.some((b) => b.label === "Salary expected"));
		const bonus = sts.breakdown.find((b) =>
			b.label.startsWith("Expected with the pay"),
		);
		assert.equal(bonus?.amountCents, 90_000);
		assert.ok(sts.periodCents >= 0, String(sts.periodCents));
		assert.ok(!engine.nudges(s).some((n) => n.rule === "R3"));
	});

	it("never fires R3 while the salary of the month has not landed, even short", () => {
		const base = beforePay("2026-11-30T05:00:00Z");
		const s = {
			...base,
			accounts: base.accounts.map((a) =>
				a.role === "main"
					? { ...a, balanceCents: -50_000, availableCents: -50_000 }
					: a,
			),
		};
		assert.ok(engine.today(s).safeToSpend.periodCents < 0);
		assert.ok(!engine.nudges(s).some((n) => n.rule === "R3"));
	});
});

describe("one definition of a short month (isShort)", () => {
	it("below zero while the pay is awaited is not short", () => {
		const safe = { periodCents: -5_000 } as never;
		assert.equal(isShort({ safe, salaryPending: true }), false);
		assert.equal(isShort({ safe, salaryPending: false }), true);
	});
	it("Sep 2026 to Mar 2027: the move rule is short exactly on the days R3 speaks, and Today says the same", () => {
		for (const d of days("2026-09-01", "2027-03-31", 3)) {
			const s = at(d);
			const c = ctxOf(s);
			const short = moveContext(c).short === true;
			assert.equal(short, isShort(safeToSpend(c)), d);
			assert.equal(
				engine.nudges(s).some((n) => n.rule === "R3"),
				short,
				d,
			);
			assert.equal(engine.today(s).safeToSpend.short, short, d);
		}
	});
});

describe("an unpaid expected expense stays counted after the month change", () => {
	for (const d of ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-03"])
		it(`${d}: the £115 of the passport still owed come out of what safe to spend frees`, () => {
			const s = at(d);
			assert.equal(freed(withoutPassport(s)) - freed(s), 11_500);
			const line = engine
				.today(s)
				.safeToSpend.breakdown.find((b) => b.label.startsWith("Overdue: "));
			assert.ok(line, "an Overdue line");
			assert.match(
				sp(line.label),
				/^Overdue: New passport \(expected Wed 25 Nov/,
			);
			assert.equal(line.amountCents, -11_500);
			const r5 = engine.nudges(s).find((n) => n.key === "R5:exp-passport");
			assert.ok(r5, "the R5 nudge");
			assert.match(
				sp(r5.message),
				/^New passport \(£115\) was expected on Wed 25 Nov: paid\? still due\?/,
			);
			// the tab that holds the expected one-offs
			assert.ok(r5.actions.some((a) => a.href === "/settings#bank"));
			assert.ok(r5.actions.some((a) => a.mutation?.type === "dismiss"));
		});

	it("before its date: an expected one-off, no Overdue line, no R5", () => {
		const s = at("2026-11-20");
		const t = engine.today(s);
		assert.ok(
			!t.safeToSpend.breakdown.some((b) => b.label.startsWith("Overdue")),
		);
		assert.ok(
			t.safeToSpend.breakdown.some((b) =>
				b.label.startsWith("Expected one-offs: New passport"),
			),
		);
		assert.ok(!engine.nudges(s).some((n) => n.rule === "R5"));
	});

	it("a late payment up to 45 days after the date clears it; later than that it does not match", () => {
		const day = "2026-12-21";
		const keep = { expected: alexExpected() };
		const base = at(day, keep);
		const late = at(day, {
			...keep,
			transactions: [passportPaid(base, "2026-12-20"), ...base.transactions],
		});
		assert.ok(
			!engine
				.today(late)
				.safeToSpend.breakdown.some((b) => b.label.startsWith("Overdue")),
		);
		assert.ok(!engine.nudges(late).some((n) => n.rule === "R5"));
		// still owed without the payment, three weeks into December
		assert.ok(
			engine
				.today(base)
				.safeToSpend.breakdown.some((b) => b.label.startsWith("Overdue")),
		);
		const tooLateDay = "2027-01-15";
		const base2 = at(tooLateDay, keep);
		const tooLate = at(tooLateDay, {
			...keep,
			transactions: [passportPaid(base2, "2027-01-14"), ...base2.transactions],
		});
		assert.ok(
			engine
				.today(tooLate)
				.safeToSpend.breakdown.some((b) => b.label.startsWith("Overdue")),
		);
	});

	it("an overdue income is not counted, and R5 asks whether it arrived", () => {
		const refund: ExpectedEvent = {
			id: "exp-refund",
			direction: "in",
			day: "2026-11-25",
			amountCents: 50_000,
			label: "Deposit refund",
			exceptional: true,
			matchedTxId: null,
		};
		const plain = at("2026-12-03");
		const s = at("2026-12-03", { expected: [...plain.expected, refund] });
		assert.equal(
			engine.today(s).safeToSpend.periodCents,
			engine.today(plain).safeToSpend.periodCents,
		);
		const r5 = engine.nudges(s).find((n) => n.key === "R5:exp-refund");
		assert.ok(r5);
		assert.match(
			sp(r5.message),
			/^Deposit refund \(£500\) was expected on Wed 25 Nov: arrived\? still due\?/,
		);
	});
});

describe("money beyond the plan goes to the first level, then the loan's schedule, then the safety fund", () => {
	it("20 Apr 2027: E4 sends the tax refund to the loan's schedule before the safety fund, as safe to spend", () => {
		const s = behind("2027-04-20");
		const c = ctxOf(s);
		const r = safeToSpend(c).routing;
		assert.ok(r.exceptional.loan > 0 && r.exceptional.safety > 0);
		const e4 = engine.nudges(s).find((n) => n.rule === "E4");
		assert.ok(e4);
		const loan = e4.message.indexOf("to Sam");
		const safety = e4.message.indexOf("to the safety fund");
		assert.ok(loan > 0 && safety > loan, e4.message);
		assert.ok(
			e4.message.includes(`${c.say.money(r.exceptional.loan)} to Sam`),
			e4.message,
		);
		assert.ok(
			e4.message.includes(
				`${c.say.money(r.exceptional.safety)} to the safety fund`,
			),
			e4.message,
		);
	});
	for (const d of ["2027-04-20", "2027-05-03", "2027-07-03"])
		it(`what goes to the loan's schedule is not daily spending while it is behind (${d})`, () => {
			const s = behind(d);
			const v = engine.today(s).safeToSpend;
			const sts = safeToSpend(ctxOf(s));
			assert.ok(sts.routing.loanBeyondPlan > 0);
			assert.ok(sts.parts.debt <= (engine.goals(s).debt?.leftCents ?? 0));
			assert.ok(sts.parts.debt >= sts.routing.loanBeyondPlan);
			assert.ok(
				v.perDayCents <= v.paceCents * 1.1,
				`${v.perDayCents} vs ${v.paceCents}`,
			);
		});
	it("3 Jul 2027: first level full, the leftover goes to the safety fund after the loan's catch up", () => {
		const onTime = safeToSpend(ctxOf(at("2027-07-03"))).routing;
		const r = safeToSpend(ctxOf(behind("2027-07-03"))).routing;
		assert.equal(r.leftover.firstLevel, 0);
		assert.ok(r.leftover.safety > 0);
		assert.equal(onTime.leftover.safety - r.leftover.safety, r.loanBeyondPlan);
	});
});

describe("expected exceptional income before payday pays the loan's catch up first", () => {
	it("10 to 14 Apr 2027: the £410 refund reaches the pocket less the £300 catch up", () => {
		for (const d of ["2027-04-10", "2027-04-14"]) {
			const s = behind(d);
			const without = behind(d, {
				expected: s.expected.filter((e) => e.id !== "exp-tax-refund"),
			});
			assert.equal(
				emergencyPath(ctxOf(s)).onTheWayCents -
					emergencyPath(ctxOf(without)).onTheWayCents,
				41_000 - 30_000,
				d,
			);
		}
	});
	it("no jump in the projected dates the day the refund lands", () => {
		const day = (d: string) => {
			const c = ctxOf(behind(d));
			return [reachDay(c, 600_000), reachDay(c, 650_000)].join(" ");
		};
		assert.equal(day("2027-04-14"), day("2027-04-15"));
	});
	it("R3 names the expected income that covers the catch up", () => {
		for (const d of ["2027-04-05", "2027-04-14"]) {
			// the account just low enough to be £200 short
			const base = behind(d);
			const holding = (cents: number): Snapshot => ({
				...base,
				accounts: base.accounts.map((a) =>
					a.role === "main"
						? { ...a, balanceCents: cents, availableCents: cents }
						: a,
				),
			});
			const { missing } = shortfallPlan(ctxOf(holding(60_000)));
			const s = holding(60_000 + missing - 20_000);
			assert.equal(shortfallPlan(ctxOf(s)).missing, 20_000);
			assert.match(
				sp(shortfallPlan(ctxOf(s)).option),
				/catch up from Tax refund \(£410 expected Thu 15 Apr\) instead of from the account/,
				d,
			);
		}
	});
});
