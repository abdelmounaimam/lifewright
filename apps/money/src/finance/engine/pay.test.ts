// The pay of somebody without a bank: it is spendable once it is on the account, and until then it only pays
// what is to come. An invented barista of Montréal, 1 400 a month for a home of 650: 390 of everyday spending,
// 790 of fixed charges (650, 80, 60), 80 to set aside, 140 in the pots. On the first day 500 is on the account and
// nothing must leave it.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addDays, daysBetween } from "@lifewright/app/dates";

import type {
	PlanVersion,
	Settings,
	Snapshot,
	TxRow,
} from "#/finance/contract";

import { ctxOf } from "./context";
import { engine } from "./index";
import { monthOfStart } from "./months";
import { safeToSpend } from "./safe-to-spend";
import { line, startOf, told } from "./test-kit";

const LINES = {
	housing: 650,
	bills: 80,
	transport: 60,
	groceries: 210,
	going_out: 110,
	personal: 70,
	family_travel: 70,
	unexpected: 60,
	giving: 10,
} as const;
const PLAN: PlanVersion = {
	id: "plan-start",
	effectiveMonth: "2026-01",
	lines: Object.entries(LINES).map(([envelope, x]) => ({
		envelope: envelope as keyof typeof LINES,
		amountCents: x * 100,
	})),
	savingsTargetCents: 8_000,
	debtTargetCents: 0,
	expectedNetCents: 140_000,
	reason: "Starting plan",
	createdAt: "2026-01-01T00:00:00.000Z",
};

type Pay = Partial<Settings["payday"]>;
function barista(
	today: string,
	lines: TxRow[] = [],
	payday: Pay = {},
	over: Partial<Snapshot> = {},
): Snapshot {
	const s = told(today, {
		since: "2026-11-10",
		answers: {
			monthlyPay: 1_400,
			payDay: 31,
			housing: 650,
			balance: 500,
			stillToLeave: 0,
		},
		lines,
	});
	return {
		...s,
		country: "CA",
		plans: [PLAN],
		settings: {
			...s.settings,
			payday: { ...s.settings.payday, minSalaryCents: 84_000, ...payday },
		},
		...over,
	};
}
const pay = (day: string, cents = 67_000) =>
	line(day, cents, "INCOME", "Corner Roastery payroll");
const left = (s: Snapshot) => engine.today(s).safeToSpend.periodCents;
const rules = (s: Snapshot, rule: string) =>
	engine.nudges(s).filter((x) => x.rule === rule);

describe("money in is there, whoever sent it: the question only says how it reads", () => {
	const some = (name: string) => line("2026-12-12", 30_000, "INCOME", name);
	const PAID = pay("2026-11-30", 140_000);

	test("it moves what is left the same way before and after the answer", () => {
		const s = barista("2026-12-13", [some("J. Tremblay")]);
		// 500 and 300, less the home of 650 they told: the pay of 30 November is late and covers nothing
		assert.equal(left(s), 15_000);
		assert.equal(rules(s, "P1").length, 1);
		for (const answer of [
			{ notPay: ["j tremblay"] },
			{ employerHints: ["J. Tremblay"] },
		]) {
			const then = barista("2026-12-13", [some("J. Tremblay")], answer);
			assert.equal(left(then), 15_000);
			assert.equal(rules(then, "P1").length, 0);
		}
	});

	test("once the pay is there, nothing is asked", () => {
		const s = barista("2026-12-13", [PAID, some("J. Tremblay")]);
		assert.equal(rules(s, "P1").length, 0);
		// 500 + 1 400 + 300, less the home, 80 to set aside and 140 for the pots: no bill was ever told or seen
		assert.equal(left(s), 133_000);
	});

	test("less than told came: only what came can be spent, and it is said", () => {
		const s = barista("2026-12-02", [pay("2026-11-30", 90_000)]);
		assert.equal(left(s), 50_000 + 90_000 - 87_000);
		assert.match(rules(s, "P2")[0]?.title ?? "", /came, you told/);
	});
});

