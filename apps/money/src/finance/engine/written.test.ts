// Without a bank: the engine works from what the person told (their pay, its day, their home) and wrote, and
// gives no figure it cannot know. An invented nurse, pay 2,150 on the 27th, home 780, no loan.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { WRITTEN_ACCOUNT } from "#/bank/written";
import type { Snapshot, TxRow } from "#/finance/contract";
import {
	factsOf,
	startingGoals,
	startingPlans,
	startingSettings,
} from "#/finance/defaults";
import { envelopeOf } from "#/finance/envelopes";

import { engine } from "./index";
import { at, sp } from "./test-kit";

const ANSWERS = {
	monthlyPay: 2_150,
	payDay: 27,
	housing: 780,
	mealVouchers: 0,
};

/** What her app holds on `today`, when it was started on `since`. */
function told(
	today: string,
	{
		since = today,
		answers = ANSWERS,
		lines = [],
		...over
	}: {
		since?: string;
		answers?: Record<string, unknown>;
		lines?: TxRow[];
	} & Partial<Snapshot> = {},
): Snapshot {
	const facts = factsOf(answers, "EUR");
	return {
		owner: "maya",
		now: `${today}T10:00:00.000Z`,
		today,
		style: { locale: "fr-FR", currency: "EUR" },
		country: "FR",
		provider: "none",
		consent: { status: "none", validUntil: null, aspsp: null },
		lastSyncAt: null,
		accounts: [],
		transactions: [...lines].sort((a, b) =>
			b.bookingDate.localeCompare(a.bookingDate),
		),
		foreign: { accounts: [], transactions: [] },
		dailyBalances: [],
		plans: startingPlans(facts, since),
		settings: startingSettings(facts, since),
		goals: startingGoals(facts, since),
		manual: [],
		expected: [],
		closedMonths: [],
		reviewAnswers: [],
		nudgeLog: [],
		trajectory: [],
		...over,
	};
}

let n = 0;
const line = (
	bookingDate: string,
	amountCents: number,
	category: TxRow["category"],
	merchant = "Corner shop",
	id = `hand_${++n}`,
): TxRow => ({
	id,
	accountId: WRITTEN_ACCOUNT,
	bookingDate,
	valueDate: bookingDate,
	amountCents,
	currency: "EUR",
	description: merchant,
	counterparty: null,
	merchant,
	status: "booked",
	internalTransfer: false,
	category,
	envelope: envelopeOf(category),
	confidence: 1,
	userCategorized: true,
	note: null,
	exceptional: false,
	isSalary: false,
	isDebtRepayment: false,
});

const flexible = (s: Snapshot) =>
	(s.plans[0]?.lines ?? [])
		.filter((l) => ["groceries", "going_out", "personal"].includes(l.envelope))
		.reduce((t, l) => t + l.amountCents, 0);
const amounts = (s: Snapshot) =>
	Object.fromEntries(
		engine
			.today(s)
			.safeToSpend.breakdown.map((b) => [sp(b.label), b.amountCents]),
	);

