// Without a bank, what is left to spend is what is on the account now, less what must still leave it before
// money comes in: the same sentence as with one. The balance is told (balance.ts); here is what must still
// leave, what the days nobody wrote of cost, and how long money that comes when it comes will last.

import { addDays, daysBetween } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";

import { isWritten } from "#/bank/written";

import type {
	Cents,
	DatedCharge,
	Day,
	EnvelopeId,
	MoneySource,
	Snapshot,
	ToldBalance,
	UpcomingCharge,
} from "../contract";
import { ENVELOPE_BY_ID, envelopeOf } from "../envelopes";
import {
	balancesOf,
	lastBalance,
	lastWordOn,
	movedAfter,
	payDayAt,
	unsaidIn,
} from "./balance";
import { FLEXIBLE, planLine } from "./budget";
import { type Charge, type Due, duesSince } from "./charges";
import type { Ctx } from "./context";
import {
	addMonths,
	addMonthsToDay,
	dom,
	isBusinessDay,
	lastDay,
	paydayIn,
	ymOf,
} from "./dates";
import { type BudgetMonth, readMoneyIn } from "./months";
import { PAYS_A_MONTH, payDays } from "./rhythm";
import { pendingExpected } from "./safe-to-spend";
import { listOf } from "./text";

export const sourceOf = (s: Pick<Snapshot, "provider">): MoneySource =>
	s.provider === "none" ? "written" : s.provider === "mock" ? "demo" : "bank";

/** What an answer rests on, when it is not the person's bank. */
export function basisOf(c: Ctx): string | null {
	const source = sourceOf(c.s);
	if (source === "demo")
		return "This is the demo: the figures are invented, they are nobody's money.";
	return source === "written"
		? "This counts only what you told and wrote here: no bank is connected."
		: null;
}

export interface Part {
	label: string;
	amountCents: Cents;
}

/** What is on the account, as lines: the balance they told and what moved since. */
export function balanceLines(c: Ctx): Part[] {
	const b = lastBalance(c.s);
	if (!b) return [];
	const after = movedAfter(c.s, b);
	let paid = 0;
	let came = 0;
	for (const t of c.s.transactions) {
		if (!isWritten(t) || t.bookingDate > c.s.today || !after(t)) continue;
		if (!c.s.accounts.some((a) => a.id === t.accountId)) continue;
		if (t.amountCents > 0) came += t.amountCents;
		else paid += t.amountCents;
	}
	return [
		{
			label: `On your account, as you said on ${c.say.dayAround(b.day, c.s.today)}`,
			amountCents: b.cents,
		},
		{ label: "Money in written since", amountCents: came },
		{
			label: "Money out written since",
			amountCents: c.balances.mainNow() - b.cents - came,
		},
	];
}

/** The last day before the pay that comes after the day of a balance: as they were told it, or as it surely comes.
 * No pay to come, or no day known: as far as the money of that day had to last. */
function dayBeforePay(
	c: Ctx,
	b: ToldBalance,
	comes = (day: Day): Day => day,
): Day {
	const { rhythm, rule } = c.s.settings.payday;
	const next = (
		rhythm
			? (payDays(rhythm, b.day, addDays(b.day, 45), c.s.country) ?? [])
			: c.cal.paydays.length
				? [0, 1, 2].map((n) =>
						paydayIn(addMonths(ymOf(b.day), n), rule, c.s.country),
					)
				: []
	).find((d) => d > b.day);
	return next ? addDays(comes(next), -1) : leavesBy(c, b.day);
}

/** The last day "what must still leave" speaks for, said on `day` when no day of a pay is known: a month holds a
 * charge of that day once. */
function leavesBy(c: Ctx, day: Day): Day {
	const to = withoutPayDay(c, day);
	return to === addMonthsToDay(day, 1) ? addDays(to, -1) : to;
}

