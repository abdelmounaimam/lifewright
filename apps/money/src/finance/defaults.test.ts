// Where a person starts, from their answers alone: every amount is one of theirs or a round share of their
// pay, the plan never promises more than the pay, and nothing is made up for who said nothing.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PlanVersion } from "./contract";
import {
	factsOf,
	START_GOALS,
	START_PLAN,
	START_PLAN_AFTER_LOAN,
	startingGoals,
	startingPlans,
	startingSettings,
} from "./defaults";

const TODAY = "2026-03-10";
/** The defaults of module.json: what someone who answered nothing has. */
const NOTHING = {
	payDay: 31,
	mealVouchers: 0,
	interestFree: false,
	zakat: false,
};
const facts = (answers: Record<string, unknown>, currency = "GBP") =>
	factsOf({ ...NOTHING, ...answers }, currency);
const lineOf = (p: PlanVersion | undefined, envelope: string) =>
	p?.lines.find((l) => l.envelope === envelope)?.amountCents;
const promised = (p: PlanVersion | undefined) =>
	(p?.lines ?? []).reduce((t, l) => t + l.amountCents, 0) +
	(p?.savingsTargetCents ?? 0) +
	(p?.debtTargetCents ?? 0);

describe("the start of who answered", () => {
	const f = facts({ monthlyPay: 3_000, housing: 1_010 });
	const [plan, ...more] = startingPlans(f, TODAY);

	test("the plan gives every penny of the pay a place, in round amounts", () => {
		assert.equal(more.length, 0, "no loan, one plan");
		assert.equal(plan?.id, START_PLAN);
		assert.equal(plan?.effectiveMonth, "2026-03");
		assert.equal(plan?.expectedNetCents, 300_000);
		assert.equal(promised(plan), 300_000);
		assert.equal(lineOf(plan, "housing"), 101_000, "their own amount");
		for (const l of plan?.lines ?? [])
			assert.equal(l.amountCents % 1_000, 0, `${l.envelope} is round`);
		assert.ok((plan?.savingsTargetCents ?? 0) > 0);
	});

	test("a home nobody gave is estimated from the pay", () => {
		const [p] = startingPlans(facts({ monthlyPay: 3_000 }), TODAY);
		assert.equal(lineOf(p, "housing"), 96_000);
		assert.equal(promised(p), 300_000);
	});

	test("meal vouchers take their part of the groceries, never all of it", () => {
		const groceries = (mealVouchers: number) =>
			lineOf(
				startingPlans(facts({ monthlyPay: 3_000, mealVouchers }), TODAY)[0],
				"groceries",
			);
		assert.equal(groceries(0), 45_000);
		assert.equal(groceries(150), 30_000);
		assert.equal(groceries(900), 15_000);
	});

	test("a home that takes most of the pay: everything else shrinks, nothing goes below zero", () => {
		for (const housing of [2_400, 2_990, 3_400]) {
			const p = startingPlans(facts({ monthlyPay: 3_000, housing }), TODAY)[0];
			assert.ok(p);
			for (const l of p.lines) assert.ok(l.amountCents >= 0, l.envelope);
			assert.ok(p.savingsTargetCents >= 0);
			assert.ok(promised(p) <= Math.max(300_000, housing * 100));
		}
	});

	test("the emergency fund starts from what a month costs, and comes first", () => {
		const levels = startingSettings(f, TODAY).emergencyLevels;
		assert.equal(levels.length, 3);
		const living = (plan?.lines ?? []).reduce((t, l) => t + l.amountCents, 0);
		assert.ok(Math.abs((levels[0]?.cents ?? 0) - living) <= 5_000);
		assert.ok((levels[1]?.cents ?? 0) > (levels[0]?.cents ?? 0));
		const goals = startingGoals(f, TODAY);
		assert.deepEqual(
			goals.map((g) => [g.id, g.priority]),
			[
				[START_GOALS.first, 1],
				[START_GOALS.safety, 2],
			],
		);
		assert.ok((goals[0]?.targetDay ?? "") > TODAY);
	});

	test("the pay day is theirs, and 31 is the last working day", () => {
		assert.equal(f.payRule, "last_business_day");
		assert.equal(facts({ payDay: 12 }).payRule, 12);
	});
});

