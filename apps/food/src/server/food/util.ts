// Small helpers of the food data layer.

import { randomUUID } from "node:crypto";

import { firstLogDay, LOG_BOUNDS, lastLogDay } from "#/food/bounds";
import type { Day } from "#/food/contract";
import { addDays, diaryDay, isDay } from "#/food/engine/meal";

import { FoodError } from "./errors";

export const newId = () => randomUUID();

/** A "YYYY-MM-DD" that exists on the calendar, else FoodError invalid. Format only: the bounds of a
 * write are checkLogDay's (LOG_BOUNDS). */
export function parseDay(day: string): Day {
	let ok = false;
	try {
		ok = typeof day === "string" && isDay(day);
	} catch {
		ok = false; // "2026-13-01": the engine's date check throws on an impossible date
	}
	if (!ok) throw new FoodError("invalid", "Use a date like 2026-11-21.");
	return day;
}

export { addDays };

// The bounds of a write live in src/food/bounds.ts (the screens use them too); re-exported here.
export { LOG_BOUNDS };

/** A day they may write to: a valid date within LOG_BOUNDS of today, where they are. */
export function checkLogDay(day: string, now: Date, timeZone: string): Day {
	const d = parseDay(day);
	const today = diaryDay(now, timeZone);
	if (d > lastLogDay(today))
		throw new FoodError("invalid", "That date is in the future.");
	if (d < firstLogDay(today))
		throw new FoodError("invalid", "Pick a date within the last year.");
	return d;
}
