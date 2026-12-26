// Recurring charges: same merchant at least 3 times (2 for yearly), amount within ±10 %, regular
// cadence of 7, 30 or 365 days. A trailing run at a new stable price is a price change, not a new item.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";

import type { Cents, Day, RecurringItem, Snapshot, TxRow } from "../contract";
import { envelopeOf } from "../envelopes";
import { addMonthsToDay } from "./dates";
import { median } from "./util";

export interface Recurring extends RecurringItem {
	key: string;
	firstDay: Day;
	cycleDays: number;
	/** first day of the current price, when it changed recently */
	priceChangeDay: Day | null;
}

const CADENCES = [
	{ cadence: "weekly", days: 7, tol: 2, perYear: 52, minCount: 3 },
	{ cadence: "monthly", days: 30.4, tol: 4.5, perYear: 12, minCount: 3 },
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

export function detectRecurring(s: Snapshot): Recurring[] {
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
		if (raw.length < 2) continue;
		const xs = [...raw].sort((a, b) =>
			a.bookingDate.localeCompare(b.bookingDate),
		);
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
		if (inc.length < 2) continue;
		const gaps: number[] = [];
		const days = inc.map((t) => t.bookingDate);
		for (let i = 1; i < days.length; i++)
			gaps.push(daysBetween(days[i - 1] as Day, days[i] as Day));
		const mg = median(gaps);
		const c = CADENCES.find((x) => Math.abs(mg - x.days) <= x.tol);
		if (!c || inc.length < c.minCount) continue;
		const regular = gaps.filter((g) => Math.abs(g - c.days) <= c.tol).length;
		if (regular / gaps.length < 0.75) continue;

		const last = inc[inc.length - 1] as TxRow;
		const lastDay = last.bookingDate;
		const nextDay =
			c.cadence === "weekly"
				? addDays(lastDay, 7)
				: addMonthsToDay(lastDay, c.cadence === "monthly" ? 1 : 12);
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
		out.push({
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
		});
	}
	return out.sort((a, b) => b.annualCents - a.annualCents);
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
		...item
	} = r;
	return {
		...item,
		replacedBy: r.stopped ? (replacementOf(r, items)?.merchant ?? null) : null,
	};
}

/** Charges of active recurring items still due in [from, to] (not yet seen since `since`). */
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
		// already late: still due once
		if (d < from && r.lastDay < since) d = from;
		while (d <= to) {
			if (d >= from) out.push({ item: r, day: d, cents: r.amountCents });
			if (r.cadence !== "weekly") break;
			d = addDays(d, 7);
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
