// The workout screen shows one exercise card at a time: which card a workout opens on, and which one
// comes after an exercise is finished. Pure, so it runs under `node --test`.

import type { EntryLog, Workout } from "./types";

const todo = (e: EntryLog) => e.sets.some((s) => !s.done);

/** Every set of the exercise is ticked. */
export const allDone = (e: EntryLog) =>
	e.sets.length > 0 && e.sets.every((s) => s.done);

/**
 * The card a workout opens on. In progress with a set ticked: the first exercise with a set still to
 * do. Otherwise the first one.
 */
export function openIndex(w: Workout) {
	if (w.endedAt || !w.entries.some((e) => e.sets.some((s) => s.done))) return 0;
	return Math.max(w.entries.findIndex(todo), 0);
}

/** The exercise to do after `id`: the next one with a set to do, else one skipped before it. */
export function nextTodo(w: Workout | undefined, id: string) {
	if (!w) return null;
	const k = w.entries.findIndex((e) => e.id === id);
	if (k < 0) return null;
	const after = w.entries.findIndex((e, i) => i > k && todo(e));
	if (after >= 0) return after;
	const before = w.entries.findIndex((e, i) => i < k && todo(e));
	return before >= 0 ? before : null;
}
