// Without a bank: what is left is what is on the account, as they said it, less what must still leave before
// money comes in. An invented nurse, pay 2,150 on the 27th, home 780. On the first day 1,500 is on the
// account and 900 must still leave it. The plan of a month: 600 of everyday spending, 1,000 of fixed charges,
// 330 to set aside, 220 in the pots.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import { WRITTEN_CASH } from "#/bank/written";
import type { Snapshot, ToldBalance, TxRow } from "#/finance/contract";

import { engine } from "./index";
import { ANSWERS, at, line, sp, told } from "./test-kit";

const safe = (s: Snapshot) => engine.today(s).safeToSpend;
const left = (s: Snapshot) => safe(s).periodCents;
const amounts = (s: Snapshot) =>
	Object.fromEntries(
		safe(s).breakdown.map((b) => [sp(b.label), b.amountCents]),
	);
const START = "2026-12-06";
/** She started on 6 December: what the app holds on `today` with these lines. */
const nurse = (
	today: string,
	lines: TxRow[] = [],
	answers: Record<string, unknown> = {},
	more: ToldBalance[] = [],
): Snapshot => {
	const s = told(today, {
		since: START,
		lines,
		answers: { ...ANSWERS, ...answers },
	});
	return {
		...s,
		settings: {
			...s.settings,
			balances: [...(s.settings.balances ?? []), ...more],
		},
	};
};
const said = (
	day: string,
	cents: number,
	toLeaveCents: number | null = null,
): ToldBalance => ({ cents, day, at: `${day}T12:00:00.000Z`, toLeaveCents });
const PAID = [
	line("2026-12-08", -78_000, "HOUSING", "Landlord"),
	line("2026-12-09", -12_000, "SUBSCRIPTIONS", "Power"),
];

describe("the balance they say", () => {
	test("no balance: no figure at all, and nothing else is said", () => {
		const s = nurse(START, [], { balance: undefined });
		const t = engine.today(s);
		assert.equal(t.needsBalance, true);
		assert.deepEqual(t.safeToSpend.breakdown, []);
		assert.deepEqual([t.stars, t.nudges], [[], []]);
	});

	test("the first day: the balance, less what must still leave, and the lines add up", () => {
		const t = engine.today(nurse(START));
		assert.equal(t.safeToSpend.periodCents, 60_000);
		assert.equal(t.safeToSpend.short, false);
		assert.equal(t.monthStart, "2026-11-27");
		// the 27th of December is a Sunday after Christmas: the pay comes on the 24th
		assert.equal(t.daysLeft, 18);
		assert.equal(
			t.safeToSpend.breakdown.reduce((x, b) => x + b.amountCents, 0),
			60_000,
		);
		// neither savings nor pots of a month already begun
		assert.deepEqual(Object.keys(amounts(nurse(START))), [
			"On your account, as you said on Sun 6 Dec",
			"What must still leave it, as you said",
		]);
	});

	test("what the pay is worth changes nothing to what is there today", () => {
		assert.equal(left(nurse(START, [], { monthlyPay: 9_000 })), 60_000);
		assert.equal(left(nurse(START, [], { monthlyPay: undefined })), 60_000);
	});

	test("short only when the balance does not cover what must leave", () => {
		assert.equal(left(nurse(START, [], { balance: 300 })), -60_000);
		assert.equal(safe(nurse(START, [], { balance: 300 })).short, true);
		assert.equal(left(nurse(START, [], { balance: 900 })), 0);
		assert.equal(safe(nurse(START, [], { balance: 900 })).short, false);
	});

	test("a told 0 is an answer: nothing on the account, nothing to leave, no home to pay", () => {
		const zero = nurse(START, [], { balance: 0, stillToLeave: 0, housing: 0 });
		assert.equal(engine.today(zero).needsBalance, false);
		assert.equal(left(zero), 0);
		assert.equal(engine.today(zero).told.homeCents, 0);
	});

	test("they do not know what must leave: the home they told, never a hole made of a guess, and it is said", () => {
		const s = nurse(START, [], { stillToLeave: undefined });
		assert.equal(left(s), 72_000);
		assert.equal(safe(s).chargesGuessed, true);
		const poor = nurse(START, [], { stillToLeave: undefined, balance: 300 });
		assert.equal(left(poor), 0);
		assert.equal(safe(poor).short, false);
	});

	test("a line after it moves it, a charge that was to leave does not twice, one before changes the month only", () => {
		assert.equal(
			left(nurse("2026-12-07", [line("2026-12-07", -3_500, "GROCERIES")])),
			56_500,
		);
		assert.equal(left(nurse("2026-12-10", PAID)), 60_000);
		const before = nurse(START, [line("2026-12-02", -4_000, "GROCERIES")]);
		assert.equal(left(before), 60_000);
		assert.equal(engine.month(before).flow.outCents, 4_000);
	});

	test("the same day: a line written since counts, one written before or in a file is in it already", () => {
		const s = nurse(START, [], {}, [said(START, 100_000, 0)]);
		const on = (t: Partial<TxRow>) =>
			left({
				...s,
				transactions: [{ ...line(START, -2_000, "GROCERIES"), ...t }],
			});
		assert.equal(on({ writtenAt: `${START}T13:00:00.000Z` }), 98_000);
		assert.equal(on({ writtenAt: `${START}T09:00:00.000Z` }), 100_000);
		assert.equal(on({ id: "file_1" }), 100_000);
	});

	test("the latest one wins, with what they say of it: nobody knows is the home they told", () => {
		assert.equal(
			left(nurse("2026-12-15", [], {}, [said("2026-12-15", 120_000)])),
			42_000,
		);
		assert.equal(
			left(nurse("2026-12-15", [], {}, [said("2026-12-15", 120_000, 0)])),
			120_000,
		);
	});
});

