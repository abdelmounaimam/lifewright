// Recurring charges: same merchant at least 3 times (2 for yearly), amount within ±10 %, regular
// cadence of 7, 30 or 365 days. Two subscriptions of one shop are two charges. A trailing run at a new stable price is a price change, not a new item.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";

import type { Cents, Day, RecurringItem, Snapshot, TxRow } from "../contract";
import { ENVELOPE_BY_ID, envelopeOf } from "../envelopes";
import { addMonths, addMonthsToDay, daysInMonth, dom, ymOf } from "./dates";
import type { Calendar } from "./months";
import { median } from "./util";

export interface Recurring extends RecurringItem {
	key: string;
	firstDay: Day;
	cycleDays: number;
	/** first day of the current price, when it changed recently */
	priceChangeDay: Day | null;
	/** when it comes next after a day it came */
	after: (day: Day) => Day;
	/** the ids of its payments */
	lines: ReadonlySet<string>;
}

/** Days after the pay a charge can follow it by: a standing order set on the pay day, or the day after. */
const FOLLOWS_PAY_DAYS = 5;
/** Half a month: a payment this close to a day it was expected is the one of that day, come early. */
const HALF_MONTH = 15;

/** When a charge paid on `days` (oldest first) comes next: on its day of the month, or as many days after the
 * pay as each time, when that is what moves it. Read from the payments, never from the month they fall in: a
 * rent that leaves on the pay day is owed once, and a long month can hold two. */
export function monthlyAfter(
	days: readonly Day[],
	cal: Calendar,
	byPay: boolean,
): (day: Day) => Day {
	const recent = days.slice(-4);
	const last = recent.at(-1);
	if (byPay && last) {
		const afterPay = (d: Day) => {
			const m = cal.of(d);
			return m.calendar ? -1 : daysBetween(m.start, d);
		};
		const off = afterPay(last);
		const moves = new Set(recent.map(dom)).size > 1;
		if (
			off >= 0 &&
			off <= FOLLOWS_PAY_DAYS &&
			recent.every((d) => afterPay(d) === off) &&
			(off === 0 || (moves && recent.length > 1))
		)
			return (d) => addDays(cal.of(d).end, 1 + off);
	}
	let day = 1;
	let best = 0;
	for (let n = 1; n <= 31; n++) {
		// the 31st falls on the last day of a shorter month
		const hits = recent.filter(
			(d) => dom(d) === Math.min(n, daysInMonth(ymOf(d))),
		).length;
		if (hits > best) [day, best] = [n, hits];
	}
	return (d) => {
		for (let ym = ymOf(d); ; ym = addMonths(ym, 1)) {
			const next = `${ym}-${String(Math.min(day, daysInMonth(ym))).padStart(2, "0")}`;
			if (daysBetween(d, next) > HALF_MONTH) return next;
		}
	};
}

const MONTH = {
	cadence: "monthly",
	days: 30.4,
	tol: 4.5,
	perYear: 12,
	minCount: 3,
} as const;
const CADENCES = [
	{ cadence: "weekly", days: 7, tol: 2, perYear: 52, minCount: 3 },
	MONTH,
	{ cadence: "yearly", days: 365, tol: 15, perYear: 1, minCount: 2 },
] as const;

const within = (a: number, b: number, tol: number) =>
	Math.abs(a - b) <= tol * Math.abs(b);

/** Trailing run of near equal amounts (2 %), oldest first. */
function trailingRun(xs: TxRow[]): TxRow[] {
	const last = xs[xs.length - 1];
	if (!last) return [];
	const run = [last];
	for (let i = xs.length - 2; i >= 0; i--) {
		const t = xs[i] as TxRow;
		if (!within(t.amountCents, last.amountCents, 0.02)) break;
		run.unshift(t);
	}
	return run;
}

