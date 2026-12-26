// The dates a tool accepts: a real calendar day, never after tomorrow
// (before 04:00 the diary is still on the day before, so the date of the calendar is its "tomorrow") and
// never more than a year back (the data layer refuses those too). A write more than a week back is
// said in words first and waits for confirm: true, since "the 3rd" for "the 13th" lands in another month.

import { z } from "zod";

import type { Day } from "#/food/contract";
import { addDays } from "#/food/engine/meal";
import { FoodError } from "#/server/food/errors";
import { LOG_BOUNDS } from "#/server/food/util";

import { data } from "../define";
import { dayLong } from "./present";

/** The data layer's bounds (one rule for the app and the tools), and the MCP's own confirm step. */
export const DATES = {
	...LOG_BOUNDS,
	/** a write further back than this waits for confirm: true */
	confirmBackDays: 7,
} as const;

/** A YYYY-MM-DD that exists on the calendar (no 2026-02-30). */
export const dayArg = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-21.")
	.refine((d) => {
		const t = new Date(`${d}T12:00:00Z`);
		return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
	}, "That date does not exist.");

const daysBetween = (from: Day, to: Day) =>
	Math.round(
		(Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) /
			86_400_000,
	);

/** Refuses a date after tomorrow or more than a year back (said to them as is). */
export function checkDay(day: Day, today: Day): void {
	if (day > addDays(today, DATES.aheadDays))
		throw new FoodError(
			"invalid",
			`${dayLong(day)} is in the future: the diary goes up to tomorrow. Check the date with them.`,
		);
	if (day < addDays(today, -DATES.backDays))
		throw new FoodError(
			"invalid",
			`${dayLong(day)} is more than a year ago: the diary keeps the last year only.`,
		);
}

/**
 * For a write: null when the date is fine as is, else the needs_confirmation answer that says the
 * date in words ("Saturday 7 November 2026, 14 days ago"). `nothing` ends the sentence: "Nothing was
 * logged.".
 */
export function confirmOldDay(
	day: Day,
	today: Day,
	confirm: boolean | undefined,
	nothing: string,
) {
	checkDay(day, today);
	const ago = daysBetween(day, today);
	if (confirm === true || ago <= DATES.confirmBackDays) return null;
	return data(
		`That is ${dayLong(day)}, ${ago} days ago. Check the date with them; if it is right, call again with confirm: true. ${nothing}`,
		{
			status: "needs_confirmation",
			date: day,
			days_ago: ago,
			next: "Say the date to them. Only if they confirm, call again with the same arguments and confirm: true.",
		},
	);
}