describe("without a bank", () => {
	test("on pay day, what is left is the pay less what the plan sets aside", () => {
		const s = told("2026-11-27");
		const t = engine.today(s);
		assert.equal(t.source, "written");
		assert.equal(t.isDemo, false);
		assert.equal(t.monthStart, "2026-11-27");
		// the 27th of December is a Sunday after Christmas: the pay comes on the 24th
		assert.equal(t.daysLeft, 27);
		assert.equal(t.safeToSpend.periodCents, flexible(s));
		const b = amounts(s);
		assert.equal(b["Your pay, as you told it"], 215_000);
		assert.equal(b["Your home, in the plan"], -78_000);
		assert.equal(
			Object.values(b).reduce((x, y) => x + y, 0),
			t.safeToSpend.periodCents,
			"the lines add up to the figure",
		);
	});

	test("started in the middle of a month: the days before are not free money", () => {
		const s = told("2026-12-06");
		const t = engine.today(s);
		assert.equal(t.monthStart, "2026-11-27");
		// 9 of the 27 days are gone, and nobody knows what they cost
		assert.equal(t.safeToSpend.periodCents, (flexible(s) * 2) / 3);
		assert.equal(t.safeToSpend.perDayCents, t.safeToSpend.paceCents);
		assert.ok(
			amounts(s)["Everyday spending before you started, as in the plan"] < 0,
		);
		// a file of the bank says what they cost: the guess goes
		const from = [
			line("2026-11-27", -4_000, "GROCERIES", "Market", "file_1"),
			line("2026-12-05", -1_000, "GROCERIES", "Market", "file_2"),
		];
		assert.equal(
			engine.today(told("2026-12-06", { lines: from })).safeToSpend.periodCents,
			flexible(s) - 5_000,
		);
	});

	test("an expense that is written takes its amount from what is left, the rent does not twice", () => {
		const free = told("2026-11-28", { since: "2026-11-27" });
		const before = engine.today(free).safeToSpend.periodCents;
		const after = (lines: TxRow[]) =>
			engine.today(told("2026-11-28", { since: "2026-11-27", lines }))
				.safeToSpend.periodCents;
		assert.equal(
			after([line("2026-11-28", -3_500, "GROCERIES")]),
			before - 3_500,
		);
		assert.equal(after([line("2026-11-28", -78_000, "HOUSING")]), before);
		assert.equal(
			after([line("2026-11-28", -80_000, "HOUSING")]),
			before - 2_000,
			"only what goes over the plan",
		);
		assert.equal(
			after([line("2026-11-28", -1_000, "OTHER")]),
			before - 1_000,
			"not sorted yet: it is spent all the same",
		);
	});

	test("the pay that is written takes the place of the one that was told, and is counted once", () => {
		const s = told("2026-12-01", {
			since: "2026-11-20",
			lines: [line("2026-11-26", 230_000, "INCOME", "City hospital")],
		});
		const t = engine.today(s);
		assert.equal(t.monthStart, "2026-11-26");
		const b = amounts(s);
		assert.equal(b["Your pay"], 230_000);
		assert.equal(b["Your pay, as you told it"], undefined);
		assert.equal(engine.month(s).flow.inCents, 230_000);
		// money from elsewhere, large as it is, does not start a month
		const sale = told("2026-12-12", {
			since: "2026-11-27",
			lines: [line("2026-12-11", 150_000, "INCOME", "Sold my bike")],
		});
		assert.equal(engine.today(sale).monthStart, "2026-11-27");
	});

	test("the next pay day opens the next month by itself", () => {
		const s = told("2026-12-29", { since: "2026-11-27" });
		const t = engine.today(s);
		assert.equal(t.monthStart, "2026-12-24");
		assert.equal(engine.month(s).month, "2027-01");
		assert.equal(engine.month(s, "2026-12").flow.inCents, 215_000);
	});

	test("the pots keep what earlier months put in them, outside what is free", () => {
		const s = told("2026-12-27", { since: "2026-11-27" });
		const pot = engine
			.month(s)
			.envelopes.find((e) => e.envelope === "unexpected");
		assert.ok(pot && pot.availableCents === 2 * pot.planCents);
		assert.equal(engine.today(s).safeToSpend.periodCents, flexible(s));
	});

	test("no figure that only a bank can give: net worth, balances, months of savings, a rate", () => {
		const s = told("2026-12-29", {
			since: "2026-10-27",
			lines: [line("2026-12-28", -3_500, "GROCERIES")],
		});
		const t = engine.today(s);
		assert.deepEqual(
			t.stars.map((x) => x.id),
			["spent_written", "to_set_aside"],
		);
		assert.equal(t.stars[0]?.valueCents, 3_500);
		assert.deepEqual(engine.review(s).history, []);
		// the month before they started is not theirs to look back on
		assert.equal(engine.review(s).unwritten, true);
		const said = JSON.stringify([t, engine.review(s), engine.weekly(s)]);
		assert.doesNotMatch(
			said,
			/net worth|emergency fund at|Every envelope held|money in the account|Savings transfer not made/i,
		);
		// half a month written is not a month of savings
		const month = engine.month(told("2026-12-10", { since: "2026-11-27" }));
		assert.ok(
			Math.abs(month.savingsRate.projected - month.savingsRate.target) < 0.1,
		);
	});

	test("a loan that was told is followed from what is written", () => {
		const s = told("2026-11-27", {
			answers: { ...ANSWERS, loanTo: "Sam", loanLeft: 900, loanMonthly: 50 },
		});
		const debt = engine.today(s).stars.find((x) => x.id === "debt_left");
		assert.equal(debt?.valueCents, 90_000);
	});

	test("can I afford it: the same truth, and it says what it counts", () => {
		const s = told("2026-11-27");
		const yes = engine.canIAfford(s, {
			amountCents: 3_000,
			envelope: "groceries",
		});
		assert.equal(yes.verdict, "yes");
		assert.match(yes.basis ?? "", /only what you told and wrote/);
		assert.ok(!yes.effects.some((e) => e.kind === "emergency"));
		const big = engine.canIAfford(s, {
			amountCents: 120_000,
			envelope: "personal",
		});
		assert.equal(big.verdict, "wait");
		assert.doesNotMatch(big.reasons.join(" "), /\(€?\s?0/);
		assert.match(big.reasons.join(" "), /saved already is not known here/);
		const far = engine.canIAfford(s, {
			amountCents: 3_000_000,
			envelope: "personal",
		});
		assert.equal(far.verdict, "no");
		// the demo says it is one, a bank says nothing
		const demo = engine.canIAfford(at("2026-11-17"), { amountCents: 1_000 });
		assert.match(demo.basis ?? "", /invented/);
		assert.equal(
			engine.canIAfford(at("2026-11-17", { provider: "enablebanking" }), {
				amountCents: 1_000,
			}).basis,
			null,
		);
	});

	test("the pay is not known: no figure at all, and it is asked for", () => {
		const s = told("2026-12-12", { answers: { payDay: 27, mealVouchers: 0 } });
		const t = engine.today(s);
		assert.equal(t.needsPay, true);
		assert.deepEqual(t.safeToSpend.breakdown, []);
		assert.deepEqual(
			t.nudges.map((x) => x.rule),
			["S1"],
		);
	});
});
