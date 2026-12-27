// What leaves the account every month without a bank to say so: the home and the loan they told, and what
// their lines have shown. Each charge has its days, and each of its lines pays one of them: the nearest, or
// the oldest one still open. A day no line paid stays open, whatever is written after it: April's rent pays
// April's, not the one of March nobody wrote.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { CategoryCode } from "#/bank/categorize";
import { merchantKey } from "#/bank/merchant";

import type { Cents, Day, EnvelopeId, ToldBalance } from "../contract";
import { ENVELOPE_BY_ID } from "../envelopes";
import { planLine } from "./budget";
import type { Ctx } from "./context";
import { addMonths, addMonthsToDay, daysInMonth, ymOf } from "./dates";
import type { Entry } from "./ledger";
import { monthlyAfter } from "./recurring";
import { horizon } from "./written";

/** A charge that comes back. Never one guessed from the pay. */
export interface Charge {
	kind: "home" | "loan" | "seen";
	/** what an answer about it calls it: "home", "loan", or the first line of it */
	key: string;
	name: string;
	/** what a line of it is sorted as */
	category: CategoryCode;
	cents: Cents;
	/** the days it left, the oldest first; none: never seen */
	paid: readonly Day[];
	/** they told it: it leaves every month, a line or not. The others stop when their lines do */
	told?: boolean;
	/** the day of the month they said it leaves */
	on?: number | null;
	/** told, or seen often enough to be sure of the next one: it can make a month short */
	sure: boolean;
	/** the days between two of them */
	every: number;
	/** how many are left to pay, for a loan that ends */
	times?: number;
	after: (day: Day) => Day;
}

/** One day of a charge. */
export interface Due {
	of: Charge;
	day: Day;
	/** the day of the line that paid it, or "no": they said it did not leave. Null: open */
	left: Day | null;
	/** nobody said on which day it leaves: this one is supposed */
	supposed: boolean;
}

const MONTH = 30;
/** Longer than this without it, it stopped, or nobody writes it any more. */
const SEEN_DAYS = 45;
/** Apart by this at the least, two payments are the same charge of two months. */
const MONTH_APART = 25;
/** What they told of their home is a round figure: a line this close is all of it. */
const ROUND = 0.1;

const near = (a: Cents, b: Cents, share: number) =>
	Math.abs(a - b) <= share * Math.max(a, b);

const idOf = (of: readonly Entry[]) => of[0]?.tx?.id ?? "";

/** The charges their lines have shown, in the envelopes of fixed charges. A shop paid once a month is a charge
 * a month after the first time; paid more often, each amount of it is one, but for the tickets of transport,
 * which are only what comes back on its day. */
