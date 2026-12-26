// Small pure helpers of the data layer: the clock of a person, envelopes of categories, ids.

import { randomUUID } from "node:crypto";

import { dayIn, hourIn } from "@lifewright/app/dates";

import { ENVELOPES, type EnvelopeId } from "#/finance/contract";
import { weekday } from "#/finance/engine/dates";

export { dayIn } from "@lifewright/app/dates";
export { addDays, addMonths } from "#/finance/engine/dates";
export { norm } from "#/finance/engine/util";

export const DAY_MS = 86_400_000;

/** Local wall clock of `d` in a time zone: hour 0..23 and weekday 0 (Sunday)..6. */
export function clockIn(
	timeZone: string,
	d: Date,
): { day: string; hour: number; weekday: number } {
	const day = dayIn(timeZone, d);
	return { day, hour: hourIn(timeZone, d) % 24, weekday: weekday(day) };
}

/** Categories of an envelope ("none": the ones outside every envelope). */
export function categoriesOf(envelope: EnvelopeId | "none"): string[] {
	if (envelope === "none") return ["INCOME", "SAVINGS", "DEBT", "TRANSFER"];
	return [...(ENVELOPES.find((e) => e.id === envelope)?.categories ?? [])];
}

/** Below this the categoriser's guess goes to the review queue. */
export const REVIEW_CONFIDENCE = 0.5;

/** The rule the review queue uses (the engine's toReview may refine it). */
export const needsReview = (t: {
	category: string;
	confidence: number;
	userCategorized: boolean;
}) =>
	!t.userCategorized &&
	(t.category === "OTHER" || t.confidence < REVIEW_CONFIDENCE);

export const newId = (prefix: string) =>
	`${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

/** Deep merge of plain objects; arrays and scalars of `patch` replace. */
export function deepMerge<T>(base: T, patch: unknown): T {
	if (
		!patch ||
		typeof patch !== "object" ||
		Array.isArray(patch) ||
		!base ||
		typeof base !== "object" ||
		Array.isArray(base)
	)
		return (patch === undefined ? base : patch) as T;
	const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
	for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
		if (v === undefined) continue;
		out[k] = deepMerge(out[k], v);
	}
	return out as T;
}
