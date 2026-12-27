// The calendar of History: months as pages, each a grid of program weeks (from the person's own first day), with
// the finished workouts of each day and the count of each week. Pure (dates are YYYY-MM-DD strings,
// months YYYY-MM), so it runs under `node --test`.

import { addDays, weekStart } from "./logic";

/** How many week rows a month page shows: enough for any month, so every page has one height. */
export const WEEK_ROWS = 6;

export type CalendarWeek = {
	/** the first day of the week */
	start: string;
	/** its seven dates, in order */
	days: string[];
};

/** The month of a date: "2026-12-20" gives "2026-12". */
export const monthOf = (date: string) => date.slice(0, 7);

/** Every month from the month of `first` to the month of `last`, oldest first. */
export function monthsBetween(first: string, last: string): string[] {
	const end = monthOf(last);
	const out: string[] = [];
	let [y, m] = monthOf(first).split("-").map(Number);
	for (;;) {
		const month = `${y}-${String(m).padStart(2, "0")}`;
		if (month > end) break;
		out.push(month);
		if (++m > 12) {
			m = 1;
			y++;
		}
	}
	return out.length ? out : [end];
}

/**
 * The weeks of a month page, from the week that holds the 1st. Whole weeks: the first and last rows
 * carry days of the months around, so a week's count is the same on both pages that show it.
 */
export function monthWeeks(month: string): CalendarWeek[] {
	const first = weekStart(`${month}-01`);
	return Array.from({ length: WEEK_ROWS }, (_, w) => {
		const start = addDays(first, 7 * w);
		return {
			start,
			days: Array.from({ length: 7 }, (_, d) => addDays(start, d)),
		};
	});
}

/** Dated things by their date, in the order given. */
export function byDate<T extends { date: string }>(list: T[]) {
	const map = new Map<string, T[]>();
	for (const item of list) {
		const day = map.get(item.date);
		if (day) day.push(item);
		else map.set(item.date, [item]);
	}
	return map;
}

/** Everything dated in a week, in the order of `byDate`'s days (the first day of the week first). */
export function inWeek<T>(week: CalendarWeek, days: Map<string, T[]>): T[] {
	return week.days.flatMap((d) => days.get(d) ?? []);
}

/** The day a view of one week opens on: today when this week was trained, else the last workout. An empty
 * week says nothing to someone who trained the week before. */
export function openOn(today: string, dates: Iterable<string>) {
	let last = "";
	for (const date of dates) if (date <= today && date > last) last = date;
	return !last || last >= weekStart(today) ? today : last;
}

/**
 * The day a month page opens on: `today` in its own month, else the last day of the month that has
 * something, else the 1st.
 */
export function openDay(
	month: string,
	today: string,
	days: Map<string, unknown[]>,
) {
	if (monthOf(today) === month) return today;
	let last = "";
	for (const date of days.keys())
		if (monthOf(date) === month && date > last) last = date;
	return last || `${month}-01`;
}
