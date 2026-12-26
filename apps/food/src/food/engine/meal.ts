// Time helpers: the meal to propose at a given instant, and calendar days in the person's time zone.
// The clock is always an argument; days are "YYYY-MM-DD" and their arithmetic is UTC based.

import type { Day, Meal } from "../contract";

/** Wall clock limits in minutes after midnight: before 10:30
 * breakfast, before 15:00 lunch, before 18:30 snack, then dinner. */
export const MEAL_BOUNDS = { breakfast: 630, lunch: 900, snack: 1110 } as const;

/** A day of the diary lasts until 04:00: a late snack belongs to the evening. */
export const LATE_NIGHT_END = 240;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
	let f = formatters.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat("en-GB", {
			timeZone: tz,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
		formatters.set(tz, f);
	}
	return f;
}

/** The wall clock in `tz` at instant `at`. */
export function wallClock(at: Date, tz: string): { day: Day; minutes: number } {
	const parts: Record<string, string> = {};
	for (const p of formatter(tz).formatToParts(at)) parts[p.type] = p.value;
	return {
		day: `${parts.year}-${parts.month}-${parts.day}`,
		minutes: Number(parts.hour) * 60 + Number(parts.minute),
	};
}

/** The calendar day in `tz` at instant `at`. What they log goes by diaryDay. */
export const dayInTz = (at: Date, tz: string): Day => wallClock(at, tz).day;

export function suggestMeal(at: Date, tz: string): Meal {
	const { minutes } = wallClock(at, tz);
	if (minutes < LATE_NIGHT_END) return "snack"; // a late snack, on the day before (diaryDay)
	if (minutes < MEAL_BOUNDS.breakfast) return "breakfast";
	if (minutes < MEAL_BOUNDS.lunch) return "lunch";
	if (minutes < MEAL_BOUNDS.snack) return "snack";
	return "dinner";
}

/** "Today" in their diary, for the screens, the sheets, the service and the tools alike: the calendar day in
 * `tz`, or the day before between 00:00 and 04:00. */
export function diaryDay(at: Date, tz: string): Day {
	const { day, minutes } = wallClock(at, tz);
	return minutes < LATE_NIGHT_END ? addDays(day, -1) : day;
}

const DAY_MS = 86_400_000;
const dayMs = (d: Day) => Date.parse(`${d}T00:00:00Z`);

export const isDay = (d: string): d is Day =>
	/^\d{4}-\d{2}-\d{2}$/.test(d) &&
	new Date(dayMs(d)).toISOString().slice(0, 10) === d;

export const addDays = (d: Day, n: number): Day =>
	new Date(dayMs(d) + n * DAY_MS).toISOString().slice(0, 10);

/** b - a in calendar days. */
export const daysBetween = (a: Day, b: Day) =>
	Math.round((dayMs(b) - dayMs(a)) / DAY_MS);

/** Every day from `from` to `to`, both included (empty when to < from). */
export function dayRange(from: Day, to: Day): Day[] {
	const out: Day[] = [];
	for (let i = 0, n = daysBetween(from, to); i <= n; i++)
		out.push(addDays(from, i));
	return out;
}
