// Calendar arithmetic on "YYYY-MM-DD" days and "YYYY-MM" months, UTC based (no time zones involved).

import { addDays } from "@lifewright/app/dates";

import type { Day, MonthKey } from "../contract";

export const dayMs = (d: Day) => Date.parse(`${d}T00:00:00Z`);
/** 0 Sunday .. 6 Saturday */
export const weekday = (d: Day) => new Date(dayMs(d)).getUTCDay();
const DAY_NAMES = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
] as const;
/** "Sunday" */
export const dayName = (d: Day): string => DAY_NAMES[weekday(d)] as string;
export const ymOf = (d: Day): MonthKey => d.slice(0, 7);
export const dom = (d: Day) => Number(d.slice(8, 10));

export function monthIndex(ym: MonthKey): number {
	const [y, m] = ym.split("-").map(Number) as [number, number];
	return y * 12 + (m - 1);
}

export function fromMonthIndex(i: number): MonthKey {
	return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

export const addMonths = (ym: MonthKey, n: number): MonthKey =>
	fromMonthIndex(monthIndex(ym) + n);

export const monthsBetween = (a: MonthKey, b: MonthKey) =>
	monthIndex(b) - monthIndex(a);

export function daysInMonth(ym: MonthKey): number {
	const [y, m] = ym.split("-").map(Number) as [number, number];
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const firstDay = (ym: MonthKey): Day => `${ym}-01`;
export const lastDay = (ym: MonthKey): Day =>
	`${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;

/** Same day of month n months later, clamped to the month's length. */
export function addMonthsToDay(d: Day, n: number): Day {
	const ym = addMonths(ymOf(d), n);
	const day = Math.min(dom(d), daysInMonth(ym));
	return `${ym}-${String(day).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- business days
// Weekends everywhere, and the bank holidays of the countries known here. Elsewhere a payday on a bank
// holiday is expected that day: the month still starts when the pay lands.

function easter(year: number): Day {
	// Anonymous Gregorian algorithm
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const d = Math.floor(b / 4);
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4);
	const k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const holidayCache = new Map<number, Set<Day>>();
function frenchHolidays(year: number): Set<Day> {
	let set = holidayCache.get(year);
	if (set) return set;
	const e = easter(year);
	set = new Set([
		`${year}-01-01`,
		addDays(e, 1),
		`${year}-05-01`,
		`${year}-05-08`,
		addDays(e, 39),
		addDays(e, 50),
		`${year}-07-14`,
		`${year}-08-15`,
		`${year}-11-01`,
		`${year}-11-11`,
		`${year}-12-25`,
	]);
	holidayCache.set(year, set);
	return set;
}

/** Per country (ISO 3166). To add one: a function of the year that gives its days. */
const HOLIDAYS: Record<string, (year: number) => Set<Day>> = {
	FR: frenchHolidays,
};

export function isBusinessDay(d: Day, country = ""): boolean {
	const w = weekday(d);
	if (w === 0 || w === 6) return false;
	return !HOLIDAYS[country]?.(Number(d.slice(0, 4))).has(d);
}

export function previousBusinessDay(d: Day, country = ""): Day {
	let x = d;
	while (!isBusinessDay(x, country)) x = addDays(x, -1);
	return x;
}

export function lastBusinessDay(ym: MonthKey, country = ""): Day {
	return previousBusinessDay(lastDay(ym), country);
}

/** Expected payday in calendar month ym: a day of month (moved back to a business day) or the last business day. */
export function paydayIn(
	ym: MonthKey,
	rule: number | "last_business_day",
	country = "",
): Day {
	if (rule === "last_business_day") return lastBusinessDay(ym, country);
	const day = Math.max(1, Math.min(Math.round(rule), daysInMonth(ym)));
	return previousBusinessDay(`${ym}-${String(day).padStart(2, "0")}`, country);
}

/** The day of the month these pays are told for, when one fits them all once moved back to a working day: the
 * last working day (31) first, then the day of the latest one. Null: none does. */
export function payDayOf(days: readonly Day[], country = ""): number | null {
	const last = days.at(-1);
	if (!last) return null;
	const all = Array.from({ length: 31 }, (_, i) => i + 1);
	return (
		[31, dom(last), ...all].find((n) =>
			days.every((d) => dom(d) === n || paydayIn(ymOf(d), n, country) === d),
		) ?? null
	);
}
