// Where an application stands, from its steps alone. A status that is written down says where a thing
// ended and forgets how far it went; the steps say both.

import { daysBetween } from "@lifewright/app/dates";

import type { Standing, Step } from "../contract";

const ENDS = ["refused", "closed", "withdrawn"] as const;

/** Steps in the order they happened. The same day: the order in which they were written. */
export const inOrder = <T extends { day: string }>(steps: readonly T[]): T[] =>
	steps
		.map((step, i) => ({ step, i }))
		.sort((a, b) =>
			a.step.day < b.step.day ? -1 : a.step.day > b.step.day ? 1 : a.i - b.i,
		)
		.map(({ step }) => step);

type Written = Pick<Step, "kind" | "day"> & {
	/** the day it was written down; left out: the day it happened */
	writtenOn?: string;
};
const isEnd = (s: Pick<Step, "kind">) => ENDS.some((e) => e === s.kind);

/**
 * What was planned and that an end came before: an interview for next week, and today they said no. It did
 * not happen, not even once its day has passed. Written after the end, a plan opens the application again.
 * `steps` in the order they were written.
 */
export function calledOff<T extends Written>(steps: readonly T[]): Set<T> {
	const plans = steps.filter(
		(s, i) =>
			!isEnd(s) &&
			s.writtenOn !== undefined &&
			s.day > s.writtenOn &&
			steps.some((end, n) => n > i && isEnd(end) && end.day < s.day),
	);
	return new Set(plans);
}

/** `steps` in the order they were written. `silenceDays`: what this person takes as a no. */
export function standingOf(
	steps: readonly Written[],
	today: string,
	silenceDays: number,
): Standing {
	const off = calledOff(steps);
	const happened = inOrder(steps.filter((s) => !off.has(s)));
	const reached = new Set(happened.map((s) => s.kind));
	const offered = reached.has("offer");
	const interviewed = reached.has("interview");
	// a company that answered had something to answer to, and one that planned an interview answered
	const sent =
		reached.has("sent") ||
		reached.has("answered") ||
		interviewed ||
		offered ||
		[...off].some((s) => s.kind === "interview" || s.kind === "answered");
	const last = happened.at(-1);
	const since = last?.day ?? null;
	const about = { sent, interviewed, offered, since };
	const state = (state: Standing["state"], open: boolean): Standing => ({
		...about,
		state,
		open,
	});
	const end = ENDS.find((e) => last?.kind === e);
	if (end) return state(end, false);
	if (offered) return state("offer", true);
	if (!sent) return state("to_send", true);
	if (since && daysBetween(since, today) > silenceDays)
		return state("silent", false);
	return interviewed || reached.has("answered")
		? state("talking", true)
		: state("waiting", true);
}
