// Thirty invented lives without a bank, four months each: lines are forgotten, pays come late, a balance is said
// again from time to time. Beside the app, a hand that knows only what the person told and wrote: the balance, the
// lines after it, the rent and the loan on their days, the pays on theirs. The app may keep more than the hand,
// for the plan. It never gives more, and never calls short somebody the hand does not.

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { ToldBalance, TxRow } from "../contract";
import { engine } from "./index";
import { line, told } from "./test-kit";

const DAYS = 120;
const LIVES = 30;
/** What a hand rounds: a share of a month's pay. */
const CLOSE = 0.05;

/** The same lives at each run (mulberry32). */
const random = (seed: number) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};

const lengthOf = (day: string) =>
	new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate();
const isOn = (day: string, dom: number) =>
	+day.slice(8) === Math.min(dom, lengthOf(day));
const endOf = (day: string) => `${day.slice(0, 8)}${lengthOf(day)}`;
/** Told for a day of the weekend, it lands on the Friday. */
const friday = (day: string) => {
	const d = new Date(`${day}T00:00:00Z`).getUTCDay();
	return d === 6 ? addDays(day, -1) : d === 0 ? addDays(day, -2) : day;
};

const KINDS = ["month", "unknown", "two_weeks", "week", "twice", "none"];

interface Event {
	kind: "pay" | "home" | "loan" | "food";
	/** the day they were told, and the one it moved the account */
	due: string;
	day: string;
	cents: number;
	written: boolean;
}

function life(seed: number) {
	const r = random(seed * 7_919);
	const chance = (p: number) => r() < p;
	const between = (a: number, b: number) => Math.round(a + r() * (b - a));
	const kind = KINDS[seed % KINDS.length] as string;
	const start = addDays("2026-02-02", between(0, 200));
	const days = Array.from({ length: DAYS + 60 }, (_, i) =>
		addDays(start, i + 1),
	);
	const month = between(14, 50) * 100;
	const home = Math.round(month * (0.2 + r() * 0.3));
	const homeDay = between(1, 31);
	const loan = chance(0.5) ? Math.round(month * 0.08) : 0;
	const loanDay = between(1, 28);
	const forgets = [0, 0.1, 0.4][between(0, 2)] as number;
	const again = [0, 14, 30][between(0, 2)] as number;

	const [first, second] = [between(1, 14), between(16, 31)];
	const payDays = days.filter((d) =>
		kind === "month" || kind === "unknown"
			? isOn(d, second)
			: kind === "twice"
				? isOn(d, first) || isOn(d, second)
				: kind !== "none" &&
					daysBetween(start, d) % (kind === "week" ? 7 : 14) === 3,
	);
	const each =
		kind === "week"
			? Math.round(month / 4)
			: kind === "twice" || kind === "two_weeks"
				? Math.round(month / 2)
				: month;
	const step = kind === "week" ? 7 : 14;
	const answers: Record<string, unknown> = {
		payEvery: kind === "unknown" ? "month" : kind,
		housing: home,
		homeDay,
		loanMonthly: loan,
		balance: Math.round(month * (0.1 + r() * (kind === "none" ? 5 : 1))),
		...(kind === "none"
			? { liveOn: month }
			: kind === "month" || kind === "unknown"
				? { monthlyPay: month, payDay: kind === "month" ? second : null }
				: { eachPay: each }),
		...(kind === "twice" && { payDay: first, secondPayDay: second }),
		...((kind === "week" || kind === "two_weeks") && {
			lastPay: addDays(start, 3 - step),
		}),
	};

	const events: Event[] = [];
	const add = (e: Omit<Event, "written">) =>
		events.push({ ...e, written: e.day > start && !chance(forgets) });
	for (const due of payDays) {
		const on = kind === "month" || kind === "twice" ? friday(due) : due;
		const late = chance(0.1) ? between(1, 10) : 0;
		add({ kind: "pay", due, day: addDays(on, late), cents: each * 100 });
	}
	for (const day of days) {
		if (isOn(day, homeDay))
			add({ kind: "home", due: day, day, cents: -home * 100 });
		if (loan && isOn(day, loanDay))
			add({ kind: "loan", due: day, day, cents: -loan * 100 });
		add({
			kind: "food",
			due: day,
			day,
			cents: -Math.round(((month * 0.4) / 30) * r() * 200),
		});
	}
	const rows: Record<Event["kind"], (e: Event) => TxRow> = {
		pay: (e) => line(e.day, e.cents, "INCOME", "Acme payroll"),
		home: (e) => line(e.day, e.cents, "HOUSING", "Mr Smith"),
		loan: (e) => ({
			...line(e.day, e.cents, "DEBT", "Crédit auto"),
			isDebtRepayment: true,
		}),
		food: (e) => line(e.day, e.cents, "GROCERIES"),
	};
	const lines = events
		.filter((e) => e.written)
		.map((e) => ({ ...rows[e.kind](e), writtenAt: `${e.day}T09:00:00.000Z` }));

	/** What is there for real, at the end of a day. */
	const purse = (day: string) =>
		(answers.balance as number) * 100 +
		events
			.filter((e) => e.day > start && e.day <= day)
			.reduce((t, e) => t + e.cents, 0);
	const balances: ToldBalance[] = [];
	for (let n = again; again && n < DAYS; n += again) {
		const day = addDays(start, n);
		// they answer what is asked: is the pay of these days in it
		const pay = events.find(
			(e) =>
				e.kind === "pay" &&
				friday(e.due) <= day &&
				daysBetween(friday(e.due), day) <= 3,
		);
		balances.push({
			cents: purse(day),
			day,
			at: `${day}T20:00:00.000Z`,
			toLeaveCents: null,
			...(pay && { payIn: pay.day <= day }),
		});
	}

	/** The hand: free to spend on `today`, by what they told and wrote. */
	const hand = (today: string, calendar: boolean): number => {
		const said = balances.filter((b) => b.day <= today).at(-1);
		const since = said?.day ?? start;
		const after = events.filter((e) => e.day > since);
		let run =
			(said?.cents ?? (answers.balance as number) * 100) +
			after
				.filter((e) => e.written && e.day <= today)
				.reduce((t, e) => t + e.cents, 0);
		// a rent, a loan: it had to leave, whatever was written since
		for (const e of after)
			if ((e.kind === "home" || e.kind === "loan") && !e.written)
				if (e.day <= today) run += e.cents;
		const landed = events
			.filter((e) => e.kind === "pay" && e.written && e.day <= today)
			.at(-1);
		const lasts = [
			endOf(today),
			...(kind === "none" ? [] : [addDays(today, 6)]),
			...(landed && kind !== "none" ? [addDays(landed.day, 29)] : []),
		].sort();
		const to = calendar ? addDays(today, 45) : (lasts.at(-1) as string);
		let low = run;
		const coming = events
			.filter(
				(e) =>
					e.kind !== "food" &&
					e.due <= to &&
					(e.kind === "pay"
						? calendar && e.due >= today && !(e.written && e.day <= today)
						: e.due > today),
			)
			.sort((a, b) => a.due.localeCompare(b.due) || b.cents - a.cents);
		for (const e of coming) {
			run += e.cents;
			low = Math.min(low, run);
		}
		return low;
	};
	return { kind, start, month, answers, lines, balances, hand };
}

