// Days, as every table and screen writes them: "2026-04-09", in the time zone of the person. A day is
// text, never a Date: a Date moves to the day before or after when it crosses a time zone.

/** The day it is now (or at `at`) in a time zone. */
export function dayIn(timeZone: string, at = new Date()): string {
	const parts = new Intl.DateTimeFormat("en", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(at);
	const part = (type: string) => parts.find((p) => p.type === type)?.value;
	return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The hour it is now (0 to 23) in a time zone. */
export const hourIn = (timeZone: string, at = new Date()): number =>
	Number(
		new Intl.DateTimeFormat("en", {
			timeZone,
			hour: "2-digit",
			hourCycle: "h23",
		}).format(at),
	);

/** A real day written YYYY-MM-DD: "2026-02-30" is not one. */
export function isDay(x: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
	const d = new Date(`${x}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(x);
}

export function addDays(day: string, days: number): string {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** From one day to another: 1 is the next day, a minus is before. */
export const daysBetween = (from: string, to: string): number =>
	Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The first day of the week that holds `day`. `startsOn`: 1 is Monday, 7 (or 0) is Sunday. */
export function weekOf(day: string, startsOn: number): string {
	const at = new Date(`${day}T00:00:00Z`).getUTCDay();
	return addDays(day, -((at - startsOn + 7) % 7));
}

/** A day in words, in the person's own format: "Thu 9 Apr". */
export const formatDay = (
	day: string,
	locale: string,
	options: Intl.DateTimeFormatOptions = {
		weekday: "short",
		day: "numeric",
		month: "short",
	},
) =>
	new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
		new Date(`${day}T00:00:00Z`),
	);
