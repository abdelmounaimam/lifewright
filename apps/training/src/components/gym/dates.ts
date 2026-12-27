// Dates as the gym screens write them: English words, in the order of the person's country ("Tue 10 Nov",
// "Tue, Nov 10").

import { formatTime } from "@lifewright/app/dates";

import { parse } from "#/gym/logic";
import { words } from "#/gym/measure";

const write = (iso: string, options: Intl.DateTimeFormatOptions) =>
	parse(iso).toLocaleDateString(words(), options);

/** "10 Nov" */
export const short = (iso: string) =>
	write(iso, { day: "numeric", month: "short" });
/** "10 November" */
export const dayMonth = (iso: string) =>
	write(iso, { day: "numeric", month: "long" });
/** "Tue 10 Nov" */
export const withDay = (iso: string) =>
	write(iso, { weekday: "short", day: "numeric", month: "short" });
/** "Tuesday 10 November" */
export const full = (iso: string) =>
	write(iso, { weekday: "long", day: "numeric", month: "long" });
/** "November 2026", from "2026-11" */
export const monthName = (month: string) =>
	write(`${month}-01`, { month: "long", year: "numeric" });
/** The hour of a moment, on the clock of their country: "09:05", "9:05 AM" */
export const clock = (at: number) => {
	const d = new Date(at);
	const two = (n: number) => String(n).padStart(2, "0");
	return formatTime(`${two(d.getHours())}:${two(d.getMinutes())}`, words());
};
/** "10 Nov, 18:05" */
export const moment = (at: number) =>
	new Date(at).toLocaleString(words(), {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	});