test("thirty lives, day after day: never more than the hand, never short alone", () => {
	for (let seed = 1; seed <= LIVES; seed++) {
		const x = life(seed);
		for (let n = 0; n <= DAYS; n += 2) {
			const today = addDays(x.start, n);
			const s = told(today, {
				since: x.start,
				country: "",
				answers: x.answers,
				lines: x.lines.filter((t) => t.bookingDate <= today),
			});
			s.now = `${today}T21:00:00.000Z`;
			s.settings.balances = [
				...(s.settings.balances ?? []),
				...x.balances.filter((b) => b.day <= today),
			];
			// nobody knows the day of the pay until the lines say it: the hand counts both ways
			const hands =
				x.kind === "unknown"
					? [x.hand(today, false), x.hand(today, true)]
					: [x.hand(today, x.kind !== "none")];
			const most = Math.max(0, ...hands);
			const close = x.month * 100 * CLOSE;
			const t = engine.today(s);
			const at = `life ${seed} (${x.kind}) on ${today}: hand ${hands.join(" or ")}`;
			const { periodCents, short } = t.safeToSpend;
			assert.ok(periodCents <= most + close, `${at}, app ${periodCents}`);
			assert.ok(!short || Math.min(...hands) < 0, `${at}, short`);
			if (n % 6 || x.kind === "none") continue;
			const amountCents = Math.round(most + close + 100);
			const { verdict } = engine.canIAfford(s, { amountCents });
			assert.ok(!verdict.startsWith("yes"), `${at}, yes to ${amountCents}`);
		}
	}
});