/** How long what "must still leave" speaks for: to the day before the next pay. */
function speaksUntil(c: Ctx, b: ToldBalance): Day {
	// the pay of these days is not in it yet: it is the next one, and what leaves after it is not in what they said
	const waited = b.payIn === false ? payDayAt(c.s, b.day) : null;
	if (waited) return laterOf(b.day, addDays(surely(c, waited), -1));
	// the day they had in mind: a pay that came late since does not make it speak for longer
	const until = dayBeforePay(c, b);
	if (c.irregular) return until;
	// a pay that came after the balance ends it, before its day too
	const after = movedAfter(c.s, b);
	return c.s.transactions.reduce(
		(end, t) =>
			t.bookingDate <= end &&
			t.bookingDate <= c.s.today &&
			after(t) &&
			["pay", "guess"].includes(readMoneyIn(t, c.s))
				? addDays(t.bookingDate, -1)
				: end,
		until,
	);
}

interface SaidToLeave {
	/** the day it speaks for ends */
	until: Day;
	/** a charge to this day that fits in what they said is the one they had in mind: it is not taken off twice */
	names: Day;
	/** what they said, and what no line says has left of it by then */
	saidCents: Cents;
	restCents: Cents;
	/** what still leaves: that rest, or these charges when they are more */
	cents: Cents;
	kept: Due[];
}

/** A charge this close to the balance may have left early: their word about it stands. */
const EARLY_DAYS = 3;

/** The charges they told or their lines show, still to leave from some days after `since` to `to`, on a day that is
 * known. "Nothing more leaves" is easily said of the month that ends: it does not free the rent of the next. */
const datedOf = (dues: readonly Due[], since: Day, to: Day): Due[] =>
	dues.filter(
		(d) =>
			!d.left &&
			!d.supposed &&
			d.day > addDays(since, EARLY_DAYS) &&
			d.day <= to,
	);

/** The ones a balance said today would keep, whatever is said to leave. */
export function datedCharges(c: Ctx): Due[] {
	const b = lastBalance(c.s);
	if (!b) return [];
	const { today } = c.s;
	const to = leavesNow(c);
	return datedOf(duesSince(c, b, today, to), today, to);
}

/** One of them, as a screen and a tool name it. */
export const datedAs = (c: Ctx, { of: x, day }: Due): DatedCharge => ({
	what: x.key,
	day,
	label: `${x.kind === "home" ? "Your home" : x.kind === "loan" ? "Your loan" : x.name} of ${c.say.dayAround(day, c.s.today)}`,
	amountCents: x.cents,
	seen: x.kind === "seen",
});

/** What they said must still leave before the next pay, less what left since; never less than the charges of these
 * days whose day is known. Null: they do not know. */
function saidToLeave(c: Ctx): SaidToLeave | null {
	return c.cached("said-to-leave", () => {
		const b = lastBalance(c.s);
		if (!b || b.toLeaveCents === null) return null;
		const until = speaksUntil(c, b);
		const after = movedAfter(c.s, b);
		const gone = c.ledger.entries.reduce((t, e) => {
			if (e.day > until || e.day > c.s.today) return t;
			if (e.tx ? !after(e.tx) : !e.manual || e.day < b.day) return t;
			const fixed = e.envelope && ENVELOPE_BY_ID[e.envelope].kind === "fixed";
			return t + e.debtRepaid + (fixed ? Math.max(0, e.spend) : 0);
		}, 0);
		// written after that, a charge of these days is one less too
		const names = laterOf(
			until,
			dayBeforePay(c, b, (day) => surely(c, day)),
		);
		const dues = duesSince(c, b, addDays(until, 1), names);
		// one that is out of it is taken from what they said when it was in it: when it is as large
		const restCents = dues
			.filter((d) => d.left && (d.left === "no" || d.left > until))
			.reduce(
				(rest, d) => (d.of.cents <= rest ? rest - d.of.cents : rest),
				Math.max(0, b.toLeaveCents - gone),
			);
		const dated = datedOf(dues, b.day, until);
		const known = dated.reduce((t, d) => t + d.of.cents, 0);
		return {
			until,
			names,
			saidCents: b.toLeaveCents,
			restCents,
			cents: Math.max(restCents, known),
			kept: known > restCents ? dated : [],
		};
	});
}

