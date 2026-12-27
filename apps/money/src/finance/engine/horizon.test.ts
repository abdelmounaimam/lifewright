// Until when the money must last, without a bank: the next pay when its day is known, about a month otherwise,
// never the end of the calendar month. So a night in which nothing came changes nothing: what is free stays, and a
// day of it has one day less to be spread over.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { ToldBalance, TxRow } from "../contract";
import { ctxOf } from "./context";
import { engine } from "./index";
import { LIVES, life } from "./lives-kit";
import { safeToSpend } from "./safe-to-spend";
import { line, told } from "./test-kit";
import { daysAway, stillToLeave, toLeaveNow, usualADay } from "./written";

/** 14 months. */
const DAYS = 425;
/** First days around the turn of a month, short and long ones. */
const STARTS = [
	"2026-02-27",
	"2026-03-28",
	"2026-05-29",
	"2026-07-30",
	"2026-12-31",
	"2027-01-01",
	"2027-02-02",
	"2027-03-03",
];
/** Each answer of the setup may be "I do not know". What must still leave is said, or not. */
const UNKNOWN: Record<string, unknown>[] = [
	{ payDay: null, secondPayDay: null, lastPay: null },
	{ monthlyPay: null, eachPay: null, liveOn: null },
	{ homeDay: null },
	{ housing: null, homeDay: null },
	{ stillToLeave: 300 },
	{ payInIt: true },
	{ payInIt: false },
];
const answersOf = (n: number): Record<string, unknown> =>
	Object.assign({}, ...UNKNOWN.filter((_, i) => n & (1 << i)));
/** Two of the ways to answer for each life; every one of them, in forty minutes, with EVERY_ANSWER=1. */
const waysOf = (seed: number): number[] =>
	process.env.EVERY_ANSWER
		? Array.from({ length: 2 ** UNKNOWN.length }, (_, n) => n)
		: [seed * 74, seed * 74 + 37].map((n) => n % 128);
/** A month from today counts 29 to 32 days, today and its last day in it: this is all it can move a day of. */
const MONTHS = 1 - 29 / 32;
/** A pay is looked for on its day and the three after, then it is late. */
const LATE = 4;

test("nothing came in the night: what is free stays, over one day less", () => {
	for (let seed = 1; seed <= LIVES; seed++) {
		const from = STARTS[seed % STARTS.length] as string;
		const x = life(seed, from, DAYS);
		for (const n of waysOf(seed)) {
			const answers = answersOf(n);
			// they write their food every fifth day: the days between are the quiet ones
			const quiet = new Set(
				x.lines
					.filter(
						(l) =>
							l.category !== "GROCERIES" ||
							daysBetween(from, l.bookingDate) % 5 === 0,
					)
					.map((l) => l.id),
			);
			const happens = new Set([
				...x.lines.filter((l) => quiet.has(l.id)).map((l) => l.bookingDate),
				...x.balances.map((b) => b.day),
				...x.events.flatMap((e) =>
					e.kind === "food" ? [] : [e.due, addDays(e.due, 1), e.day],
				),
			]);
			let was: { free: number; days: number; perDay: number } | null = null;
			let payDay = "";
			for (let i = 0; i <= DAYS; i++) {
				const today = addDays(from, i);
				const s = x.on(today, answers);
				s.transactions = s.transactions.filter((t) => quiet.has(t.id));
				const c = ctxOf(s);
				const { free, safe, daysLeft: days } = safeToSpend(c);
				const now = { free, days, perDay: safe.perDayCents };
				const waited =
					payDay && today >= payDay && daysBetween(payDay, today) < LATE;
				if (!waited) payDay = c.cal.nextPay ?? "";
				const at = `life ${seed} (${x.kind}, ${JSON.stringify(answers)}) on ${today}`;
				// the money lasted to the pay, and it is not there
				const late = waited || was?.days === 1;
				if (was && !happens.has(today) && !late && !daysAway(c)) {
					assert.ok(
						Math.abs(free - was.free) <= 1,
						`${at}: free ${was.free}, then ${free}`,
					);
					const most = days === was.days - 1 ? 1 / days : MONTHS;
					assert.ok(
						Math.abs(now.perDay - was.perDay) <=
							most * Math.abs(was.perDay) + 1,
						`${at}: ${was.perDay} a day over ${was.days}, then ${now.perDay} over ${days}`,
					);
				}
				was = now;
			}
		}
	}
});