export function detectRecurring(s: Snapshot, cal: Calendar): Recurring[] {
	const groups = new Map<string, TxRow[]>();
	for (const t of s.transactions) {
		if (t.amountCents >= 0 || t.internalTransfer) continue;
		const env = envelopeOf(t.category);
		if (!env || env === "cash") continue;
		const k = merchantKey(t.merchant);
		if (!k) continue;
		let g = groups.get(k);
		if (!g) {
			g = [];
			groups.set(k, g);
		}
		g.push(t);
	}
	const out: Recurring[] = [];
	for (const [key, raw] of groups) {
		const xs = [...raw].sort((a, b) =>
			a.bookingDate.localeCompare(b.bookingDate),
		);
		const one = recurringIn(key, xs, s, cal);
		const several =
			one?.cadence === "weekly"
				? []
				: severalIn(xs).flatMap((x) => recurringIn(key, x, s, cal) ?? []);
		if (several.length > 1) out.push(...several);
		else if (one) out.push(one);
	}
	return out.sort((a, b) => b.annualCents - a.annualCents);
}

/** More than this many charges at one shop: they are purchases. */
const SEVERAL = 4;
/** Closer than this, two payments are not the same monthly charge. */
const APART_DAYS = 20;

/** The payments of a shop that takes several charges a month, each charge with its own: a payment follows the
 * one a month before it, of the same amount first. Only the envelopes of fixed charges, and never the tickets
 * of transport, bought when they are needed. */
function severalIn(xs: readonly TxRow[]): TxRow[][] {
	const of = envelopeOf(xs.at(-1)?.category ?? "OTHER");
	if (!of || of === "transport" || ENVELOPE_BY_ID[of].kind !== "fixed")
		return [];
	const close = (t: TxRow, i: number) =>
		i > 0 &&
		daysBetween((xs[i - 1] as TxRow).bookingDate, t.bookingDate) < APART_DAYS;
	if (!xs.some(close)) return [];
	const charges: TxRow[][] = [];
	for (const t of xs) {
		let best: TxRow[] | undefined;
		let least = Number.POSITIVE_INFINITY;
		for (const of of charges) {
			const last = of.at(-1) as TxRow;
			const gap = daysBetween(last.bookingDate, t.bookingDate);
			// one that was missed is waited for up to two months more
			const months = Math.min(3, Math.max(1, Math.round(gap / MONTH.days)));
			const off = Math.abs(gap - months * MONTH.days);
			if (off > MONTH.tol) continue;
			const cost =
				off +
				10 * (months - 1) +
				(within(t.amountCents, last.amountCents, 0.1) ? 0 : 10) +
				Math.abs(1 - t.amountCents / last.amountCents);
			if (cost < least) [best, least] = [of, cost];
		}
		if (best) best.push(t);
		else charges.push([t]);
	}
	return charges.length > SEVERAL ? [] : charges;
}