/** The last day before the next pay, for a balance said today: one may hold the pay that comes about now, and it
 * speaks for the month after it. */
function leavesNow(c: Ctx): Day {
	const { today } = c.s;
	const next = c.cal.nextPay;
	if (next) return laterOf(addDays(surely(c, next), -1), today);
	const pay = c.irregular ? null : lastPay(c);
	return pay && today >= aboutNow(pay)
		? addDays(addMonthsToDay(today, 1), -1)
		: leavesBy(c, today);
}

/** What they said, while it speaks for the same days as if they said it today: not once that pay came, nor when the
 * money has longer to last since. */
function saidNow(c: Ctx): SaidToLeave | null {
	const said = saidToLeave(c);
	return said && said.until >= c.s.today && said.names >= leavesNow(c)
		? said
		: null;
}

/** What must still leave, as they said: a new balance keeps it. Null when it says nothing of these days, or less
 * than what is known of them. */
export function stillToLeave(c: Ctx): Cents | null {
	const said = saidNow(c);
	return said && !said.kept.length ? said.cents : null;
}

/** They said nothing of what must still leave: what they told and wrote stands for it. */
export const toLeaveUnknown = (c: Ctx): boolean =>
	lastBalance(c.s)?.toLeaveCents === null;

/** What must still leave as it stands, and where that comes from: as they said, or the sum of what is known. */
export function toLeaveNow(c: Ctx): {
	cents: Cents;
	from: string;
	said: boolean;
	/** charges kept though they said less */
	kept: Due[];
} {
	const b = lastBalance(c.s);
	const said = saidNow(c);
	const when = b && c.say.dayAround(b.day, c.s.today);
	if (said) {
		const left = said.saidCents - said.restCents;
		// a shop is a text of their bank: it is counted here, and named on its line of the arithmetic
		const kept = said.kept.map((d) => {
			const { label, seen, amountCents } = datedAs(c, d);
			const name = seen
				? `A charge your lines show, of ${c.say.dayAround(d.day, c.s.today)},`
				: label;
			return ` ${name} is kept: ${c.say.money(amountCents)}.`;
		});
		return {
			cents: said.cents,
			said: true,
			from: `${c.say.money(said.saidCents)} said on ${when}, ${left > 0 ? `${c.say.money(left)} written since` : "nothing written since"}.${kept.join("")}`,
			kept: said.kept,
		};
	}
	// the charges they told and their lines show, to the day before the next pay or as far as the money has to last
	const end = leavesNow(c);
	const due = movesTo(c, end).filter(
		(x) => x.day <= end && ["said", "home", "loan", "seen"].includes(x.kind),
	);
	const cents = due.reduce((t, x) => t + x.cents, 0);
	// a shop is a text of their bank: it is counted here, and named on its line of the arithmetic
	const seen = new Set(due.flatMap((x) => (x.kind === "seen" ? x.name : [])));
	const names = [
		...(due.some((x) => x.kind === "said") ? ["what you said"] : []),
		...(due.some((x) => x.kind === "home") ? ["your home"] : []),
		...(due.some((x) => x.kind === "loan") ? ["your loan"] : []),
		...(seen.size ? [`${plural(seen.size, "charge")} your lines show`] : []),
	];
	return {
		cents,
		said: false,
		kept: [],
		from: cents
			? `From what you told and wrote: ${listOf(names)}.`
			: "Nothing you told or wrote leaves before then.",
	};
}

/** One day of the account to come. */
interface Move {
	day: Day;
	/** a pay: more. The others: less */
	cents: Cents;
	kind: Charge["kind"] | "pay" | "said" | "gone" | "one-off";
	name: string;
	/** the day of the charge it is */
	due?: Due;
	/** they told it for that day, or for before the next pay: the others are supposed */
	sure: boolean;
	/** kept though they said less: it is named, with its day */
	kept?: true;
	/** a pay that is late: nothing can be spent on it, and nobody is called short of it */
	late?: boolean;
}

