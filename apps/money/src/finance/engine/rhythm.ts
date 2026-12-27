// A pay that does not come once a month: which days it lands on, as far as the person said it. The month
// then starts on the 1st, and holds as many pays as fall in it.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Day, Settings, Snapshot } from "../contract";
import {
	addMonths,
	daysInMonth,
	paydayIn,
	previousBusinessDay,
	ymOf,
} from "./dates";

export type Rhythm = NonNullable<Settings["payday"]["rhythm"]>;

/** How many pays a month has at the least: what an amount per pay is worth in a month of the plan. The
 * months with one more (two a year, or four when it comes every week) bring it when it lands. */
export const PAYS_A_MONTH: Record<Rhythm["every"], number> = {
	two_weeks: 2,
	week: 4,
	twice: 2,
	month: 1,
	changes: 1,
	none: 1,
};

/** How the pay comes, as the screens and the tools say it. */
export const PAY_COMES: Record<Rhythm["every"], string> = {
	month: "once a month",
	two_weeks: "every two weeks",
	week: "every week",
	twice: "twice a month",
	changes: "on no fixed day",
	none: "not at the moment",
};

/** Money comes when it comes: what is there has to last, and no pay is ever expected. */
export const isIrregular = (r: Rhythm | null | undefined): boolean =>
	r?.every === "changes" || r?.every === "none";

/** A pay this far from its day is still that pay (a weekend, a holiday). */
const SHIFT_DAYS = 3;

/** The day the pays of every week or two are counted from: the one they told. A pay out of step is a late one;
 * a second one in its steps, and the days were told wrong, or changed since. */
function countedFrom(
	r: Rhythm,
	step: number,
	seen: readonly Day[],
): Day | null {
	const off = (a: Day, b: Day) => {
		const n = Math.abs(daysBetween(a, b)) % step;
		return Math.min(n, step - n);
	};
	let day = r.from ?? seen[0] ?? null;
	seen.forEach((d, i) => {
		const before = seen[i - 1];
		if (!day || !before || off(day, d) <= SHIFT_DAYS) return;
		if (off(day, before) <= SHIFT_DAYS || off(before, d) > SHIFT_DAYS) return;
		if (daysBetween(before, d) >= step - SHIFT_DAYS) day = d;
	});
	return day;
}

/** The days the pay lands on from `from` to `to`, both included; null when nobody said it. `seen`: the pays
 * that landed, the oldest first. */
export function payDays(
	r: Rhythm,
	from: Day,
	to: Day,
	country: string,
	seen: readonly Day[] = [],
): Day[] | null {
	const out: Day[] = [];
	if (r.every === "twice") {
		if (!r.days) return null;
		// one month more: the 1st of the next one can be paid on the last working day of this one
		for (
			let ym = ymOf(from);
			ym <= addMonths(ymOf(to), 1);
			ym = addMonths(ym, 1)
		)
			for (const d of r.days) {
				const n = Math.max(1, Math.min(d, daysInMonth(ym)));
				out.push(
					previousBusinessDay(`${ym}-${String(n).padStart(2, "0")}`, country),
				);
			}
		return [...new Set(out)].filter((d) => d >= from && d <= to).sort();
	}
	if (r.every !== "week" && r.every !== "two_weeks") return null;
	const step = r.every === "week" ? 7 : 14;
	const day = countedFrom(r, step, seen);
	if (!day) return null;
	const lag = ((daysBetween(from, day) % step) + step) % step;
	for (let d = addDays(from, lag); d <= to; d = addDays(d, step)) out.push(d);
	return out;
}

/** Of these pay days, those no pay came for. A pay is the one of its day, or a late one of the last day still
 * open before it, or one that came just before its day. */
export function unpaidDays(
	days: readonly Day[],
	landed: readonly Day[],
): Day[] {
	const open = [...days].sort();
	for (const on of [...landed].sort()) {
		const near = (d: Day) => Math.abs(daysBetween(d, on)) <= SHIFT_DAYS;
		const past = open.filter((d) => d <= on);
		const paid = past.find(near) ?? past.at(-1) ?? open.find(near);
		if (paid) open.splice(open.indexOf(paid), 1);
	}
	return open;
}

/** The last pay day they told, on `day` or up to `back` days before it. Null when there is none, or when its day
 * is not known. */
export function payDayUpTo(
	s: Pick<Snapshot, "settings" | "country">,
	day: Day,
	back: number,
	seen: readonly Day[] = [],
): Day | null {
	const { rule, rhythm } = s.settings.payday;
	const from = addDays(day, -back);
	const days = rhythm
		? (payDays(rhythm, from, day, s.country, seen) ?? [])
		: // the one of the 1st can come on the last working day before it
			[-1, 0, 1].map((n) => paydayIn(addMonths(ymOf(day), n), rule, s.country));
	return days.filter((d) => d >= from && d <= day).at(-1) ?? null;
}