describe("the pay", () => {
	const PAY = line("2026-12-24", 215_000, "INCOME", "City hospital pay");

	test("it opens the month, and the plan starts: fixed charges, savings, pots", () => {
		const s = nurse("2026-12-24", [...PAID, PAY]);
		assert.equal(engine.today(s).monthStart, "2026-12-24");
		// 600 were there, and 2 150; the home and the power they saw come again
		assert.equal(left(s), 130_000);
		assert.equal(amounts(s)["To set aside, in the plan"], -33_000);
	});

	test("not there yet, it pays what is to come and never a purchase of today", () => {
		const word = line("2026-12-23", -1_000, "GROCERIES");
		assert.equal(left(nurse("2026-12-24", [...PAID, word])), 59_000);
		// late, it covers nothing: the home and the power leave on 8 and 9 January. Nobody is called short of it
		assert.equal(left(nurse("2026-12-29", [...PAID, word])), 0);
		assert.equal(safe(nurse("2026-12-29", [...PAID, word])).short, false);
	});

	test("three days after its day with nothing written, it is asked once: yes writes it, no waits for none", () => {
		const ask = (s: Snapshot) =>
			engine.nudges(s).filter((x) => x.rule === "P0");
		assert.equal(ask(nurse("2026-12-26", PAID)).length, 0);
		const s = nurse("2026-12-27", PAID);
		assert.deepEqual(
			ask(s)[0]
				?.actions.map((a) => a.mutation)
				.slice(0, 2),
			[true, false].map((came) => ({
				type: "pay_came",
				day: "2026-12-24",
				amountCents: 215_000,
				came,
			})),
		);
		assert.equal(ask(nurse("2026-12-27", [...PAID, PAY])).length, 0);
		const { payday } = s.settings;
		const no = {
			...s,
			settings: { ...s.settings, payday: { ...payday, settledDay: s.today } },
		};
		assert.equal(ask(no).length, 0);
		// nothing is expected before 27 January: 600 there, and the home of 780 on the 8th
		assert.equal(left(no), -18_000);
	});

	test("a balance said after the pay day holds the pay: it is not waited for", () => {
		const s = nurse("2026-12-29", PAID, {}, [said("2026-12-29", 260_000)]);
		assert.equal(engine.today(s).monthStart, "2026-12-24");
		// 2 600 less 780 and 120, 330 and 220
		assert.equal(left(s), 115_000);
		assert.ok(engine.nudges(s).some((x) => x.rule === "P0"));
	});

	test("the words of a pay, and what is none", () => {
		const opens = (name: string, cents = 215_000) =>
			engine.today(
				nurse("2026-12-28", [line("2026-12-23", cents, "INCOME", name)]),
			).monthStart === "2026-12-23";
		for (const name of ["Paycheck", "Direct deposit", "Payroll", "Salaire"])
			assert.ok(opens(name), name);
		for (const name of ["From my savings", "Sold my scooter", "Birthday gift"])
			assert.ok(!opens(name), name);
	});

	test("the tip about the tax follows a larger pay, not a second one nor savings brought back", () => {
		const tip = (...lines: TxRow[]) =>
			engine
				.nudges(nurse("2026-12-28", [...PAID, ...lines]))
				.some((x) => x.rule === "E3");
		assert.ok(tip({ ...PAY, amountCents: 260_000 }));
		assert.ok(!tip(PAY, line("2026-12-27", 80_000, "INCOME", "Bakery pay")));
		assert.ok(
			!tip(PAY, line("2026-12-27", 80_000, "INCOME", "From my savings")),
		);
	});
});