/** The days of what leaves, to `to`. A month from today holds the next one of what leaves every month, and one only:
 * a bill some days early or late from one month to the next does not come in twice, nor go for some days. */
function duesTo(c: Ctx, b: ToldBalance, from: Day, to: Day): Due[] {
	const { today } = c.s;
	if (to !== addMonthsToDay(today, 1)) return duesSince(c, b, from, to);
	const next = new Set<Charge>();
	return duesSince(c, b, from, addDays(to, ABOUT_DAYS)).filter((d) => {
		if (d.day <= today || d.supposed || d.of.every < 28 || d.of.every > 31)
			return d.day <= to;
		if (next.has(d.of)) return false;
		next.add(d.of);
		return true;
	});
}

/** What surely moves the account to `to`: the pays they told on their days, what must leave, the one-off costs.
 * A charge whose day passed without a line had to leave: it stays taken off until its line, or their answer, or a
 * new balance, whatever is written after it. A pay that is late covers nothing. */
function movesTo(c: Ctx, to: Day): Move[] {
	const b = lastBalance(c.s);
	if (!b) return [];
	const { today } = c.s;
	const said = saidToLeave(c);
	const spoken = said?.until ?? "";
	const open = spoken >= today;
	const out: Move[] = [];
	// what they said must leave names its charges as far as it goes; the rest of it has no name
	const kept = new Set(said?.kept.map((d) => `${d.day} ${d.of.key}`));
	let rest = kept.size ? 0 : (said?.cents ?? 0);
	const pays = new Set([c.current.start, ...payDaysTo(c, to)]);
	const from = said ? addDays(spoken, 1) : b.day;
	for (const due of duesTo(c, b, from, to)) {
		const { of: x, day } = due;
		if (due.left) continue;
		const own = kept.has(`${day} ${x.key}`);
		if (day <= spoken && !own) {
			if (x.cents > rest) continue;
			rest -= x.cents;
		} else if (said && !due.supposed && day <= said.names && x.cents <= rest)
			rest -= x.cents;
		const as = {
			cents: x.cents,
			name: x.name,
			due,
			...(own && { kept: true as const }),
		};
		const last = x.paid.at(-1);
		if (day <= spoken && open && !own)
			out.push({ ...as, day: laterOf(day, today), kind: "said", sure: true });
		else if (day < today)
			out.push({ ...as, day: today, kind: "gone", sure: false });
		else
			out.push({
				...as,
				// what leaves with the pay leaves when it does, and one nobody knows the day of is not said to leave before it
				day:
					((due.supposed && day > today) ||
						(c.byPay && !x.on && last === c.cal.of(last ?? "").start)) &&
					pays.has(day)
						? surely(c, day)
						: day,
				kind: x.kind,
				// kept against their word, it takes the money there and calls nobody short
				sure: x.sure && !due.supposed && !own && day > today,
			});
	}
	out.push({
		day: today,
		cents: rest,
		kind: open ? "said" : "gone",
		name: "",
		sure: open,
	});
	for (const e of pendingExpected(c, "0000-01-01", to))
		if (e.direction === "out")
			out.push({
				day: e.day < today ? today : e.day,
				cents: e.amountCents,
				kind: "one-off",
				name: e.label,
				sure: true,
			});
	for (const p of paysTo(c, to))
		out.push({ ...p, kind: "pay", name: "", sure: true });
	const awaited = payAwaited(c);
	if (awaited)
		out.push({
			// the one of today can come until tonight: it pays what leaves from tomorrow
			day: laterOf(addDays(today, 1), surely(c, awaited)),
			cents:
				payCents(c, awaited) -
				(c.byPay ? (c.ledger.payOf(c.current)?.landed ?? 0) : 0),
			kind: "pay",
			name: "",
			sure: true,
			late: awaited < today,
		});
	else if (waitsForPay(c))
		out.push({
			day: addDays(today, 1),
			cents: payCents(c, today),
			kind: "pay",
			name: "",
			sure: true,
			late: true,
		});
	return out
		.filter((x) => x.cents > 0)
		.sort(
			(x, y) =>
				x.day.localeCompare(y.day) ||
				Number(y.kind === "pay") - Number(x.kind === "pay"),
		);
}

