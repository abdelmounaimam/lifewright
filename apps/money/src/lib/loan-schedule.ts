// The schedule of a loan paid back by the same amount each month: that amount until it no longer fits,
// then what is left.

import type { Cents, MonthKey } from "#/finance/contract";

import { addMonths } from "./money";

export type LoanSchedule = { month: MonthKey; amountCents: Cents }[];

/** The longest schedule the settings keep. */
export const LONGEST = 120;

/** From `first`, `monthlyCents` a month until `leftCents` is paid back. Null when it takes longer than the
 * settings keep: the amount is too small for the loan. Nothing a month: no schedule. */
export function evenSchedule(
	leftCents: Cents,
	monthlyCents: Cents,
	first: MonthKey,
): LoanSchedule | null {
	if (leftCents <= 0 || monthlyCents <= 0) return [];
	const months = Math.ceil(leftCents / monthlyCents);
	if (months > LONGEST) return null;
	return Array.from({ length: months }, (_, i) => ({
		month: addMonths(first, i),
		amountCents: Math.min(monthlyCents, leftCents - i * monthlyCents),
	}));
}

/** The usual month of a schedule: the first one (the last may be a rest). 0 without one. */
export const monthlyOf = (plan: LoanSchedule): Cents =>
	[...plan].sort((a, b) => a.month.localeCompare(b.month))[0]?.amountCents ?? 0;