/** Somebody on `today`, started on `since` with these answers, who wrote `lines` and said `said` since. */
const someone = (
	today: string,
	since: string,
	answers: Record<string, unknown>,
	lines: TxRow[] = [],
	said: (Pick<ToldBalance, "cents" | "day"> & Partial<ToldBalance>)[] = [],
) => {
	const s = told(today, { since, answers, lines });
	s.settings.balances = [
		...(s.settings.balances ?? []),
		...said.map((b) => ({
			at: `${b.day}T20:00:00.000Z`,
			toLeaveCents: null,
			...b,
		})),
	];
	return s;
};
const pay = (day: string, amount: number) =>
	line(day, amount * 100, "INCOME", "Acme payroll");

describe("the end of the calendar month brings no money", () => {
	const WEEKLY = {
		payEvery: "week",
		eachPay: 500,
		lastPay: "2026-01-23",
		balance: 1_500,
		housing: 640,
		homeDay: 5,
	};

	test("paid every week: to the next pay, on the 31st as on the 1st", () => {
		const on = (today: string) =>
			engine.today(
				someone(today, "2026-01-24", WEEKLY, [
					line("2026-01-30", 50_000, "INCOME", "Acme payroll"),
				]),
			);
		const [last, first] = [on("2026-01-31"), on("2026-02-01")];
		assert.equal(last.nextPayday, "2026-02-06");
		assert.deepEqual([last.daysLeft, first.daysLeft], [6, 5]);
		assert.equal(last.safeToSpend.periodCents, first.safeToSpend.periodCents);
	});

	test("only the balance is known: about a month, whichever day they start on", () => {
		for (const payEvery of ["month", "week", "twice", "changes", "none", null])
			for (const day of ["2026-12-30", "2026-12-31", "2027-01-01"]) {
				const start = { payEvery, balance: 812 };
				const t = engine.today(someone(day, day, start));
				assert.equal(t.daysLeft, 32, `${payEvery}, ${day}`);
				assert.equal(t.safeToSpend.periodCents, 81_200);
				// a rent of the month to come is kept before the 1st
				const home = { ...start, housing: 640, homeDay: 5 };
				assert.equal(
					safeToSpend(ctxOf(someone(day, day, home))).free,
					17_200,
					`${payEvery}, ${day}`,
				);
			}
	});

	test("on the plan of a month: a day is a day of the plan, or less when less is there", () => {
		const live = (day: string, balance: number, lines: TxRow[] = []) =>
			engine.today(
				someone(
					day,
					"2026-12-10",
					{ payEvery: "none", liveOn: 1_100, housing: 500, balance },
					[line("2026-12-28", -1_000, "GROCERIES"), ...lines],
				),
			).safeToSpend;
		const day = (d: string) => live(d, 9_000).perDayCents;
		assert.equal(day("2026-12-30"), day("2026-12-31"));
		assert.equal(day("2026-12-31"), day("2027-01-01"));
		// the week is not cut short by the month that ends in it
		assert.equal(live("2026-12-30", 9_000).weekCents, 5 * day("2026-12-30"));
		// over the plan of December: nothing of it is left, and January has its own
		const over = [line("2026-12-29", -90_000, "GROCERIES")];
		assert.equal(live("2026-12-31", 9_000, over).perDayCents, 0);
		assert.equal(
			live("2027-01-01", 9_000, over).perDayCents,
			day("2027-01-01"),
		);
	});
});

test("days without a word cost what the plan has for each, in its own month", () => {
	const START = { payEvery: "none", liveOn: 1_100, housing: 0, balance: 9_000 };
	const word = [line("2027-01-10", -1_000, "GROCERIES")];
	const c = (day: string) => ctxOf(someone(day, "2027-01-05", START, word));
	const free = (day: string) => safeToSpend(c(day)).free;
	for (let day = "2027-01-20"; day < "2027-02-20"; day = addDays(day, 1)) {
		const next = c(addDays(day, 1));
		const cost = usualADay(next, next.current);
		assert.ok(
			Math.abs(free(day) - free(next.s.today) - cost) <= 1,
			`${day}: ${free(day)}, then ${free(next.s.today)}`,
		);
	}
});