/** The charges that had to leave by today and that no line says, the oldest first. One nobody knows the day of
 * is not among them: there is no day to ask about. */
export const openCharges = (c: Ctx): Due[] =>
	movesTo(c, c.s.today)
		.flatMap((x) => x.due ?? [])
		.filter((d) => !d.supposed)
		.sort((x, y) => x.day.localeCompare(y.day));

/** The charges the account is walked over that leave from `from` to `to`, for the list of what is coming. One
 * nobody knows the day of is not in it: no day is made up. */
export const dueWithin = (c: Ctx, from: Day, to: Day): UpcomingCharge[] =>
	movesTo(c, to)
		.flatMap((x) => x.due ?? [])
		.filter((d) => !d.supposed && d.day >= from)
		.map(({ of: x, day }) => ({
			day,
			label: x.kind === "loan" ? c.s.settings.loan.name || "Your loan" : x.name,
			amountCents: x.cents,
			envelope: envelopeOf(x.category),
			source: x.paid.length ? "recurring" : "plan",
		}));

/** What one pay of the month of `day` brings, as they told it. */
function payCents(c: Ctx, day: Day): Cents {
	const { rhythm } = c.s.settings.payday;
	const told = c.plan(c.cal.of(day).key).expectedNetCents;
	return (
		rhythm?.eachCents ??
		Math.round(told / PAYS_A_MONTH[rhythm?.every ?? "month"])
	);
}

/** The pay day that came and brought nothing yet; null when none is waited for. */
export function payAwaited(c: Ctx): Day | null {
	if (c.irregular) return null;
	const { rhythm } = c.s.settings.payday;
	const { today } = c.s;
	if (!rhythm) {
		const m = c.current;
		// most of it came: the rest counts when it lands
		if (m.payday || c.ledger.payOf(m)?.came) return null;
		return m.expected && c.cal.paydays.length ? m.start : null;
	}
	return (
		c.cal
			.unpaid(c.s, today)
			.filter((d) => d >= addDays(today, -13))
			.at(-1) ?? null
	);
}

/** The pays that surely come after today, to `to`: what they told, on the days they told. */
const paysTo = (c: Ctx, to: Day): { day: Day; cents: Cents }[] =>
	payDaysTo(c, to).map((day) => ({
		day: surely(c, day),
		cents: payCents(c, day),
	}));

function payDaysTo(c: Ctx, to: Day): Day[] {
	if (c.irregular) return [];
	const { today } = c.s;
	return c.s.settings.payday.rhythm
		? c.cal.unpaid(c.s, to).filter((d) => d > today)
		: c.cal.months.map((m) => m.start).filter((d) => d > today && d <= to);
}

const laterOf = (a: Day, b: Day): Day => (a > b ? a : b);

/** The day a pay is there for sure. Told for the 28th, a Saturday, it is looked for on Friday; some come on the
 * day itself, and a rent that leaves in between is kept. */
function surely(c: Ctx, day: Day): Day {
	const { rule, rhythm } = c.s.settings.payday;
	const told = rhythm
		? (rhythm.days ?? [])
		: // the 31st is told as the last working day
			[rule === "last_business_day" ? 31 : rule];
	for (
		let d = addDays(day, 1);
		!isBusinessDay(d, c.s.country);
		d = addDays(d, 1)
	)
		if (
			told.some((n) => n === dom(d) || (n > dom(d) && d === lastDay(ymOf(d))))
		)
			return d;
	return day;
}

/** The last day the money there today has to last to. Every figure without a bank reads this one: what is free, a
 * day of it, what must still leave, "until when". The day before the next pay; when no day of it is known, or no pay
 * is expected, about a month. The end of the calendar month is only the matter of the Month screen: it brings
 * nobody any money. With a bank, the budget month. */
