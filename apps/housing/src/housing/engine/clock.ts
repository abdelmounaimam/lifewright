// Days and hours where the person lives. No other file of the engine knows what time it is.

import { dayIn } from "@lifewright/app/dates";

export type Clock = { day: string; time: string };

/** The day and the hour it is, at `at`, in a time zone. */
export const clockIn = (timeZone: string, at = new Date()): Clock => ({
	day: dayIn(timeZone, at),
	time: new Intl.DateTimeFormat("en-GB", {
		timeZone,
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).format(at),
});

/** Minutes of a day and an hour, to compare two of them. */
export const minutesOf = (day: string, time: string) =>
	Date.parse(`${day}T${time}:00Z`) / 60_000;