describe("nobody knows the day of the pay", () => {
	const START = {
		payEvery: "month",
		monthlyPay: 2_500,
		payDay: null,
		payInIt: true,
		balance: 2_500,
		housing: 1_770,
		homeDay: 4,
	};
	const JUNE = [line("2026-06-04", -177_000, "HOUSING", "Landlord")];

	test("a balance told a month after the last pay shows the next one: the rent after it is kept", () => {
		const s = someone("2026-06-22", "2026-05-24", START, JUNE, [
			{ day: "2026-06-22", cents: 320_200 },
		]);
		const t = engine.today(s);
		assert.equal(t.safeToSpend.periodCents, 320_200 - 177_000);
		assert.equal(t.pay.about, "2026-07-21");
		const { verdict } = engine.canIAfford(s, { amountCents: 230_000 });
		assert.ok(!verdict.startsWith("yes"), verdict);
		// no more there than the lines say: the pay did not come yet, and is still looked for
		const same = someone("2026-06-22", "2026-05-24", START, JUNE, [
			{ day: "2026-06-22", cents: 70_000 },
		]);
		assert.equal(engine.today(same).pay.about, "2026-06-23");
	});

	test("the sheet speaks for the month after the pay it may hold", () => {
		const { balance } = engine.today(
			someone("2026-06-22", "2026-05-24", START, JUNE),
		);
		assert.equal(balance?.toLeaveCents, 177_000);
	});

	test("from the day it is looked for the money has a month to last, and nobody is called short of that pay", () => {
		const on = (day: string) =>
			engine.today(someone(day, "2026-05-24", START, JUNE));
		assert.equal(on("2026-06-23").pay.about, "2026-06-23");
		assert.equal(on("2026-06-24").pay.about, "2026-07-24");
		// 730 there, and the rent of July to keep: nothing is free, and the pay will come
		const { safeToSpend: safe, nudges } = on("2026-06-24");
		assert.equal(safe.periodCents, 0);
		assert.equal(
			safe.breakdown.reduce((t, b) => t + b.amountCents, 0),
			0,
		);
		assert.ok(!nudges.some((n) => n.rule === "R3"));
	});

	test("less there than what must leave: what they told is kept first, and the words say why it is not whole", () => {
		const start = {
			monthlyPay: 2_050,
			payDay: null,
			payInIt: false,
			balance: 812,
			housing: 640,
			homeDay: 5,
			loanMonthly: 190,
		};
		const { safeToSpend: safe } = engine.today(
			someone("2026-12-29", "2026-12-29", start),
		);
		assert.deepEqual(
			safe.breakdown
				.slice(1)
				.map((b) => [b.label.replace(/\s/g, " "), b.amountCents]),
			[
				["Your home", -64_000],
				["Payment of your loan (190 €), as far as the money goes", -17_200],
			],
		);
	});

	test("a balance that shows the pay does not say its day: it came about when it was looked for", () => {
		const about = (day: string) =>
			engine.today(
				someone("2026-06-30", "2026-05-24", START, JUNE, [
					{ day: "2026-06-20", cents: 60_000 },
					{ day, cents: 320_200 },
				]),
			).pay.about;
		assert.equal(about("2026-06-29"), "2026-07-23");
		assert.equal(about("2026-06-22"), "2026-07-21");
	});

	test("a pay dated after the balance is never in it, whatever they said", () => {
		for (const since of ["2026-02-27", "2026-02-28", "2026-03-01"]) {
			const start = { ...START, balance: 900, housing: 600, homeDay: 10 };
			const left = (lines: TxRow[]) =>
				engine.today(someone("2026-03-02", since, start, lines)).safeToSpend
					.periodCents;
			assert.equal(left([]), 30_000, since);
			assert.equal(left([pay("2026-03-02", 1_500)]), 180_000, since);
		}
		// written with the day of the balance, it is the one they spoke of
		const start = { ...START, balance: 900, housing: 600, homeDay: 10 };
		const same = [pay("2026-03-02", 1_500)];
		assert.equal(
			engine.today(someone("2026-03-02", "2026-03-02", start, same)).safeToSpend
				.periodCents,
			30_000,
		);
	});
});

test("a rent that leaves on the Friday a pay is looked for: said and told, it comes off once", () => {
	// the 15th of August 2026 is a Saturday: the pay may come on the 14th, or on the 15th
	const left = (toLeaveCents: number | null) =>
		engine.today(
			someone(
				"2026-08-04",
				"2026-07-20",
				{
					monthlyPay: 2_000,
					payDay: 15,
					balance: 1_000,
					housing: 690,
					homeDay: 14,
				},
				[],
				[{ day: "2026-08-04", cents: 300_000, toLeaveCents }],
			),
		);
	const known = left(null);
	assert.equal(known.balance?.toLeaveCents, 69_000);
	assert.equal(
		left(69_000).safeToSpend.periodCents,
		known.safeToSpend.periodCents,
	);
	// they said nothing leaves before the 14th: the rent of that day is still kept
	assert.equal(left(0).safeToSpend.periodCents, known.safeToSpend.periodCents);
});

