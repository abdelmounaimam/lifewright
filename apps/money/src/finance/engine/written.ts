// Without a bank, what is left to spend is what is on the account now, less what must still leave it before
// money comes in: the same sentence as with one. The balance is told (balance.ts); here is what must still
// leave, what the days nobody wrote of cost, and how long money that comes when it comes will last.

import { addDays, daysBetween } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";

import { isWritten } from "#/bank/written";

import type {
	Cents,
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

/** The last day before the pay that comes after the day of a balance. No pay to come, or no day known: the end of
 * the month. */
function dayBeforePay(c: Ctx, b: ToldBalance): Day {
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
	return next ? addDays(next, -1) : lastDay(ymOf(b.day));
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
	cents: Cents;
}

/** What they said must still leave before the next pay, less what left since. Null: they do not know. */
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
		const names = laterOf(until, dayBeforePay(c, b));
		const cents = duesSince(c, b, addDays(until, 1), names)
			.filter((d) => d.left && (d.left === "no" || d.left > until))
			.reduce(
				(rest, d) =>
					d.day <= until || d.of.cents <= rest ? rest - d.of.cents : rest,
				b.toLeaveCents - gone,
			);
		return {
			until,
			names,
			saidCents: b.toLeaveCents,
			cents: Math.max(0, cents),
		};
	});
}

/** What must still leave before the next pay, as they said; null when they did not, or once that pay came. */
export function stillToLeave(c: Ctx): Cents | null {
	const said = saidToLeave(c);
	return said && said.until >= c.s.today ? said.cents : null;
}

/** They said nothing of what must still leave: what they told and wrote stands for it. */
export const toLeaveUnknown = (c: Ctx): boolean =>
	lastBalance(c.s)?.toLeaveCents === null;

/** What must still leave as it stands, and where that comes from: as they said, or the sum of what is known. */
export function toLeaveNow(c: Ctx): {
	cents: Cents;
	from: string;
	said: boolean;
} {
	const b = lastBalance(c.s);
	const said = saidToLeave(c);
	const when = b && c.say.dayAround(b.day, c.s.today);
	if (said && said.until >= c.s.today) {
		const left = said.saidCents - said.cents;
		return {
			cents: said.cents,
			said: true,
			from: `${c.say.money(said.saidCents)} said on ${when}, ${left > 0 ? `${c.say.money(left)} written since` : "nothing written since"}.`,
		};
	}
	// the charges they told and their lines show, to the day before the next pay
	const next = c.cal.nextPay;
	const end =
		next && !c.irregular ? addDays(next, -1) : (lastsTo(c) ?? c.current.end);
	const due = movesTo(c, end < c.s.today ? c.s.today : end).filter((x) =>
		["home", "loan", "seen"].includes(x.kind),
	);
	const cents = due.reduce((t, x) => t + x.cents, 0);
	// a shop is a text of their bank: it is counted here, and named on its line of the arithmetic
	const seen = new Set(due.flatMap((x) => (x.kind === "seen" ? x.name : [])));
	const names = [
		...(due.some((x) => x.kind === "home") ? ["your home"] : []),
		...(due.some((x) => x.kind === "loan") ? ["your loan"] : []),
		...(seen.size ? [`${plural(seen.size, "charge")} your lines show`] : []),
	];
	return {
		cents,
		said: false,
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
	/** a pay that is late: nothing can be spent on it, and nobody is called short of it */
	late?: boolean;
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
	let rest = said?.cents ?? 0;
	const pays = new Set([c.current.start, ...payDaysTo(c, to)]);
	const from = said ? addDays(spoken, 1) : b.day;
	for (const due of duesSince(c, b, from, to)) {
		const { of: x, day } = due;
		if (due.left) continue;
		if (day <= spoken) {
			if (x.cents > rest) continue;
			rest -= x.cents;
		} else if (said && !due.supposed && day <= said.names && x.cents <= rest)
			rest -= x.cents;
		const as = { cents: x.cents, name: x.name, due };
		const last = x.paid.at(-1);
		if (day <= spoken && open)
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
				sure: x.sure && !due.supposed && day > today,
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

/** The pay comes once a month, nobody knows when: the last day the money of this month has to last to. A month
 * after the last pay, or the end of the month; never a few days only, at the end of one that brought nothing. */
export function lastsTo(c: Ctx): Day | null {
	if (!c.written || c.s.settings.payday.rhythm?.every !== "month") return null;
	const last = payOfUnknownDay(c);
	return [
		c.current.end,
		addDays(c.s.today, 6),
		...(last ? [addDays(addMonthsToDay(last, 1), -1)] : []),
	].reduce(laterOf);
}

/** That pay: the last line of one, or the day of a balance they said it was in. */
export function payOfUnknownDay(c: Ctx): Day | null {
	const line = c.cal.landedDays.at(-1) ?? null;
	const b = balancesOf(c.s)
		.filter((x) => x.payIn)
		.at(-1);
	return b && (!line || b.day > line) ? b.day : line;
}

/** How far the account is walked: every charge of a month and the pays around it. Without a pay on a day that is
 * known: as far as the money has to last. */
const WALK_DAYS = 45;
function walkTo(c: Ctx): Day {
	const { today } = c.s;
	const end = c.current.end;
	if (c.irregular) return end;
	if (c.cal.nextPay && c.plan(c.current.key).expectedNetCents > 0)
		return addDays(today, WALK_DAYS);
	return lastsTo(c) ?? end;
}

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
		// a supposed charge never makes a hole: it is taken as far as the money goes, the last one first
		let over = short ? 0 : Math.max(0, -low);
		const lines = [...kept].reverse().map(([x, cents]) => {
			const cut = x.sure ? 0 : Math.min(over, cents);
			over -= cut;
			return { x, whole: x.cents, cents: cents - cut };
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

/** What is kept, in the words of the "how is this computed" list. */
function linesOf(
	c: Ctx,
	kept: { x: Move; whole: Cents; cents: Cents }[],
): Part[] {
	const { today } = c.s;
	const part = (label: string, of: typeof kept): Part => {
		const amountCents = of.reduce((t, l) => t + l.cents, 0);
		const whole = of.reduce((t, l) => t + l.whole, 0);
		return {
			label:
				amountCents < whole && of.some((l) => l.x.day > today)
					? `${label} (${c.say.money(whole)}), what no pay before covers`
					: label,
			amountCents,
		};
	};
	const of = (kind: Move["kind"]) => kept.filter((l) => l.x.kind === kind);
	const named = (ls: typeof kept) =>
		listOf([...new Set(ls.map((l) => l.x.name))]);
	const late = of("one-off").filter((l) => l.x.day <= today);
	const due = of("one-off").filter((l) => l.x.day > today);
	return [
		part("What must still leave it, as you said", of("said")),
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