describe("told once a month, paid every two weeks", () => {
	const pays = ["2026-11-12", "2026-11-26", "2026-12-10", "2026-12-24"];

	test("the app sees the habit and asks how it comes", () => {
		const seen = (today: string) =>
			barista(
				today,
				pays.filter((d) => d <= today).map((d) => pay(d)),
			);
		const [note] = rules(seen("2026-12-27"), "P3");
		assert.match(note?.title ?? "", /every two weeks/);
		assert.equal(rules(seen("2026-12-12"), "P3").length, 0);
	});
});

describe("a pay that does not come once a month", () => {
	const twoWeeks: Pay = {
		rhythm: { every: "two_weeks", from: "2026-11-26" },
	};

	test("the month starts on the 1st and the next pay day is the true one", () => {
		const t = engine.today(barista("2026-12-27", [], twoWeeks));
		assert.equal(t.monthStart, "2026-12-01");
		// the money there has to last to it, not to the end of the month
		assert.equal(t.nextPayday, "2027-01-07");
		assert.equal(t.daysLeft, 11);
		assert.deepEqual(t.pay, {
			opensMonth: false,
			next: "2027-01-07",
			toPay: true,
		});
	});

	test("a pay to come pays the charges after it, never a purchase of today", () => {
		const home = line("2026-12-01", -65_000, "HOUSING", "Landlord");
		// 520 there once the home left; 700 more on the 24th, and the home again on the 1st
		const first = [home, pay("2026-12-10")];
		assert.equal(left(barista("2026-12-12", first, twoWeeks)), 52_000);
		// 1 190 there; the home leaves before the pay of the 7th
		const both = [...first, pay("2026-12-24")];
		assert.equal(left(barista("2026-12-27", both, twoWeeks)), 54_000);
		// a home larger than one pay: what the pay before it does not cover is kept already
		const dear = (today: string) =>
			left(
				barista(
					today,
					[
						line("2026-11-14", -1_000, "GROCERIES"),
						line("2026-11-15", -100_000, "HOUSING", "Landlord"),
						line("2026-11-15", 150_000, "INCOME", "Gift"),
						line("2026-12-10", 70_000, "INCOME", "Payroll"),
					],
					twoWeeks,
				),
			);
		// 1 690 there, the home of 1 000 on the 15th
		assert.equal(dear("2026-12-12"), 69_000);
	});

	test("the day is not known: the pay is expected some day of the month, and none is said", () => {
		const some: Pay = { rhythm: { every: "month" } };
		const s = barista("2026-12-12", [], some);
		assert.equal(engine.today(s).pay.next, null);
		// a month without a word: some of the usual spending comes off the 500, and it says so
		assert.equal(left(s), 0);
		assert.equal(engine.today(s).safeToSpend.estimate, true);
		const word = line("2026-12-11", -1_000, "GROCERIES");
		// 490 there, and the home they told may leave before a pay whose day nobody knows
		assert.equal(left(barista("2026-12-12", [word], some)), 0);
		// it came, and the home left on the 5th: 490 + 1 400 - 650. No month says when the plan's
		// savings come out of it: nothing is taken off for them
		const paid = [
			word,
			line("2026-12-05", -65_000, "HOUSING", "Landlord"),
			pay("2026-12-12", 140_000),
		];
		assert.equal(left(barista("2026-12-12", paid, some)), 59_000);
	});

	test("twice a month, on the 15th and the last day", () => {
		const s = barista("2026-12-16", [], {
			rhythm: { every: "twice", days: [15, 31] },
		});
		assert.equal(engine.today(s).pay.next, "2026-12-31");
	});

	test("with a bank, the pay to come pays the bills to come, never a purchase of today", () => {
		const bank = barista("2026-12-12", [], twoWeeks, {
			provider: "enablebanking",
			accounts: [
				{
					id: "main",
					provider: "enablebanking",
					name: "Main",
					iban: null,
					currency: "EUR",
					type: "current",
					role: "main",
					balanceCents: 50_000,
					availableCents: 50_000,
					balanceAsOf: "2026-12-12",
				} as unknown as Snapshot["accounts"][number],
			],
			transactions: [
				{ ...pay("2026-12-10"), accountId: "main" },
				{ ...line("2026-12-01", -65_000, "HOUSING"), accountId: "main" },
			],
		});
		const t = engine.today(bank);
		// never more than the 500 on the account, though 670 more comes on the 24th
		assert.ok(t.safeToSpend.periodCents <= 50_000);
		assert.equal(
			t.safeToSpend.breakdown.reduce((x, b) => x + b.amountCents, 0),
			t.safeToSpend.periodCents,
		);
	});
});

