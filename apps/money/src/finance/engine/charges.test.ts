// What must leave the account and is written nowhere: it stays taken off until its own line, their answer or a
// new balance. An invented person paid 2 000 on the 28th, with a rent of 700 on the 5th.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Snapshot, ToldBalance, TxRow } from "../contract";
import { ctxOf } from "./context";
import { engine } from "./index";
import { matchesLoan } from "./ledger";
import { line, told } from "./test-kit";
import { openCharges } from "./written";

const SINCE = "2026-03-03";
const ANSWERS = {
	monthlyPay: 2_000,
	payDay: 28,
	housing: 700,
	homeDay: 5,
	balance: 900,
};
type Balance = Pick<ToldBalance, "day" | "cents"> & Partial<ToldBalance>;

const life = (
	today: string,
	lines: TxRow[] = [],
	answers: Record<string, unknown> = {},
	more: Balance[] = [],
	since = SINCE,
): Snapshot => {
	const s = told(today, { since, lines, answers: { ...ANSWERS, ...answers } });
	const first = s.settings.balances ?? [];
	return {
		...s,
		settings: {
			...s.settings,
			balances: [
				...first.filter((b) => !more.some((m) => m.day === b.day)),
				...more.map((b) => ({
					at: `${b.day}T12:00:00.000Z`,
					toLeaveCents: null,
					...b,
				})),
			],
		},
	};
};
const rent = (day: string) => line(day, -70_000, "HOUSING", "Mr Smith");
const pay = (day: string) => line(day, 200_000, "INCOME", "Acme payroll");
const food = (day: string, cents = 1_000) => line(day, -cents, "GROCERIES");
const left = (s: Snapshot) => engine.today(s).safeToSpend.periodCents;
const asks = (s: Snapshot, rule: string) =>
	engine.nudges(s).filter((x) => x.rule === rule);