test("what they said must leave speaks for its own days: a balance told later does not make it last", () => {
	const START = {
		payEvery: "changes",
		liveOn: 2_000,
		balance: 5_000,
		housing: 900,
		homeDay: 26,
	};
	const paid = [line("2026-08-26", -90_000, "HOUSING", "Landlord")];
	const c = (today: string) =>
		ctxOf(
			someone(today, "2026-07-01", START, paid, [
				{ day: "2026-07-27", cents: 450_000, toLeaveCents: 90_000 },
			]),
		);
	// this much left to 26 August, they said: on the 10th that is true of a part of the month to come only
	assert.equal(stillToLeave(c("2026-07-27")), 90_000);
	assert.equal(stillToLeave(c("2026-08-10")), null);
	assert.equal(toLeaveNow(c("2026-08-26")).cents, 0);
	assert.equal(toLeaveNow(c("2026-08-27")).cents, 90_000);
});

describe("a word that leaves out a charge whose day is known does not free its money", () => {
	const START = {
		payEvery: "changes",
		liveOn: 2_400,
		balance: 2_614,
		housing: 1_070,
		homeDay: 19,
	};
	const on = (
		today: string,
		said: Partial<ToldBalance>,
		lines: TxRow[] = [],
		start: Record<string, unknown> = START,
	) =>
		someone(today, "2026-07-01", start, lines, [
			{ day: "2026-07-31", cents: 200_000, toLeaveCents: 0, ...said },
		]);
	const PAID = [line("2026-07-19", -107_000, "HOUSING", "Landlord")];

	test("nothing more this month, they say on the 31st: the home of the 19th is kept, and it is said", () => {
		const s = on("2026-07-31", {}, PAID);
		const t = engine.today(s);
		assert.equal(safeToSpend(ctxOf(s)).free, 93_000);
		assert.equal(t.balance?.toLeaveCents, 107_000);
		const plain = (x = "") => x.replace(/\s/g, " ");
		assert.match(
			plain(t.balance?.toLeaveFrom),
			/^0 € said on .+\. Your home of Wed 19 Aug is kept: 1 070 €\.$/,
		);
		assert.ok(
			t.safeToSpend.breakdown.some(
				(b) =>
					b.label === "Your home of Wed 19 Aug is kept" &&
					b.amountCents === -107_000,
			),
		);
		assert.ok(
			!engine.canIAfford(s, { amountCents: 95_000 }).verdict.startsWith("yes"),
		);
		// against their word it takes what is there, and calls nobody short
		const less = safeToSpend(ctxOf(on("2026-07-31", { cents: 49_800 }, PAID)));
		assert.equal(less.free, 0);
		assert.equal(
			less.safe.breakdown.reduce((x, b) => x + b.amountCents, 0),
			0,
		);
		// a word that says enough stands as it is, one that says less is raised, and no more
		const free = (toLeaveCents: number) =>
			safeToSpend(ctxOf(on("2026-07-31", { toLeaveCents }, PAID))).free;
		assert.deepEqual(
			[30_000, 107_000, 150_000].map(free),
			[93_000, 93_000, 50_000],
		);
	});

	test("it has left already: by its line or their word, it is not kept", () => {
		const early = line("2026-08-14", -107_000, "HOUSING", "Landlord");
		const written = on("2026-08-14", {}, [...PAID, early]);
		assert.deepEqual(toLeaveNow(ctxOf(written)).kept, []);
		const word = { notLeft: [{ what: "home", day: "2026-08-19" }] };
		const none = on("2026-07-31", word, [], START);
		assert.equal(safeToSpend(ctxOf(none)).free, 200_000);
		// what they said beside it stays
		const rest = on("2026-07-31", { ...word, toLeaveCents: 30_000 });
		assert.equal(safeToSpend(ctxOf(rest)).free, 170_000);
	});

	test("within three days, or on a day nobody knows, their word stands", () => {
		const free = (homeDay: number | null) =>
			safeToSpend(ctxOf(on("2026-07-31", {}, [], { ...START, homeDay }))).free;
		assert.equal(free(3), 200_000);
		assert.equal(free(null), 200_000);
		assert.equal(free(4), 93_000);
	});

	test("a word that was raised is not carried to the next balance as if they had said it", () => {
		assert.equal(stillToLeave(ctxOf(on("2026-07-31", {}))), null);
		assert.equal(
			stillToLeave(ctxOf(on("2026-07-31", { toLeaveCents: 107_000 }))),
			107_000,
		);
	});
});