describe("the week is the one of their country", () => {
	test("from Monday, from Sunday, from Saturday", () => {
		const word = line("2026-12-09", -1_000, "GROCERIES");
		for (const [weekStartsOn, end, days] of [
			[1, "2026-12-13", 5],
			[7, "2026-12-12", 4],
			[6, "2026-12-11", 3],
		] as const) {
			const s = engine.today(
				barista("2026-12-09", [word], {}, { weekStartsOn }),
			).safeToSpend;
			assert.equal(s.weekEnd, end);
			assert.equal(s.weekCents, days * s.perDayCents);
		}
	});
});

const back = (day: string) => {
	let d = day;
	while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))
		d = addDays(d, -1);
	return d;
};
const monthly = (rule: number) =>
	Array.from({ length: 34 }, (_, i) => {
		const last = new Date(Date.UTC(2026, 10 + i, 0)).getUTCDate();
		const at = Date.UTC(2026, 9 + i, Math.min(rule, last));
		return back(new Date(at).toISOString().slice(0, 10));
	});
/** the same day of the month, before it moves off a weekend: the pay is there by then */
const TOLD = new Map(
	[1, 4, 9, 15, 20, 25, 28, 31].flatMap((rule) =>
		monthly(rule).map((d, i): [string, string] => {
			const last = new Date(Date.UTC(2026, 10 + i, 0)).getUTCDate();
			const at = Date.UTC(2026, 9 + i, Math.min(rule, last));
			return [`${rule} ${d}`, new Date(at).toISOString().slice(0, 10)];
		}),
	),
);
const every = (step: number) =>
	Array.from({ length: Math.ceil(900 / step) }, (_, i) =>
		addDays("2026-10-08", i * step),
	);
const firsts = Array.from({ length: 34 }, (_, i) =>
	new Date(Date.UTC(2026, 9 + i, 1)).toISOString().slice(0, 10),
);
const twice = [...monthly(15), ...monthly(31)].sort();
const from = "2026-10-08";
/** what they answer, the days the month starts, the days they are paid */
const KINDS: [string, Record<string, unknown>, string[], string[] | null][] = [
	...[1, 4, 9, 15, 20, 25, 28, 31].map((d): (typeof KINDS)[number] => {
		const days = monthly(d);
		return [`day ${d}`, { monthlyPay: 1_400, payDay: d }, days, days];
	}),
	["no day", { monthlyPay: 1_400, payEvery: "month" }, firsts, null],
	["week", { payEvery: "week", eachPay: 350, lastPay: from }, firsts, every(7)],
	[
		"two weeks",
		{ payEvery: "two_weeks", eachPay: 700, lastPay: from },
		firsts,
		every(14),
	],
	[
		"twice",
		{ payEvery: "twice", eachPay: 700, payDay: 15, secondPayDay: 31 },
		firsts,
		twice,
	],
	// a home larger than one pay: what comes before it does not cover it
	[
		"week, dear",
		{ payEvery: "week", eachPay: 350, lastPay: from, housing: 900 },
		firsts,
		every(7),
	],
	[
		"two weeks, dear",
		{ payEvery: "two_weeks", eachPay: 700, lastPay: from, housing: 900 },
		firsts,
		every(14),
	],
	[
		"twice, dear",
		{
			payEvery: "twice",
			eachPay: 700,
			payDay: 15,
			secondPayDay: 31,
			housing: 900,
		},
		firsts,
		twice,
	],
	["changes", { payEvery: "changes", liveOn: 1_100 }, firsts, null],
	["none", { payEvery: "none", liveOn: 1_100 }, firsts, null],
];
const setUp = (answers: Record<string, unknown>, day: string) =>
	startOf({ housing: 650, ...answers }, "CAD", day);