export const horizon = (c: Ctx): Day =>
	c.cached("horizon", () => {
		if (!c.written) return c.current.end;
		// the one of today may be there or not: what is there has to last to the next
		const next = c.byPay
			? c.cal.nextPay
			: c.cal
					.unpaid(c.s, addDays(c.s.today, 45), "")
					.find((d) => d > c.s.today);
		return next ? addDays(next, -1) : withoutPayDay(c, c.s.today);
	});

/** A pay whose day nobody knows is looked for some days around a month after the last one. */
const ABOUT_DAYS = 7;

/** The first day the pay after this one is looked for. */
const aboutNow = (pay: Day): Day =>
	addDays(addMonthsToDay(pay, 1), -ABOUT_DAYS);

/** No day of a pay is known: the money there on `day` has to last a month after the last pay, the next one comes
 * about then. From that day on, or without a pay to come: a month from that day. */
function withoutPayDay(c: Ctx, day: Day): Day {
	const pay = c.irregular ? null : lastPay(c, day);
	const next = pay && addMonthsToDay(pay, 1);
	return next && day < next ? addDays(next, -1) : addMonthsToDay(day, 1);
}

/** More than the lines say by this share of a pay, on the days one is looked for: it is the pay nobody wrote. */
const PAY_SHOWS = 0.1;

/** The day of the last pay up to `day`: its line, or the balance that holds it, as they said or as it shows. */
export function lastPay(c: Ctx, day: Day = c.s.today): Day | null {
	const said = balancesOf(c.s);
	const pay = payCents(c, c.s.today);
	const seen = said.map((b, i) => {
		const before = said[i - 1];
		const more = before ? unsaidIn(c.s, before, b) : 0;
		const shows = b.payIn === undefined && pay > 0 && more >= pay * PAY_SHOWS;
		// since when it can have come
		const from = before && before.day < b.day ? addDays(before.day, 1) : b.day;
		return { day: b.day, is: b.payIn ?? false, shows, from };
	});
	const lines = c.cal.landedDays.map((d) => ({
		day: d,
		is: true,
		shows: false,
		from: d,
	}));
	return [...seen, ...lines]
		.filter((x) => x.day <= day)
		.sort((x, y) => x.day.localeCompare(y.day))
		.reduce<Day | null>((last, x) => {
			if (x.is) return x.day;
			if (!last || !x.shows || x.day < aboutNow(last)) return last;
			// it was there before they looked: on the day it was looked for, as far as that fits
			const due = laterOf(addMonthsToDay(last, 1), x.from);
			return due < x.day ? due : x.day;
		}, null);
}

/** A pay is looked for now and nobody knows its day: no pay was seen yet, or a month went by since the last one. As
 * with one that is late, nothing is spent on it, nobody is called short of it, and what is there is not measured
 * against the plan it will pay for. */
export function waitsForPay(c: Ctx): boolean {
	if (c.irregular || c.cal.nextPay) return false;
	const pay = lastPay(c);
	return !pay || c.s.today >= addMonthsToDay(pay, 1);
}

/** How far the account is walked: from the next pay, every charge of a month and the pays around it. Counted from
 * that pay and not from today, a charge comes in with a pay, never on a day nothing happened. Without a pay on a
 * day that is known: as far as the money has to last. */
const WALK_DAYS = 45;
const walkTo = (c: Ctx): Day =>
	c.cal.nextPay && c.plan(c.current.key).expectedNetCents > 0
		? addDays(horizon(c), WALK_DAYS)
		: horizon(c);

export interface Kept {
	/** what is left on the lowest day to come: free to spend, before anything the plan sets aside */
	low: Cents;
	/** below zero for sure, on what they told alone */
	short: boolean;
	/** the lowest from the last day of the month on, the pays of the month in: what the plan sets aside is out
	 * of it by then */
	atEnd: Cents;
	/** what is taken off, each on its line: only what no pay to come covers */
	lines: Part[];
	/** what had to leave and no line says */
	gone: Cents;
	/** nobody said what must still leave: a charge whose day is not known is taken off */
	supposed: boolean;
}

/** The lowest the account goes on the way, and what takes it there. A pay covers what leaves after it, never what
 * leaves before. */