describe("days without a word", () => {
	test("a week is a week: then their usual spending comes off and it is an estimate", () => {
		assert.equal(safe(nurse("2026-12-13")).estimate, undefined);
		const s = nurse("2026-12-16");
		assert.equal(safe(s).daysAway, 10);
		assert.equal(safe(s).estimate, true);
		// 600 in 27 days: 222.22 for ten of them
		assert.equal(left(s), 37_778);
		assert.equal(engine.today(s).written.lastWord, START);
		// a line is a word, whatever the month
		const word = [line("2026-12-14", -1_000, "GROCERIES")];
		assert.equal(left(nurse("2026-12-16", word)), 59_000);
	});

	test("away for months: nothing is said to be free that had to leave", () => {
		const s = nurse("2027-02-20");
		assert.equal(left(s), 0);
		assert.equal(safe(s).short, false);
	});

	test("a rent nobody wrote does not come back to be spent when the pay lands", () => {
		const pay = line("2026-12-24", 215_000, "INCOME", "Pay");
		// 3 650, less the 900 that had to leave, the home of the month to come, 330 and 220
		assert.equal(left(nurse("2026-12-24", [pay])), 142_000);
		assert.equal(safe(nurse("2026-12-24", [pay])).estimate, true);
	});

	test("the next balance says what was not written, as a figure and never as a line", () => {
		const s = nurse(
			"2026-12-16",
			[line("2026-12-10", -5_000, "GROCERIES")],
			{},
			[said("2026-12-16", 130_000, 78_000)],
		);
		// 1 500 less 50 written, 1 300 there: 150 left without a word
		const m = engine.month(s);
		assert.equal(m.notWrittenCents, 15_000);
		assert.equal(m.flow.outCents, 20_000);
		assert.equal(left(s), 52_000);
		assert.equal(m.topExpenses.length, 1);
		const more = nurse("2026-12-16", [], {}, [said("2026-12-16", 170_000)]);
		assert.equal(engine.month(more).notWrittenCents, -20_000);
		assert.equal(engine.month(more).flow.inCents, 20_000);
	});

	test("over two months, each has its days", () => {
		// 300 in 30 days, from 7 December to 5 January: 17 days before the 24th, 13 after
		const s = nurse("2027-01-05", [], {}, [said("2027-01-05", 120_000)]);
		assert.equal(engine.month(s, "2026-12").notWrittenCents, 17_000);
		assert.equal(engine.month(s, "2027-01").notWrittenCents, 13_000);
	});
});

describe("nothing counts twice", () => {
	test("notes taken out, then what they paid for", () => {
		const out = line("2026-12-07", -20_000, "CASH", "Cash machine");
		const paid = (cents: number, category: TxRow["category"]) => ({
			...line("2026-12-08", -cents, category),
			accountId: WRITTEN_CASH,
		});
		const s = nurse("2026-12-08", [
			out,
			paid(3_000, "GROCERIES"),
			paid(1_200, "EATING_OUT"),
		]);
		assert.equal(left(s), 40_000);
		const m = engine.month(s);
		assert.equal(m.flow.outCents, 20_000);
		const spent = (id: string) =>
			m.envelopes.find((e) => e.envelope === id)?.spentCents;
		assert.deepEqual(
			[spent("groceries"), spent("going_out"), spent("cash")],
			[3_000, 1_200, 15_800],
		);
		// notes from before: what they paid for is spent, the account does not move
		const old = nurse("2026-12-08", [paid(3_000, "GROCERIES")]);
		assert.equal(left(old), 60_000);
		assert.equal(engine.month(old).flow.outCents, 3_000);
	});

	test("money moved to savings leaves the account and is not spending", () => {
		const pay = line("2026-12-24", 215_000, "INCOME", "Pay");
		const move = line("2026-12-25", -20_000, "SAVINGS", "To my savings");
		const s = nurse("2026-12-26", [...PAID, pay, move]);
		assert.equal(left(s), 130_000, "it was already set aside in the plan");
		assert.equal(engine.month(s).flow.outCents, 0);
		assert.equal(engine.month(s).flow.setAsideCents, 20_000);
	});

	test("money brought back from savings is on the account: the plan asks for its own part, no more", () => {
		const pay = line("2026-12-24", 215_000, "INCOME", "Pay");
		const back = line("2026-12-25", 50_000, "SAVINGS", "From my savings");
		const s = (lines: TxRow[]) => nurse("2026-12-26", [...PAID, pay, ...lines]);
		assert.equal(left(s([back])) - left(s([])), 50_000);
	});

	test("a loan that was told is followed; without what is left of it, its payment is still kept", () => {
		const loan = { loanTo: "Sam", loanMonthly: 50 };
		const open = nurse(START, [], { ...loan, loanLeft: 900 });
		const debt = engine.today(open).stars.find((x) => x.id === "debt_left");
		assert.equal(debt?.valueCents, 90_000);
		const pay = line("2026-12-24", 215_000, "INCOME", "Pay");
		const unknown = nurse("2026-12-24", [...PAID, pay], loan);
		assert.equal(amounts(unknown)["Repayment to Sam still to make"], -5_000);
		const back = {
			...line("2026-12-28", -5_000, "DEBT", "Sam"),
			isDebtRepayment: true,
		};
		const then = nurse("2026-12-28", [...PAID, pay, back], loan);
		assert.equal(left(then), left(unknown));
		assert.equal(amounts(then)["Repayment to Sam still to make"], undefined);
	});
});