const look = (today: string, app: ReturnType<typeof setUp>, lines: TxRow[]) =>
	ctxOf({
		...told(today, { lines }),
		country: "CA",
		style: { locale: "en-CA", currency: "CAD" },
		...app,
	});

describe("every day of two years, for every way to be paid", () => {
	test("the first screen: the balance, less what must leave, on the true days", () => {
		KINDS.forEach(([name, answers, starts, pays], k) => {
			for (
				let today = addDays("2027-01-01", k % 3);
				today <= "2028-12-31";
				today = addDays(today, 3)
			) {
				const day = Number(today.slice(8));
				const balance = 37 * day - 100;
				const stillToLeave = 23 * (31 - day);
				const app = setUp({ ...answers, balance, stillToLeave }, today);
				const c = look(today, app, []);
				const at = `${name}, ${today}`;
				const start = starts.filter((d) => d <= today).at(-1) as string;
				const next = starts.find((d) => d > today) as string;
				assert.equal(c.current.start, start, at);
				assert.equal(addDays(c.current.end, 1), next, at);
				// a plan made that day is the one of the month that runs, never of a later one
				assert.ok(
					monthOfStart(today, app.settings.payday) <= c.current.key,
					`${at}: the month of the plan`,
				);
				const home = ((answers.housing as number) ?? 650) * 100;
				const each = ((answers.eachPay as number) ?? 1_400) * 100;
				const fact = (balance - stillToLeave) * 100;
				// a home told without its day may leave with the pay that comes next: what that pay does not
				// cover is kept already. And who starts with the pay just in starts the plan with it
				let uncovered = 0;
				const walked = addDays(
					(pays ?? []).find((d) => d > today) ?? today,
					45,
				);
				const soon = (pays ?? []).filter((d) => d > today && d <= walked);
				const sure = soon.map((d) => by(name, d));
				let run = 0;
				// no day known: what they said must leave speaks for the month the money has to last, the home in it
				let leaves = soon[0] ?? "9999";
				for (let d = today; d <= walked; d = addDays(d, 1)) {
					if (sure.includes(d)) run += each;
					// it leaves with the pay, when the pay is there
					if (d === (soon.includes(leaves) ? by(name, leaves) : leaves)) {
						run -= home;
						leaves =
							pays === starts ? after(leaves, starts) : monthLater(leaves);
					}
					uncovered = Math.max(uncovered, -run);
				}
				const plan0 = app.plans[0] as PlanVersion;
				const asked =
					pays === starts && daysBetween(start, today) <= 3
						? plan0.savingsTargetCents + potsOf(plan0)
						: 0;
				const there = fact < 0 ? fact : Math.max(0, fact - uncovered - asked);
				const flex = everyday(app.plans[0] as PlanVersion);
				const month = Math.round(
					(flex * daysBetween(today, next)) / daysBetween(start, next),
				);
				// no pay to come: the lower of a day of the plan and of what is there, over the month it has to last
				const plan = daysBetween(today, next);
				const far = daysBetween(today, monthLater(today)) + 1;
				const lives = /changes|none/.test(name);
				assert.equal(
					safeToSpend(c).safe.periodCents,
					lives && month / plan < Math.max(0, there) / far ? month : there,
					at,
				);
				assert.equal(
					c.cal.nextPay,
					pays && pays.find((d) => (pays === starts ? d > today : d >= today)),
					at,
				);
			}
		});
	});

	// They write everything: each pay on its day, the home on the 12th, the other charges on the 13th (or on
	// the 2nd and the 3rd: a month ends, and they leave before the next pay), savings on the day after the month
	// starts, and five a day of groceries.
	test("lived for two years from several days: the balance, less what must leave", () => {
		for (const [name, answers, starts, pays] of KINDS)
			for (const [since, home] of [
				["2026-12-01", 2],
				["2027-01-05", 12],
				["2027-02-11", 12],
			] as const)
				live(name, answers, starts, pays, since, home);
	});
});