describe("a rent nobody wrote", () => {
	test("is still taken off once the next one is written: April's pays April's", () => {
		for (const [today, since] of [
			["2026-04-06", [pay("2026-03-27"), rent("2026-04-05")]],
			[
				"2026-05-06",
				[
					pay("2026-03-27"),
					rent("2026-04-05"),
					pay("2026-04-28"),
					rent("2026-05-05"),
				],
			],
		] as const) {
			const word = food(today);
			const without = life(today, [...since, word]);
			const written = life(today, [rent("2026-03-05"), ...since, word]);
			assert.equal(left(without), left(written), today);
			assert.equal(engine.today(without).safeToSpend.estimate, true);
		}
	});

	test("the account could not cover it: the free figure stops at 0, and the rest comes off the next pay", () => {
		const poor = { balance: 300 };
		const before = life("2026-03-10", [food("2026-03-10")], poor);
		assert.equal(left(before), 0);
		const then = [food("2026-03-10"), pay("2026-03-27")];
		const s = life("2026-03-27", then, poor);
		assert.equal(
			left(s),
			left(life("2026-03-27", [...then, rent("2026-03-05")], poor)),
		);
		// 300, 10 of food, 2 000, less two rents, then what the plan sets aside
		assert.ok(left(s) <= 89_000, `${left(s)}`);
	});

	test("told for the day before the pay, one that once left on the day of the pay is still kept before it", () => {
		// the 28th of March is a Saturday: the pay came on the 27th, the day of the rent
		const s = life(
			"2026-04-10",
			[pay("2026-03-27"), rent("2026-03-27")],
			{ homeDay: 27, balance: 500 },
			[],
			"2026-03-20",
		);
		const kept = engine
			.today(s)
			.safeToSpend.breakdown.filter((x) => x.label.includes("home"));
		assert.deepEqual(
			kept.map((x) => x.amountCents),
			[-70_000],
		);
	});

	test("a rent paid late is the one that was open, and nothing is left to ask", () => {
		const s = life("2026-03-16", [rent("2026-03-14")]);
		assert.equal(openCharges(ctxOf(s)).length, 0);
		assert.equal(left(s), 20_000);
	});

	test("a new balance holds what left: nothing is owed from before it", () => {
		const s = life("2026-03-12", [], {}, [
			{ day: "2026-03-12", cents: 50_000 },
		]);
		assert.equal(left(s), 50_000);
	});

	test("nothing to leave before a pay that is not there yet says nothing of a rent after that pay", () => {
		// 3 000 on the 26th, the pay of the 25th awaited: the rent of the 5th leaves once it came
		const s = life("2026-03-26", [], { payDay: 25 }, [
			{ day: "2026-03-26", cents: 300_000, toLeaveCents: 0, payIn: false },
		]);
		assert.equal(left(s), 230_000);
	});

	test("the rent they had in mind, the day after a pay that is late, is not taken off twice", () => {
		// 700 to leave, said on the pay day: it is the rent of two days later
		const on = (today: string, lines: TxRow[] = []) =>
			life(today, lines, { payDay: 3 }, [
				{ day: SINCE, cents: 90_000, toLeaveCents: 70_000, payIn: false },
			]);
		const late = [rent("2026-03-05")];
		for (const s of [
			on("2026-03-04"),
			on("2026-03-06"),
			on("2026-03-06", late),
		])
			assert.equal(left(s), 20_000, s.today);
	});

	test("a home of a day nobody knows is not moved behind a pay that is awaited today", () => {
		const day = { homeDay: undefined };
		const on = (today: string) => left(life(today, [], day));
		assert.equal(on("2026-03-27"), on("2026-03-28"));
	});

	test("after a few days it is asked, for its day and once; no gives the money back", () => {
		const word = food("2026-03-08");
		assert.equal(asks(life("2026-03-08", [word]), "P6").length, 0);
		const s = life("2026-03-09", [word]);
		const [ask, ...more] = asks(s, "P6");
		assert.equal(more.length, 0);
		assert.equal(ask?.title, "Did your rent of Thu 5 Mar leave?");
		const [yes, no] = ask?.actions ?? [];
		assert.deepEqual(yes?.mutation, {
			type: "charge_left",
			what: "home",
			day: "2026-03-05",
			left: { amountCents: 70_000, label: "Home", category: "HOUSING" },
		});
		assert.ok(
			no?.mutation?.type === "charge_left" && no.mutation.left === null,
		);
		// a dismissed card does not come back
		const closed = {
			...s,
			nudgeLog: [
				{ key: ask?.key ?? "", pushedAt: null, dismissedAt: s.now },
			] as unknown as Snapshot["nudgeLog"],
		};
		assert.equal(asks(closed, "P6").length, 0);

		const kept = life("2026-03-09", [word], {}, [
			{
				day: SINCE,
				cents: 90_000,
				at: `${SINCE}T00:00:00.000Z`,
				notLeft: [{ what: "home", day: "2026-03-05" }],
			},
		]);
		assert.equal(asks(kept, "P6").length, 0);
		assert.equal(left(kept) - left(s), 70_000);
	});

	test("yes writes a line that is this charge: the figure does not move", () => {
		const word = food("2026-03-09");
		const s = life("2026-03-09", [word]);
		const wrote = line("2026-03-05", -70_000, "HOUSING", "Home");
		assert.equal(left(life("2026-03-09", [word, wrote])), left(s));
	});

	test("a bill their lines showed three times is held to the same rule", () => {
		const bill = (day: string) =>
			line(day, -6_000, "SUBSCRIPTIONS", "Power Co");
		const seen = ["2026-03-10", "2026-04-10", "2026-05-10"].map(bill);
		const homes = ["2026-03-05", "2026-04-05", "2026-05-05", "2026-06-05"];
		const pays = ["2026-03-27", "2026-04-28", "2026-05-28"];
		const lines = [...seen, ...homes.map(rent), ...pays.map(pay)];
		const word = food("2026-06-15");
		const s = life("2026-06-15", [...lines, word]);
		const [ask] = asks(s, "P6");
		assert.match(ask?.title ?? "", /Power Co of Wed 10 Jun/);
		assert.deepEqual(ask?.untrusted, ["Power Co"]);
		assert.equal(
			left(life("2026-06-15", [...lines, word, bill("2026-06-10")])),
			left(s),
		);
	});
});

describe("the pay came, and nobody knows its day", () => {
	/** paid 2 050 around the end of the month, a rent of 640 on the 5th, 190 a month for a loan on the 10th */
	const NADIA = {
		payEvery: "month",
		monthlyPay: 2_050,
		payDay: null,
		balance: 1_812,
		payInIt: true,
		housing: 640,
		homeDay: 5,
		loanMonthly: 190,
	};
	const on = (today: string, lines: TxRow[] = [], answers = {}) =>
		life(today, lines, { ...NADIA, ...answers }, [], "2026-12-30");

	test("the money lasts about a month after it, never two days", () => {
		const t = engine.today(on("2026-12-30"));
		// to 29 January, a month after it
		assert.equal(t.daysLeft, 31);
		assert.equal(t.pay.about, "2027-01-29");
		assert.equal(t.pay.next, null);
		assert.equal(t.safeToSpend.periodCents, (1_812 - 640 - 190) * 100);
	});

	test("a loan of a day nobody knows leaves once in that month, not twice", () => {
		// 812 the day before the pay, which is written when it comes
		const s = life(
			"2026-12-30",
			[line("2026-12-30", 205_000, "INCOME", "Salary")],
			{ ...NADIA, balance: 812, payInIt: false },
			[],
			"2026-12-29",
		);
		assert.equal(left(s), (812 + 2_050 - 640 - 190) * 100);
	});

	test("not there yet: to the end of the month, and never less than a week", () => {
		assert.equal(
			engine.today(on("2026-12-30", [], { payInIt: false })).daysLeft,
			7,
		);
	});

	test("early in a month, the end of the month is the later of the two", () => {
		const t = engine.today(life("2027-01-02", [], NADIA, [], "2027-01-02"));
		assert.equal(t.daysLeft, 31);
	});

	test("two pays say the day: it is read, and the month opens on it", () => {
		const lines = [
			line("2026-11-30", 205_000, "INCOME", "Clinique pay"),
			line("2026-12-30", 205_000, "INCOME", "Clinique pay"),
		];
		const t = engine.today(on("2026-12-30", lines));
		// the 30th of January is a Saturday
		assert.equal(t.pay.next, "2027-01-29");
		assert.equal(t.pay.opensMonth, true);
	});
});