describe("a loan", () => {
	const f = facts({
		monthlyPay: 3_000,
		loanTo: " Robin ",
		loanLeft: 1_000,
		loanMonthly: 300,
	});

	test("is paid back month after month from the next one, the last time what is left", () => {
		const { loan } = startingSettings(f, TODAY);
		assert.equal(loan.name, "Robin");
		assert.equal(loan.initialCents, 100_000);
		assert.equal(loan.startDay, TODAY);
		assert.deepEqual(loan.matchers, ["Robin"]);
		assert.deepEqual(loan.plan, [
			{ month: "2026-04", amountCents: 30_000 },
			{ month: "2026-05", amountCents: 30_000 },
			{ month: "2026-06", amountCents: 30_000 },
			{ month: "2026-07", amountCents: 10_000 },
		]);
	});

	test("then what it took goes to savings, in a plan of its own", () => {
		const [now, after] = startingPlans(f, TODAY);
		assert.equal(now?.debtTargetCents, 30_000);
		assert.equal(after?.id, START_PLAN_AFTER_LOAN);
		assert.equal(after?.effectiveMonth, "2026-08");
		assert.equal(after?.debtTargetCents, 0);
		assert.equal(
			after?.savingsTargetCents,
			(now?.savingsTargetCents ?? 0) + 30_000,
		);
		assert.equal(promised(after), promised(now));
	});

	test("is the second goal, over on the last day of its last month", () => {
		const goal = startingGoals(f, TODAY)[1];
		assert.equal(goal?.name, "Robin");
		assert.equal(goal?.kind, "debt");
		assert.equal(goal?.targetDay, "2026-07-31");
	});

	test("a payment without what is left of it is still a loan", () => {
		const some = facts({
			monthlyPay: 3_000,
			loanTo: "Robin",
			loanMonthly: 300,
		});
		assert.deepEqual(some.loan, {
			name: "Robin",
			leftCents: 0,
			monthlyCents: 30_000,
		});
		const [plan] = startingPlans(some, TODAY);
		assert.equal(promised(plan), 300_000);
	});

	test("its payment alone is told first: it leaves every month, whoever it goes to", () => {
		const some = facts({ monthlyPay: 3_000, loanMonthly: 300 });
		assert.deepEqual(some.loan, {
			name: "",
			leftCents: 0,
			monthlyCents: 30_000,
		});
		const { loan } = startingSettings(some, TODAY);
		assert.deepEqual([loan.matchers, loan.monthlyCents], [[], 30_000]);
		assert.deepEqual(
			startingGoals(some, TODAY).map((g) => g.id),
			startingGoals(facts({ monthlyPay: 3_000 }), TODAY).map((g) => g.id),
		);
	});

	test("nothing left, or nothing a month, is no loan at all", () => {
		assert.equal(facts({ loanLeft: 1_000 }).loan, null);
		assert.equal(facts({ loanMonthly: 0 }).loan, null);
		assert.equal(
			facts({ loanTo: "Robin", loanLeft: 0, loanMonthly: 300 }).loan,
			null,
		);
		assert.equal(facts({ loanTo: "Robin" }).loan, null);
		const none = startingSettings(facts({ monthlyPay: 3_000 }), TODAY).loan;
		assert.deepEqual([none.name, none.initialCents, none.plan], ["", 0, []]);
	});

	test("without a monthly amount has no schedule and no second plan", () => {
		const open = facts({ monthlyPay: 3_000, loanTo: "Robin", loanLeft: 1_000 });
		assert.deepEqual(startingSettings(open, TODAY).loan.plan, []);
		assert.equal(startingPlans(open, TODAY).length, 1);
	});
});