const everyday = (p: PlanVersion) =>
	p.lines
		.filter((l) => ["groceries", "going_out", "personal"].includes(l.envelope))
		.reduce((t, l) => t + l.amountCents, 0);
const after = (d: string, starts: string[]) =>
	starts.find((x) => x > d) as string;
const potsOf = (p: PlanVersion) =>
	p.lines
		.filter((l) =>
			["family_travel", "unexpected", "giving"].includes(l.envelope),
		)
		.reduce((t, l) => t + l.amountCents, 0);

/** the last day a pay told for a day of the month can come: that day, when it moves off a weekend */
const by = (name: string, d: string) =>
	(
		/^day (\d+)/.exec(name)?.slice(1) ??
		(name.startsWith("twice") ? ["15", "31"] : [])
	)
		.map((rule) => TOLD.get(`${rule} ${d}`))
		.find((x) => x) ?? d;
const on = (d: string, day: number) => Number(d.slice(8)) === day;
const monthLater = (d: string) => {
	const at = new Date(`${d}T00:00:00Z`);
	const last = new Date(
		Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 2, 0),
	).getUTCDate();
	at.setUTCDate(Math.min(at.getUTCDate(), last));
	at.setUTCMonth(at.getUTCMonth() + 1);
	return at.toISOString().slice(0, 10);
};

/** The account walked by hand: what is there, day after day, with the pays they told and the charges they told
 * or wrote once. The lowest day is what is free. What the plan sets aside is out of it once the month ends, where a pay opens it. */