describe("a charge already paid is not owed again", () => {
	/** paid on `days`, 700 each; the pay of 2 000 on the 28th, always written */
	const rent = (today: string, days: string[], pays: string[]) =>
		told(today, {
			since: "2026-01-05",
			answers: {
				monthlyPay: 2_000,
				payDay: 28,
				housing: 700,
				balance: 1_000,
				stillToLeave: 0,
			},
			lines: [
				...pays.map((d) => line(d, 200_000, "INCOME", "Pay")),
				...days.map((d) => line(d, -70_000, "HOUSING", "Landlord")),
			],
		});
	const home = (s: Snapshot) => amounts(s)["Your home"] ?? 0;
	// the pay days of 2026 for the 28th: Fridays when it is a weekend
	const PAYS = ["2026-01-28", "2026-02-27", "2026-03-27", "2026-04-28"];

	test("a rent that leaves with the pay is counted once, whatever the day", () => {
		for (let n = 1; n <= PAYS.length; n++) {
			const pays = PAYS.slice(0, n);
			const s = rent(pays.at(-1) as string, pays, pays);
			assert.equal(home(s), 0, `after ${n}`);
			// with its last days too: the next one leaves with the next pay
			assert.equal(home(rent(addDays(s.today, 25), pays, pays)), 0);
		}
	});

	test("a true second rent in a long month is owed", () => {
		// the rent is of the 28th; the pay came on 27 March, then on 28 April: 28 March and 28 April
		const days = ["2026-01-28", "2026-02-28", "2026-03-28"];
		assert.equal(home(rent("2026-04-02", days, PAYS.slice(0, 3))), 0);
		// a pay two days late: the month holds the rents of 27 February and 27 March
		const late = ["2026-01-28", "2026-02-25", "2026-03-30"];
		const s = rent(
			"2026-03-10",
			["2026-01-27", "2026-02-27"],
			late.slice(0, 2),
		);
		assert.equal(engine.today(s).nextPayday, "2026-03-27");
		const long = rent(
			"2026-03-10",
			["2025-12-26", "2026-01-26", "2026-02-26"],
			["2026-01-28", "2026-02-25"],
		);
		assert.equal(home(long), -70_000, "26 March comes before the pay");
	});

	test("paid some days before its month, it is not owed in it", () => {
		// the rent of the 1st leaves on 27 February: March has its rent
		const days = ["2026-01-02", "2026-02-01", "2026-02-27"];
		const s = rent("2026-03-05", days, PAYS.slice(0, 2));
		assert.equal(home(s), 0);
	});
});