describe("the start of who said nothing", () => {
	const f = facts({});

	test("no amount is made up: a plan at zero, no goal, no level", () => {
		const plans = startingPlans(f, TODAY);
		assert.equal(plans.length, 1);
		assert.equal(promised(plans[0]), 0);
		assert.equal(plans[0]?.expectedNetCents, 0);
		assert.deepEqual(startingGoals(f, TODAY), []);
		const s = startingSettings(f, TODAY);
		assert.deepEqual(s.emergencyLevels, []);
		assert.equal(s.bufferCents, 0);
		assert.equal(s.hourlyRateCents, 0);
		assert.deepEqual(s.rules, { interestFree: false, zakat: false });
	});

	test("their loan and their home still count", () => {
		const some = facts({
			housing: 700,
			loanTo: "Robin",
			loanLeft: 400,
			loanMonthly: 100,
		});
		assert.equal(lineOf(startingPlans(some, TODAY)[0], "housing"), 70_000);
		assert.deepEqual(
			startingGoals(some, TODAY).map((g) => g.id),
			[START_GOALS.loan],
		);
	});

	test("an answer that is not a number counts as none", () => {
		const odd = facts({ monthlyPay: "a lot", housing: -5, loanLeft: null });
		assert.deepEqual(
			[odd.payCents, odd.housingCents, odd.loan],
			[null, null, null],
		);
	});
});

describe("the account, and a pay that is not once a month", () => {
	test("the balance of the first day is kept, a told 0 too; nobody was asked what must leave it", () => {
		const said = startingSettings(facts({ balance: 0 }), TODAY);
		assert.deepEqual(said.balances, [
			{
				cents: 0,
				day: TODAY,
				at: `${TODAY}T00:00:00.000Z`,
				toLeaveCents: null,
			},
		]);
		const below = startingSettings(facts({ balance: -120.5 }), TODAY);
		assert.equal(below.balances?.[0]?.cents, -12_050);
		assert.equal(startingSettings(facts({}), TODAY).balances, undefined);
	});

	test("is the pay in it: kept only for who does not know its day", () => {
		const of = (answers: object) =>
			startingSettings(facts({ balance: 800, ...answers }), TODAY).balances?.[0]
				?.payIn;
		assert.equal(of({ payDay: null, payInIt: true }), true);
		assert.equal(of({ payDay: null, payInIt: false }), false);
		assert.equal(of({ payDay: null, payInIt: null }), undefined);
		// answered before they found the day: the day says it
		assert.equal(of({ payDay: 12, payInIt: true }), undefined);
	});

	test("the day of the home is kept, whether its amount is told or not", () => {
		const of = (answers: object) =>
			startingSettings(facts({ monthlyPay: 2_000, ...answers }), TODAY).home;
		assert.deepEqual(of({ housing: 700, homeDay: 5 }), {
			guessed: false,
			day: 5,
		});
		assert.deepEqual(of({ homeDay: 5 }), { guessed: true, day: 5 });
		assert.equal(of({ housing: 700 }), undefined);
	});

	test("a pay whose day nobody told is expected some day of the month", () => {
		const f = facts({ payDay: null, monthlyPay: 2_000 });
		assert.equal(f.rhythm?.every, "month");
		assert.equal(f.payCents, 200_000);
	});

	test("no pay to count on: the plan is what they live on, with nothing set aside", () => {
		for (const payEvery of ["changes", "none"]) {
			const f = facts({
				payEvery,
				liveOn: 1_200,
				housing: 500,
				monthlyPay: 9_000,
			});
			assert.equal(f.payCents, null, "a pay is never expected");
			const [plan] = startingPlans(f, TODAY);
			assert.equal(promised(plan), 120_000);
			assert.equal(lineOf(plan, "housing"), 50_000);
			assert.equal(plan?.savingsTargetCents, 0);
			assert.equal(plan?.expectedNetCents, 0);
		}
	});
});

test("amounts are in the smallest unit of the currency, round at its own size", () => {
	const yen = facts({ monthlyPay: 320_000, housing: 90_000 }, "JPY");
	const [plan] = startingPlans(yen, TODAY);
	assert.equal(plan?.expectedNetCents, 320_000, "a yen has no cents");
	assert.equal(lineOf(plan, "housing"), 90_000);
	assert.equal(promised(plan), 320_000);
	for (const l of plan?.lines ?? []) assert.equal(l.amountCents % 1_000, 0);

	const dinar = facts({ monthlyPay: 900 }, "KWD");
	assert.equal(startingPlans(dinar, TODAY)[0]?.expectedNetCents, 900_000);
});
