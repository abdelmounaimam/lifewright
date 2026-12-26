// What the person asked for a visit (accept it, move it, decline it) until it is done. The visit itself
// says when: only the state they asked for ends their wish, never another change.

import type { Asked, Slot, VisitStatus } from "../contract";

export type Wish = { kind: string; note: string | null };
type Visit = { status: VisitStatus; day: string | null; time: string | null };

/** The time a wish names, written first in its note, and their words after it. */
export const wishNote = (at: Slot | null, words?: string) =>
	[at && `${at.day} at ${at.time}`, words].filter(Boolean).join(". ") || null;
const TIME = /^(\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2})(?:\. )?/;
export function readWish(note: string | null) {
	const [, day, time] = TIME.exec(note ?? "") ?? [];
	return {
		at: day && time ? { day, time } : null,
		words: note?.replace(TIME, "") || null,
	};
}

export const holdsTime = (v: Pick<Visit, "status">) =>
	v.status === "accepted" || v.status === "offered";

/** What was asked and did not leave yet, taken by the assistant or not. */
export const notLeft = (asked: Asked | null) =>
	asked && asked.status !== "done" ? asked : null;

/** Whether the visit is now what they asked for, or is over. */
export function isDone(wish: Wish, v: Visit): boolean {
	if (!holdsTime(v)) return true;
	if (wish.kind === "accept_visit") return v.status === "accepted";
	if (wish.kind === "decline_visit") return false;
	const { at } = readWish(wish.note);
	return at !== null && at.day === v.day && at.time === v.time;
}