function seenCharges(c: Ctx, homeCents: Cents): Charge[] {
	const shops = new Map<string, Entry[]>();
	for (const e of c.ledger.entries) {
		if (!e.tx || e.spend <= 0 || e.day > c.s.today || !e.envelope) continue;
		if (ENVELOPE_BY_ID[e.envelope].kind !== "fixed") continue;
		const key = `${e.envelope}:${merchantKey(e.tx.merchant)}`;
		shops.set(key, [...(shops.get(key) ?? []), e]);
	}
	// a day they told is its day: a rent that once left on the day of the pay does not wait for the next one
	const homeDay = c.s.settings.home?.day ?? null;
	const items = c.recurring.filter(
		(r) => r.envelope && ENVELOPE_BY_ID[r.envelope].kind === "fixed",
	);
	const out: Charge[] = [];
	for (const all of shops.values()) {
		const lines = [...all].sort((a, b) => a.day.localeCompare(b.day));
		const env = lines[0]?.envelope as EnvelopeId;
		const kind = env === "housing" ? "home" : "seen";
		const dayOf = (told: boolean, paid: Day[], after?: Charge["after"]) =>
			told && homeDay
				? { on: homeDay, after: monthlyAfter(paid, c.cal, false) }
				: { after: after ?? monthlyAfter(paid, c.cal, c.byPay) };
		const add = (of: readonly Entry[], sure: boolean) => {
			const e = of.at(-1) as Entry;
			const paid = of.map((x) => x.day);
			// a home they told does not stop because nobody wrote it
			const told = Boolean(
				env === "housing" && homeCents && e.spend * 2 >= homeCents,
			);
			out.push({
				kind,
				key: idOf(of),
				name: e.tx?.merchant ?? "",
				category: e.tx?.category ?? "OTHER",
				cents: e.spend,
				paid,
				told,
				sure: sure || told,
				every: MONTH,
				...dayOf(told, paid),
			});
		};
		const monthly = (of: readonly Entry[]) =>
			of.every(
				(e, i) =>
					i === 0 ||
					daysBetween((of[i - 1] as Entry).day, e.day) >= MONTH_APART,
			);
		const mine = items.filter((r) =>
			lines.some((e) => r.lines.has(e.tx?.id ?? "")),
		);
		if (monthly(lines) && !mine.some((r) => r.cadence === "yearly")) {
			add(lines, lines.length > 2);
			continue;
		}
		for (const r of mine) {
			const of = lines.filter((e) => r.lines.has(e.tx?.id ?? ""));
			const paid = of.map((e) => e.day);
			const told =
				r.cadence === "monthly" &&
				env === "housing" &&
				homeCents > 0 &&
				r.amountCents * 2 >= homeCents;
			out.push({
				kind,
				key: idOf(of),
				name: r.merchant,
				category: lines.at(-1)?.tx?.category ?? "OTHER",
				cents: r.amountCents,
				paid,
				told,
				sure: true,
				every: r.cycleDays,
				...dayOf(told, paid, r.after),
			});
		}
		let rest = lines.filter(
			(e) => !mine.some((r) => r.lines.has(e.tx?.id ?? "")),
		);
		while (rest.length) {
			const first = rest[0] as Entry;
			const same = rest.filter((e) => near(e.spend, first.spend, ROUND));
			rest = rest.filter((e) => !same.includes(e));
			if (monthly(same)) add(same, false);
			else if (env !== "transport") for (const e of same) add([e], false);
		}
	}
	return out;
}

/** What comes back every month: the home and the loan they told, and what their lines have shown. */
export function knownCharges(c: Ctx): Charge[] {
	return c.cached("known-charges", () => {
		const plan = c.plan(c.current.key);
		const { home, loan } = c.s.settings;
		const told = home?.guessed ? 0 : planLine(c, c.current, "housing");
		const seen = seenCharges(c, told);
		// one home: a new rent takes the place of the old one, and a line of the old one paid the home
		const lastOf = (x: Charge) => x.paid.at(-1) ?? "";
		const rents = seen
			.filter((x) => x.told)
			.sort((a, b) => lastOf(a).localeCompare(lastOf(b)));
		const last = rents.at(-1);
		const rent = last && {
			...last,
			key: "home",
			paid: rents.flatMap((x) => x.paid).sort(),
		};
		const out: Charge[] = seen.filter((x) => !x.told);
		if (rent) out.push(rent);
		// what they told of it that no line has shown yet, the first month: an insurance, the energy
		const left =
			told -
			out
				.filter((x) => x.kind === "home" && isAlive(x, c.s.today))
				.reduce((t, x) => t + x.cents, 0);
		const monthly = (d: Day) => monthlyAfter([d], c.cal, c.byPay)(d);
		if (left > told * ROUND && (rent?.paid.length ?? 0) < 2)
			out.push({
				kind: "home",
				key: "home",
				name: "Your home",
				category: "HOUSING",
				cents: left,
				paid: [],
				told: true,
				on: rent ? null : home?.day,
				sure: true,
				every: MONTH,
				after: monthly,
			});
		const back = c.ledger.entries
			.filter((e) => e.debtRepaid > 0 && e.day <= c.s.today)
			.map((e) => e.day)
			.sort();
		const owed = c.balances.debtLeft(c.s.today);
		const cents = c.shown.loan
			? Math.min(owed, plan.debtTargetCents || (loan.monthlyCents ?? 0))
			: (loan.monthlyCents ?? 0);
		if (cents > 0)
			out.push({
				kind: "loan",
				key: "loan",
				name: c.loan,
				category: "DEBT",
				cents,
				paid: back,
				told: true,
				sure: true,
				every: MONTH,
				...(c.shown.loan && { times: Math.ceil(owed / cents) }),
				after: back.length ? monthlyAfter(back, c.cal, c.byPay) : monthly,
			});
		return out;
	});
}