describe("money that comes when it comes", () => {
	const FREE = {
		payEvery: "changes",
		liveOn: 1_200,
		housing: 500,
		balance: 4_000,
		stillToLeave: 500,
	};
	const free = (
		today: string,
		lines: TxRow[] = [],
		answers: Record<string, unknown> = {},
		over: Partial<Snapshot> = {},
	) =>
		told(today, {
			since: "2026-12-10",
			answers: { ...FREE, ...answers },
			lines,
			...over,
		});

	test("the month's plan limits what is there, and the day it lasts to is beside it", () => {
		const t = engine.today(free("2026-12-10"));
		const flex = t.safeToSpend.paceCents * 31;
		assert.ok(
			Math.abs(t.safeToSpend.periodCents - (flex * 22) / 31) < 50,
			`${t.safeToSpend.periodCents}`,
		);
		assert.equal(t.lastsUntil, "2027-03-04");
		assert.deepEqual(
			t.stars.map((x) => x.id),
			["spent_written", "lasts_until"],
		);
	});

	test("an invoice is not a month's money: it moves the day, not the month", () => {
		const invoice = [line("2026-12-11", 300_000, "INCOME", "Client")];
		assert.equal(left(free("2026-12-11", invoice)), left(free("2026-12-11")));
		assert.equal(
			engine.today(free("2026-12-11", invoice)).lastsUntil,
			"2027-06-01",
		);
	});

	test("less is there than the plan has: what is there", () => {
		assert.equal(left(free("2026-12-10", [], { balance: 600 })), 10_000);
		assert.equal(left(free("2026-12-10", [], { balance: 300 })), -20_000);
	});

	test("money brought back from savings is there to live on: nobody asks to put it back", () => {
		const back = line("2027-01-02", 120_000, "SAVINGS", "From my savings");
		const s = free("2027-01-02", [back], { balance: 1_900 });
		// 1 900 and 1 200, less December's home and bills, and those of January
		assert.ok(left(s) > left(free("2027-01-02", [], { balance: 1_900 })));
		assert.doesNotMatch(Object.keys(amounts(s)).join(), /set aside/i);
	});

	test("a cost told for later is taken out in its own month, never before", () => {
		const tax = {
			id: "tax",
			direction: "out" as const,
			day: "2027-04-15",
			amountCents: 200_000,
			label: "Tax",
			exceptional: true,
			matchedTxId: null,
		};
		const s = free("2026-12-10", [], {}, { expected: [tax] });
		assert.equal(left(s), left(free("2026-12-10")));
		// the money is gone before the tax: it takes nothing from the months that come first
		assert.equal(engine.today(s).lastsUntil, "2027-03-04");
		const soon = { ...tax, day: "2027-02-10" };
		const near = free("2026-12-10", [], {}, { expected: [soon] });
		assert.equal(engine.today(near).lastsUntil, "2027-02-10");
	});

	test("no pay is ever expected, asked for, nor a month set aside", () => {
		for (const payEvery of ["changes", "none"]) {
			const s = free("2027-01-20", [], { payEvery });
			assert.doesNotMatch(
				JSON.stringify([engine.nudges(s), engine.today(s).stars]),
				/pay ?day|did your pay|set aside/i,
			);
			assert.equal(engine.month(s).plan.savingsTargetCents, 0);
		}
	});

	test("can I: within the plan yes, over it the two days, more than there is no", () => {
		const s = free("2026-12-10");
		assert.equal(engine.canIAfford(s, { amountCents: 5_000 }).verdict, "yes");
		const big = engine.canIAfford(s, { amountCents: 100_000 });
		assert.equal(big.verdict, "choice");
		assert.equal(big.lasts?.before, "2027-03-04");
		// the money is there: nothing calls them short of it
		assert.ok(!big.effects.some((e) => e.kind === "safe_to_spend"));
		assert.ok((big.lasts?.after ?? "") < "2027-03-04");
		assert.match(sp(big.reasons.join(" ")), /until .* instead of Thu 4 Mar/);
		assert.equal(engine.canIAfford(s, { amountCents: 360_000 }).verdict, "no");
	});

	test("a plan made by an older version, with a pay told for a pay that changes, still opens", () => {
		const s = nurse(START);
		const old = {
			...s,
			settings: {
				...s.settings,
				payday: { ...s.settings.payday, rhythm: { every: "changes" as const } },
			},
		};
		assert.ok(left(old) > 0);
		assert.ok(engine.today(old).lastsUntil);
	});
});