describe("the loan is known by its name, wherever a line says it", () => {
	const settings = (matchers: string[]) =>
		({ loan: { matchers } }) as unknown as Snapshot["settings"];
	const wrote = (description: string, by = "written") =>
		({
			description,
			merchant: description,
			counterparty: null,
			amountCents: -19_000,
			accountId:
				by === "written" ? line("2026-01-01", 1, "OTHER").accountId : "bank-1",
		}) as unknown as Parameters<typeof matchesLoan>[0];

	test("whatever its case and accents, in what they wrote or in their file", () => {
		for (const text of [
			"PRLV SEPA DIAC CREDIT AUTO 0042",
			"Crédit auto",
			"loan: credit  AUTO january",
		])
			assert.ok(matchesLoan(wrote(text), settings(["Crédit auto"])), text);
		assert.ok(!matchesLoan(wrote("CREDITAUTOMAT"), settings(["Crédit auto"])));
	});

	test("the amount without the name is asked, and is the loan until they say", () => {
		const answers = { loanMonthly: 190, balance: 2_000 };
		const paid = {
			...line("2026-03-10", -19_000, "OTHER", "DIAC"),
			userCategorized: false,
			confidence: 0,
		};
		const word = [rent("2026-03-05")];
		const s = life("2026-03-11", [...word, paid], answers);
		const [ask] = asks(s, "P7");
		assert.equal(ask?.title, "Is this your loan?");
		assert.deepEqual(ask?.untrusted, ["DIAC"]);
		// 2 000 less the rent and the payment: not a second one
		assert.equal(left(s), 111_000);
		const no = life(
			"2026-03-11",
			[...word, { ...paid, debtUserSet: true }],
			answers,
		);
		assert.equal(asks(no, "P7").length, 0);
		assert.equal(left(no), 92_000);
	});
});

describe("one list of charges", () => {
	test("what is coming is what the account keeps", () => {
		const s = life(SINCE, [], { loanMonthly: 190 });
		const { upcoming, safeToSpend } = engine.today(s);
		assert.deepEqual(
			upcoming.map((u) => [u.day, u.label, u.amountCents]),
			[["2026-03-05", "Your home", 70_000]],
		);
		// a loan whose day nobody knows is kept, and no day is made up for it
		assert.equal(safeToSpend.periodCents, 90_000 - 70_000 - 19_000);
		assert.equal(safeToSpend.chargesGuessed, true);
	});

	test("day after day, every charge listed is one of the walk, and the other way round", () => {
		const bills = ["2026-03-12", "2026-04-12", "2026-05-12"].map((d) =>
			line(d, -6_000, "SUBSCRIPTIONS", "Power Co"),
		);
		const all = [
			...bills,
			...["2026-03-05", "2026-04-05", "2026-05-05"].map(rent),
			...["2026-03-27", "2026-04-28", "2026-05-28"].map(pay),
		];
		for (let n = 1; n <= 28; n++) {
			const today = `2026-05-${String(n).padStart(2, "0")}`;
			const s = life(
				today,
				all.filter((t) => t.bookingDate <= today),
			);
			const listed = engine
				.today(s)
				.upcoming.filter((u) => u.source !== "expected" && u.envelope)
				.map((u) => `${u.day} ${u.amountCents}`);
			const paid = new Set(all.map((t) => t.bookingDate));
			const due = [
				["2026-05-05", 70_000],
				["2026-05-12", 6_000],
				["2026-06-05", 70_000],
			].filter(
				([d]) =>
					(d as string) >= today &&
					(d as string) <=
						new Date(Date.parse(today) + 6 * 86_400_000)
							.toISOString()
							.slice(0, 10) &&
					!(d === today && paid.has(d as string)),
			);
			assert.deepEqual(
				listed,
				due.map(([d, c]) => `${d} ${c}`),
				today,
			);
		}
	});
});

test("a two-weekly pay that comes late does not move the days after it; a second one does", () => {
	const every = {
		payEvery: "two_weeks",
		monthlyPay: undefined,
		payDay: undefined,
		eachPay: 900,
		lastPay: "2026-02-27",
	};
	const next = (today: string, days: string[]) =>
		engine.today(
			life(
				today,
				days.map((d) => line(d, 90_000, "INCOME", "Acme payroll")),
				every,
			),
		).pay.next;
	// due on 13 March, it came nine days later: the one after is still the 27th
	assert.equal(next("2026-03-23", ["2026-03-22"]), "2026-03-27");
	assert.equal(next("2026-04-06", ["2026-03-22", "2026-04-05"]), "2026-04-19");
});