/** Its lines still come: the next one can be waited for. Sure of it, two in a row can be missing. */
const isAlive = (x: Charge, day: Day): boolean =>
	Boolean(x.told) ||
	x.paid.some((p) => {
		const since = daysBetween(p, day);
		const most = SEEN_DAYS / MONTH + (x.sure ? 1 : 0);
		return since >= -x.every / 2 && since <= x.every * most;
	});

/** The first such day of the month from `from` on. */
function dayIn(from: Day, day: number): Day {
	const of = (ym: string) =>
		`${ym}-${String(Math.min(day, daysInMonth(ym))).padStart(2, "0")}` as Day;
	const first = of(ymOf(from));
	return first >= from ? first : of(addMonths(ymOf(from), 1));
}

/** The days a charge leaves on, to `to`, from the first time it was seen; one they told, since the balance. */
function daysOf(x: Charge, b: ToldBalance, to: Day): Day[] {
	const out: Day[] = [];
	const first = x.paid[0];
	if (first && x.told) {
		let n = 0;
		while (addMonthsToDay(first, -n) > b.day) n++;
		for (
			let d = x.after(addMonthsToDay(first, -n));
			daysBetween(d, first) > x.every / 2;
			d = x.after(d)
		)
			if (d > b.day) out.push(d);
	}
	for (let d = first ?? dayIn(b.day, x.on ?? 1); d <= to; d = x.after(d))
		if (isAlive(x, d)) out.push(d);
	return out;
}

/** The days of a charge to `to`, each with what paid it. Nobody said on which day it leaves, and no line did:
 * it is supposed every month from `from`, the last one still to come. */
function duesOf(c: Ctx, x: Charge, b: ToldBalance, from: Day, to: Day): Due[] {
	const { today } = c.s;
	if (!x.paid.length && !x.on) {
		const out: Due[] = [];
		const last = c.cal.nextPay ? null : horizon(c);
		// a month from today holds one of it, whichever day it leaves
		const one = last === addMonthsToDay(today, 1);
		for (let day = from; day <= to;) {
			const next = addMonthsToDay(day, 1);
			// the last one can still come, the ones before it have left
			if (day < today && next > today) day = today;
			// nor on which day the pay comes: one more is for the money there only when it more likely than not leaves
			// while it lasts
			if (day > today && last && (one || addDays(day, 14) > last)) break;
			out.push({ of: x, day, left: null, supposed: true });
			// the one after comes with the pay, or in a month
			day = c.byPay && day === today ? addDays(c.cal.of(day).end, 1) : next;
		}
		return out;
	}
	const after = x.paid.length
		? x.after
		: monthlyAfter([dayIn(b.day, x.on ?? 1)], c.cal, false);
	const half = x.every / 2;
	const dues = daysOf(
		{ ...x, after },
		b,
		// one can be paid some days early
		addDays(to, Math.floor(half)),
	).map((day): Due => ({ of: x, day, left: null, supposed: false }));
	const off = (d: Due, day: Day) => Math.abs(daysBetween(d.day, day));
	const answers = (b.notLeft ?? []).filter((n) => n.what === x.key);
	const lines: { on: Day; left: Day }[] = [
		...x.paid.map((day) => ({ on: day, left: day })),
		...answers.map((n) => ({ on: n.day, left: "no" })),
	];
	for (const { on, left } of lines.sort((p, q) => p.on.localeCompare(q.on))) {
		const [nearest] = dues
			.filter((d) => off(d, on) <= half)
			.sort((p, q) => off(p, on) - off(q, on));
		const due =
			nearest && !nearest.left
				? nearest
				: dues.find((d) => !d.left && d.day >= b.day && d.day < on);
		if (due) due.left = left;
	}
	return dues;
}

/** The days of every charge since the balance `b`, to `to`. Those nobody knows the day of from `from`. */
export const duesSince = (c: Ctx, b: ToldBalance, from: Day, to: Day): Due[] =>
	knownCharges(c).flatMap((x) => {
		let open = 0;
		return duesOf(c, x, b, from, to).filter(
			(d) =>
				d.day >= b.day &&
				d.day <= to &&
				(d.left || x.times === undefined || ++open <= x.times),
		);
	});