function walk(main: Cents, moves: readonly Move[]) {
	let run = main;
	let low = main;
	let pool = 0;
	let kept = new Map<Move, Cents>();
	const now = new Map<Move, Cents>();
	for (const x of moves) {
		if (x.kind === "pay") {
			run += x.cents;
			pool += x.cents;
			continue;
		}
		run -= x.cents;
		const paid = Math.min(pool, x.cents);
		pool -= paid;
		if (x.cents > paid) now.set(x, x.cents - paid);
		if (run < low) {
			low = run;
			kept = new Map(now);
		}
	}
	return { low, kept };
}

/** What the account must keep: the one walk every figure without a bank starts from. */
export function keptFor(c: Ctx): Kept {
	return c.cached("kept", () => {
		const main = c.balances.mainNow();
		const end = c.current.end;
		const to = walkTo(c);
		const known = movesTo(c, to);
		const moves = known.filter((x) => !x.late);
		const all = walk(main, moves);
		const facts = walk(
			main,
			known.filter((x) => x.sure),
		);
		const short = facts.low < 0;
		const { low, kept } = short ? facts : all;
		// what makes nobody short is taken as far as the money goes: what is supposed goes first, then the last one
		let over = short ? 0 : Math.max(0, -low);
		const lines = [...kept]
			.reverse()
			.sort(([x], [y]) => Number(x.sure) - Number(y.sure))
			.map(([x, cents]): KeptLine => {
				const cut = Math.min(over, cents);
				over -= cut;
				return { x, whole: x.cents, cents: cents - cut, cut };
			});
		const sum = (f: (x: Move) => boolean) =>
			lines.filter((l) => f(l.x)).reduce((t, l) => t + l.cents, 0);
		return {
			low: short ? low : Math.max(0, low),
			short,
			atEnd: walk(
				moves
					.filter((x) => x.day <= end)
					.reduce((t, x) => t + (x.kind === "pay" ? x.cents : -x.cents), main),
				moves.filter((x) => x.day > end),
			).low,
			lines: linesOf(c, lines.reverse()),
			gone: sum((x) => x.kind === "gone"),
			supposed: lines.some(
				(l) => !l.x.sure && l.x.kind !== "gone" && l.cents > 0,
			),
		};
	});
}

/** What is kept of a move: whole, but for what a pay before it covers and what the money there does not reach. */
interface KeptLine {
	x: Move;
	whole: Cents;
	cents: Cents;
	cut: Cents;
}

/** What is kept, in the words of the "how is this computed" list. */
function linesOf(c: Ctx, kept: KeptLine[]): Part[] {
	const { today } = c.s;
	const part = (label: string, of: typeof kept): Part => {
		const amountCents = of.reduce((t, l) => t + l.cents, 0);
		const whole = of.reduce((t, l) => t + l.whole, 0);
		const why = of.some((l) => l.cut)
			? "as far as the money goes"
			: of.some((l) => l.x.day > today) && "what no pay before covers";
		return {
			label:
				amountCents < whole && why
					? `${label} (${c.say.money(whole)}), ${why}`
					: label,
			amountCents,
		};
	};
	const of = (kind: Move["kind"]) =>
		kept.filter((l) => l.x.kind === kind && !(l.x.kept && kind !== "gone"));
	const above = kept.filter((l) => l.x.kept && l.x.kind !== "gone");
	const named = (ls: typeof kept) =>
		listOf([...new Set(ls.map((l) => l.x.name))]);
	const late = of("one-off").filter((l) => l.x.day <= today);
	const due = of("one-off").filter((l) => l.x.day > today);
	return [
		part("What must still leave it, as you said", of("said")),
		...above.map((l) =>
			part(`${datedAs(c, l.x.due as Due).label} is kept`, [l]),
		),
		part("Your home", of("home")),
		part(
			c.s.settings.loan.name
				? `Repayment to ${named(of("loan"))} still to make`
				: "Payment of your loan",
			of("loan"),
		),
		part(`Charges your lines show: ${named(of("seen"))}`, of("seen")),
		part(`Overdue or due today: ${named(late)}`, late),
		part(
			`Expected one-offs: ${due.map((l) => `${l.x.name} ${c.say.money(l.whole)}`).join(", ")}`,
			due,
		),
		part("Charges that had to leave, not written (estimate)", of("gone")),
	].filter((l) => l.amountCents > 0);
}