function live(
	name: string,
	answers: Record<string, unknown>,
	starts: string[],
	pays: string[] | null,
	since: string,
	homeDay: number,
) {
	const irregular = /changes|none/.test(name);
	// less where the home takes most of it: a plan that is followed draws on no pot
	const food = name.includes("dear") ? 200 : 500;
	const payDays = pays ?? (irregular ? [] : monthly(20));
	const next = (d: string) => after(d, starts);
	const start = (d: string) => starts.filter((x) => x <= d).at(-1) as string;
	const home = ((answers.housing as number) ?? 650) * 100;
	const plan = setUp(answers, since).plans[0] as PlanVersion;
	const of = (...ids: string[]) =>
		plan.lines
			.filter((l) => ids.includes(l.envelope))
			.reduce((t, l) => t + l.amountCents, 0);
	const [bills, transport] = [of("bills"), of("transport")];
	const rest = bills + transport;
	const charges = (a: string, b: string) => {
		// what leaves from day a to the day before b
		let n = 0;
		for (let d = a; d < b; d = addDays(d, 1))
			n += on(d, homeDay) ? home : on(d, homeDay + 1) ? rest : 0;
		return n;
	};
	const pots = potsOf(plan);
	const each = Math.round(
		plan.expectedNetCents /
			(name.startsWith("week") ? 4 : /two|twice/.test(name) ? 2 : 1),
	);
	// what they said must still leave speaks until the next pay, or for a month when no day of one is known
	const aMonth = addDays(monthLater(since), 1);
	const firstPay = payDays.find((d) => d > since) ?? aMonth;
	const spoken = name === "no day" && firstPay > aMonth ? aMonth : firstPay;
	let bal = 300_000;
	const app = setUp(
		{ ...answers, balance: 3_000, stillToLeave: charges(since, spoken) / 100 },
		since,
	);
	const lines: TxRow[] = [];
	const write = (d: string, cents: number, c: TxRow["category"], m: string) => {
		lines.push(line(d, cents, c, m));
		bal += cents;
	};
	// who starts with the pay just in starts the plan with it
	const early =
		starts === payDays && daysBetween(start(since), since) <= 3
			? start(since)
			: "";
	let kept = early ? pots - of("giving") : 0;
	let savedIn = "";
	let homeSeen = false;
	let restSeen = false;
	for (let d = addDays(since, 1); d <= "2028-12-20"; d = addDays(d, 1)) {
		if (payDays.includes(d)) write(d, each, "INCOME", "Roastery payroll");
		// two pays say the day: from then on they are paid on it, as the others of KINDS are
		if (
			name === "no day" &&
			payDays.filter((x) => x > since && x <= d).length > 1
		)
			return;
		if (on(d, homeDay)) {
			write(d, -home, "HOUSING", "Landlord");
			homeSeen = true;
		}
		if (on(d, homeDay + 1)) {
			write(d, -bills, "SUBSCRIPTIONS", "Power");
			write(d, -transport, "TRANSPORT", "Bus");
			restSeen = true;
		}
		write(d, -food, "GROCERIES", "Market");
		const m = start(d);
		const asked = m > since || m === early;
		// giving is not carried over, the two other pots are
		if (d === m && asked) kept += pots - of("giving");
		if (asked && d === addDays(m, 1) && plan.savingsTargetCents) {
			write(d, -plan.savingsTargetCents, "SAVINGS", "My savings");
			savedIn = m;
		}
		if (daysBetween(since, d) % 17) continue;

		const got = safeToSpend(look(d, app, lines)).safe.periodCents;
		const last = payDays.filter((x) => x <= d && x > since).at(-1);
		const end = addDays(next(d), -1);
		const far = irregular
			? monthLater(d)
			: name === "no day"
				? last
					? addDays(monthLater(last), -1)
					: monthLater(d)
				: addDays(d, 45);
		// a home whose day no line said may leave any day once what they said is over
		let run = bal - (d < spoken ? charges(addDays(d, 1), spoken) : 0);
		if (!homeSeen && d >= spoken) run -= home;
		const toSave = asked && savedIn !== m ? plan.savingsTargetCents : 0;
		const aside =
			asked && starts === payDays ? toSave + kept + of("giving") : 0;
		let low = run;
		const sure = new Set(payDays.filter((p) => p > d).map((p) => by(name, p)));
		let hand = d >= end ? run - aside : run;
		for (let x = addDays(d, 1); x <= far; x = addDays(x, 1)) {
			if (name !== "no day" && sure.has(x)) run += each;
			const counted = x >= spoken;
			if (counted && homeSeen && on(x, homeDay)) run -= home;
			if (counted && !homeSeen && x === spoken) run -= home;
			if (counted && restSeen && on(x, homeDay + 1)) run -= rest;
			low = Math.min(low, run);
			if (x >= end) hand = Math.min(hand, run - aside);
		}
		hand = Math.min(hand, low);
		if (irregular) {
			const from = m > since ? m : since;
			const days = daysBetween(from, next(d));
			const aDay = everyday(plan) / daysBetween(m, next(d));
			const still = daysBetween(d, next(d));
			const flex = Math.min(
				aDay * still,
				aDay * days - food * (daysBetween(from, d) + (from === since ? 0 : 1)),
			);
			const month = Math.max(0, Math.round(flex));
			// the lower of a day of the plan and of what is there over the month it has to last
			if (month / still < Math.max(0, hand) / (daysBetween(d, far) + 1))
				hand = month;
		}
		assert.equal(got, hand, `${name} from ${since}, ${d}`);
	}
}