describe("can I afford it", () => {
	test("the same truth, and it says what it counts", () => {
		const s = nurse(START);
		const yes = engine.canIAfford(s, {
			amountCents: 3_000,
			envelope: "groceries",
		});
		assert.equal(yes.verdict, "yes");
		assert.match(yes.basis ?? "", /only what you told and wrote/);
		assert.ok(!yes.effects.some((e) => e.kind === "emergency"));
		const far = engine.canIAfford(s, { amountCents: 3_000_000 });
		assert.equal(far.verdict, "no");
		// the demo says it is one, a bank says nothing
		const demo = engine.canIAfford(at("2026-11-17"), { amountCents: 1_000 });
		assert.match(demo.basis ?? "", /invented/);
	});

	test("never a yes for more than is there, whatever the pots and the pays to come", () => {
		const every = { payEvery: "two_weeks", eachPay: 1_000, housing: 700 };
		for (const day of ["2026-12-10", "2027-01-04", "2027-01-20"])
			for (const envelope of ["personal", "unexpected", "going_out"] as const) {
				const s = told(day, {
					since: "2026-12-06",
					answers: { ...every, lastPay: "2026-12-04", balance: 150 },
				});
				const a = engine.canIAfford(s, { amountCents: 30_000, envelope });
				assert.ok(!/^yes/.test(a.verdict), `${day} ${envelope}`);
			}
	});

	test("after days without a word no day is said: nobody knows what will be there", () => {
		const s = told("2027-03-26", {
			since: "2027-01-05",
			answers: { ...ANSWERS, balance: 950 },
		});
		for (const envelope of ["going_out", "family_travel"] as const) {
			const a = engine.canIAfford(s, { amountCents: 18_000, envelope });
			assert.equal(a.verdict, "wait");
			assert.equal(a.waitUntil, null, envelope);
		}
	});

	test("several pays a month: the pot is full once they are all in, so months are said and no day", () => {
		const s = told("2027-01-10", {
			answers: {
				...ANSWERS,
				payDay: null,
				payEvery: "two_weeks",
				eachPay: 900,
				lastPay: "2027-01-08",
			},
		});
		const ask = (amountCents: number, day?: string) =>
			engine.canIAfford(s, { amountCents, envelope: "family_travel", day });
		const pot = ask(60_000);
		assert.equal(pot.verdict, "wait");
		assert.equal(pot.waitUntil, null, pot.reasons.join(" "));
		assert.ok((pot.waitMonths?.months ?? 0) > 1);
		assert.match(pot.reasons.join(" "), /holds/);
		// asked for a day by which that pot is full, it is a yes
		assert.equal(ask(60_000, "2027-12-20").verdict, "yes");
	});

	test("a day that is said holds: who follows the plan and asks again that day gets a yes", () => {
		let held = 0;
		let months = 0;
		for (const payDay of [1, 9, 15, 27, 31])
			for (const housing of [500, 780, 1_600])
				for (const envelope of [
					"personal",
					"going_out",
					"family_travel",
				] as const)
					for (const amountCents of [9_000, 15_000, 30_000, 60_000]) {
						const answers = { ...ANSWERS, payDay, housing };
						const live = (today: string) =>
							told(today, {
								since: START,
								answers,
								// they pay what must leave, get their pays, and spend nothing of the rest
								lines: lived(START, today, payDay, housing),
							});
						const a = engine.canIAfford(live("2027-01-10"), {
							amountCents,
							envelope,
						});
						if (a.verdict !== "wait") continue;
						if (!a.waitUntil) {
							months++;
							assert.ok(a.waitMonths);
							continue;
						}
						held++;
						const then = engine.canIAfford(live(a.waitUntil), {
							amountCents,
							envelope,
						});
						assert.match(
							then.verdict,
							/^yes/,
							`${payDay} ${housing} ${envelope} ${amountCents}: ${a.waitUntil} ${then.reasons.join(" ")}`,
						);
					}
		assert.ok(held > 10 && months > 5, `${held} ${months}`);
	});
});

/** What the month of a person who follows their plan writes: the pay on its day, the charges the day after. */
function lived(since: string, today: string, payDay: number, home: number) {
	const out: TxRow[] = [line(since, -90_000, "HOUSING", "All of it")];
	for (let d = addDays(since, 1); d <= today; d = addDays(d, 1)) {
		const v = engine.today(
			told(d, {
				since,
				answers: { ...ANSWERS, payDay, housing: home },
				lines: out,
			}),
		);
		if (v.nextPayday === addDays(d, 1) && addDays(d, 1) <= today) {
			const next = addDays(d, 1);
			out.push(line(next, 215_000, "INCOME", "Pay"));
			if (addDays(next, 1) <= today)
				out.push(
					line(addDays(next, 1), -home * 100, "HOUSING", "Landlord"),
					line(addDays(next, 1), -15_000, "SUBSCRIPTIONS", "Power"),
				);
		}
	}
	// a coffee somebody paid for them: they are not away
	return [...out, line(today, 0, "EATING_OUT", "Coffee")];
}