/** The charge these payments of one shop make, oldest first; null when they make none. */
function recurringIn(
	key: string,
	xs: TxRow[],
	s: Snapshot,
	cal: Calendar,
): Recurring | null {
	if (xs.length < 2) return null;
	const med = median(xs.map((t) => t.amountCents));
	const core = xs.filter((t) => within(t.amountCents, med, 0.1));
	const run = trailingRun(xs);
	const runFirst = run[0];
	const newPrice =
		run.length >= 2 &&
		runFirst !== undefined &&
		!within(runFirst.amountCents, med, 0.1);
	const ids = new Set([...core, ...(newPrice ? run : [])].map((t) => t.id));
	const inc = xs.filter((t) => ids.has(t.id));
	if (inc.length < 2) return null;
	const gaps: number[] = [];
	const days = inc.map((t) => t.bookingDate);
	for (let i = 1; i < days.length; i++)
		gaps.push(daysBetween(days[i - 1] as Day, days[i] as Day));
	const mg = median(gaps);
	const c = CADENCES.find((x) => Math.abs(mg - x.days) <= x.tol);
	if (!c || inc.length < c.minCount) return null;
	const regular = gaps.filter((g) => Math.abs(g - c.days) <= c.tol).length;
	if (regular / gaps.length < 0.75) return null;

	const last = inc[inc.length - 1] as TxRow;
	const lastDay = last.bookingDate;
	const after =
		c.cadence === "monthly"
			? monthlyAfter(days, cal, !s.settings.payday.rhythm)
			: (d: Day) =>
					c.cadence === "weekly" ? addDays(d, 7) : addMonthsToDay(d, 12);
	const nextDay = after(lastDay);
	const amountCents = -last.amountCents;
	// price change: the trailing run against the run before it (both at least 2 near equal amounts)
	let priceChange: RecurringItem["priceChange"] = null;
	let priceChangeDay: Day | null = null;
	const curRun = trailingRun(inc);
	const before = inc.slice(0, inc.length - curRun.length);
	const prevRun = trailingRun(before);
	const prevLast = prevRun[prevRun.length - 1];
	const curFirst = curRun[0];
	if (curRun.length >= 2 && prevLast && curFirst) {
		const from = -prevLast.amountCents;
		if (prevRun.length >= 2 && Math.abs(amountCents - from) > 0.05 * from) {
			const start = curFirst.bookingDate;
			if (daysBetween(start, s.today) <= 2.5 * c.days) {
				priceChange = { fromCents: from, toCents: amountCents };
				priceChangeDay = start;
			}
		}
	}
	const firstDay = days[0] as Day;
	const stopLimit = c.cadence === "yearly" ? c.days + 30 : 2 * c.days + c.tol;
	return {
		key,
		merchant: last.merchant,
		envelope: envelopeOf(last.category),
		amountCents,
		cadence: c.cadence,
		annualCents: amountCents * c.perYear,
		lastDay,
		nextDay,
		priceChange,
		isNew:
			daysBetween(firstDay, s.today) <=
			(c.cadence === "yearly" ? c.days : 2 * c.days),
		stopped: daysBetween(lastDay, s.today) > stopLimit,
		firstDay,
		cycleDays: c.days,
		priceChangeDay,
		after,
		lines: ids,
	};
}

/** The public item; `items` (all detected charges) to say what replaced a stopped one (replacementOf). */
export function publicRecurring(
	r: Recurring,
	items: Recurring[] = [],
): RecurringItem {
	const {
		key: _k,
		firstDay: _f,
		cycleDays: _c,
		priceChangeDay: _p,
		after: _a,
		lines: _l,
		...item
	} = r;
	return {
		...item,
		replacedBy: r.stopped ? (replacementOf(r, items)?.merchant ?? null) : null,
	};
}

/** Charges of active recurring items still due in [from, to]. One that is late is due on `from`, once; a
 * weekly or a yearly one only when it was not seen since `since`. */
export function dueBetween(
	items: Recurring[],
	since: Day,
	from: Day,
	to: Day,
): { item: Recurring; day: Day; cents: Cents }[] {
	const out: { item: Recurring; day: Day; cents: Cents }[] = [];
	for (const r of items) {
		if (r.stopped) continue;
		let d = r.nextDay;
		if (d < from && (r.cadence === "monthly" || r.lastDay < since)) d = from;
		while (d <= to) {
			if (d >= from) out.push({ item: r, day: d, cents: r.amountCents });
			if (r.cadence === "yearly") break;
			d = r.after(d);
		}
	}
	return out.sort((a, b) => a.day.localeCompare(b.day));
}

/** A stopped item replaced by a new one in the same envelope (one gym for another, the old rent for the new one). */
export function replacementOf(
	r: Recurring,
	items: Recurring[],
): Recurring | null {
	return (
		items.find(
			(o) =>
				o !== r &&
				!o.stopped &&
				o.envelope === r.envelope &&
				Math.abs(daysBetween(r.lastDay, o.firstDay)) <= 60 &&
				o.amountCents >= 0.5 * r.amountCents,
		) ?? null
	);
}