/** A week without a word: what is shown is no longer what is there. */
const FRESH_DAYS = 7;

/** The days nobody wrote of, once they are more than a week; 0 before. */
export function daysAway(c: Ctx): number {
	const last = c.written ? lastWordOn(c.s) : null;
	const days = last ? daysBetween(last, c.s.today) : 0;
	return days > FRESH_DAYS ? days : 0;
}

/** Everyday spending as the plan of month `m` has it, a day. */
export const usualADay = (c: Ctx, m: BudgetMonth): number =>
	FLEXIBLE.reduce((t, e) => t + planLine(c, m, e), 0) /
	(daysBetween(m.start, m.end) + 1);

/** What the plan has for the last `days` days, each in its own month. */
export function usualOf(c: Ctx, days: number): Cents {
	let sum = 0;
	for (let i = 0; i < days; i++)
		sum += usualADay(c, c.cal.of(addDays(c.s.today, -i)));
	return Math.round(sum);
}

/** Money that comes when it comes: what the plan of this month still has for everyday spending. The month
 * they started in counts from that day. */
export function planLeft(c: Ctx): Cents {
	const m = c.current;
	const start = balancesOf(c.s)[0]?.day ?? m.start;
	const from = start > m.start ? start : m.start;
	const mine = usualADay(c, m) * (daysBetween(from, m.end) + 1);
	const spent = new Map<EnvelopeId | null, Cents>();
	for (const e of c.ledger.month(m).entries)
		if (e.day >= from && e.day <= c.s.today)
			spent.set(e.envelope, (spent.get(e.envelope) ?? 0) + e.spend);
	let left = mine;
	for (const [env, cents] of spent) {
		const kind = env && ENVELOPE_BY_ID[env].kind;
		left -=
			!kind || kind === "flexible" || kind === "watch"
				? cents
				: Math.max(0, cents - planLine(c, m, env));
	}
	return Math.round(left);
}

/** Further than this nobody plans, and no date is said. */
const LAST_MONTHS = 60;

/** The day what is there is spent, living on the plan, with each one-off cost on its day; `spent` is taken out
 * first. Counted from their last word: a silence changes nothing. Null: more than five years. */
export function lastsUntil(c: Ctx, spent: Cents = 0): Day | null {
	const on = lastWordOn(c.s) ?? c.s.today;
	if (on < c.s.today) {
		const day = lastsUntil(
			c.cached("at-last-word", () => c.at(on)),
			spent,
		);
		return day && day < c.s.today ? c.s.today : day;
	}
	const now = c.current;
	const moves = movesTo(c, now.end);
	const oneOffs = pendingExpected(c, addDays(now.end, 1), "9999-12-31").filter(
		(e) => e.direction === "out",
	);
	let left = c.balances.mainNow() - spent;
	for (let i = 0; i <= LAST_MONTHS; i++) {
		const m = c.cal.byKey(addMonths(now.key, i));
		const plan = c.plan(m.key);
		const from = i ? m.start : c.s.today;
		const daily = i
			? usualADay(c, m)
			: Math.max(0, planLeft(c)) / (daysBetween(from, m.end) + 1);
		if (i)
			left -=
				plan.savingsTargetCents +
				plan.debtTargetCents +
				plan.lines
					.filter((l) => !FLEXIBLE.includes(l.envelope))
					.reduce((t, l) => t + l.amountCents, 0);
		for (let day = from; day <= m.end; day = addDays(day, 1)) {
			for (const x of i ? [] : moves) if (x.day === day) left -= x.cents;
			for (const e of oneOffs) if (e.day === day) left -= e.amountCents;
			if (left <= 0) return day;
			left -= daily;
			if (left < 0) return day;
		}
	}
	return null;
}
