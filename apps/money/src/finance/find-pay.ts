// The pay of someone who did not say it, read from a few months of bank lines: who sends a large amount
// month after month, how much, and around which day. Pure.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";

import type { Cents, Day, TxRow } from "./contract";
import { addMonths, dom, payDayOf, ymOf } from "./engine/dates";
import { PAYS_A_MONTH, type Rhythm } from "./engine/rhythm";
import { median } from "./engine/util";

export interface FoundPay {
	cents: Cents;
	/** a day of the month, when it clearly comes before the last days of it */
	day: number | null;
	/** how it comes, when it is clearly not once a month */
	rhythm: Rhythm | null;
}

type Line = Pick<
	TxRow,
	| "amountCents"
	| "bookingDate"
	| "category"
	| "counterparty"
	| "internalTransfer"
	| "merchant"
	| "status"
>;

/** Four pays at the least say how it comes: with three, two pays and an odd one look like a habit. */
export function rhythmIn(pays: { day: Day; cents: Cents }[]): Rhythm | null {
	const largest = Math.max(...pays.map((p) => p.cents));
	const alike = pays.filter((p) => p.cents >= largest / 2);
	const days = [...new Set(alike.map((p) => p.day))].sort();
	const last = days.at(-1);
	if (days.length < 4 || !last) return null;
	const gaps = days.slice(1).map((d, i) => daysBetween(days[i] as Day, d));
	const usual = median(gaps);
	const around = (n: number, off: number) =>
		gaps.every((g) => Math.abs(g - n) <= off);
	const eachCents = Math.round(median(alike.map((p) => p.cents)));
	if (usual === 7 && around(7, 2))
		return { every: "week", from: last, days: null, eachCents };
	if (usual === 14 && around(14, 3))
		return { every: "two_weeks", from: last, days: null, eachCents };
	if (usual >= 14 && usual <= 16.5 && around(15.5, 5)) {
		const all = days.map(dom).sort((a, b) => a - b);
		const half = Math.floor(all.length / 2);
		// a weekend brings a pay forward, never back: the latest is the day
		const first = Math.max(...all.slice(0, half));
		const second = Math.max(...all.slice(-half));
		return {
			every: "twice",
			from: null,
			days: [first, second >= 28 ? 31 : second],
			eachCents,
		};
	}
	return null;
}

/** The largest amount that came at least twice in the last four months, once a month, from one sender and
 * still coming; null when nothing does. Two amounts from one sender in a month count as one. */
export function findPay(
	lines: readonly Line[],
	today: Day,
	country = "",
): FoundPay | null {
	const since = `${addMonths(ymOf(today), -3)}-01`;
	const bySender = new Map<
		string,
		Map<string, { cents: number; day: Day; largest: number }>
	>();
	const all = new Map<string, { day: Day; cents: Cents }[]>();
	for (const t of lines) {
		if (t.category !== "INCOME" || t.internalTransfer || t.amountCents <= 0)
			continue;
		if (t.status !== "booked" || t.bookingDate < since) continue;
		const key = merchantKey(t.counterparty ?? t.merchant);
		if (!key) continue;
		all.set(key, [
			...(all.get(key) ?? []),
			{ day: t.bookingDate, cents: t.amountCents },
		]);
		const months = bySender.get(key) ?? new Map();
		bySender.set(key, months);
		const month = ymOf(t.bookingDate);
		const m = months.get(month) ?? { cents: 0, day: t.bookingDate, largest: 0 };
		months.set(month, {
			cents: m.cents + t.amountCents,
			day: t.amountCents > m.largest ? t.bookingDate : m.day,
			largest: Math.max(m.largest, t.amountCents),
		});
	}
	let best: FoundPay | null = null;
	for (const [key, months] of bySender) {
		const seen = [...months.values()].sort((a, b) =>
			a.day.localeCompare(b.day),
		);
		const last = seen.at(-1);
		if (seen.length < 2 || !last || last.day < addDays(today, -45)) continue;
		const rhythm = rhythmIn(all.get(key) ?? []);
		const cents = rhythm?.eachCents
			? rhythm.eachCents * PAYS_A_MONTH[rhythm.every]
			: Math.round(median(seen.map((m) => m.cents)));
		if (best && best.cents >= cents) continue;
		const days = seen.map((m) => dom(m.day));
		// told for the 15th, a Sunday, it came on the 13th: the day that explains them all, else about when
		const same = payDayOf(
			seen.map((m) => m.day),
			country,
		);
		const about =
			same ?? (Math.max(...days) <= 25 ? Math.round(median(days)) : 31);
		best = { cents, day: rhythm || about === 31 ? null : about, rhythm };
	}
	return best;
}
