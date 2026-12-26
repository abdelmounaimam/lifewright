// What happened after a message, and how far the search went. A visit is a row of its own, so "visit
// offered" and "visited" are read from the visits: they are never written twice.

import { addDays, weekOf } from "@lifewright/app/dates";

import type {
	Stage,
	Step,
	StepCount,
	StepKind,
	VisitStatus,
	Week,
} from "../contract";

export type StepRow = {
	id: string;
	kind: StepKind;
	day: string;
	note: string | null;
	/** the order of what happened on one day */
	at: number;
};
export type VisitFact = {
	status: VisitStatus;
	day: string | null;
	offeredOn: string;
	at: number;
};

/** Everything that happened, the oldest first. */
export function timeline(
	steps: readonly StepRow[],
	visits: readonly VisitFact[],
): Step[] {
	const all: (Step & { at: number })[] = steps.map((s) => ({ ...s }));
	for (const v of visits) {
		all.push({
			id: null,
			kind: "visit_offered",
			day: v.offeredOn,
			note: null,
			at: v.at,
		});
		if (v.status === "done" && v.day)
			all.push({
				id: null,
				kind: "visited",
				day: v.day,
				note: null,
				// after whatever was written that day
				at: Number.MAX_SAFE_INTEGER,
			});
	}
	return all
		.sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at)
		.map(({ id, kind, day, note }) => ({ id, kind, day, note }));
}

export const stageOf = (steps: readonly Step[]): Stage =>
	steps.at(-1)?.kind ?? "prepared";

/** What the person has to do about a contact; null: nothing. */
export function waitsOf(stage: Stage, message: string | null): string | null {
	if (stage === "answered") return "They answered. It is your turn.";
	if (stage === "prepared")
		return message ? "The message is ready. It waits for your yes." : null;
	return null;
}

const ANSWERS: readonly Step["kind"][] = ["answered", "refused", "let"];

/** Homes written to, and how many of them went each step further. A home counts once, whatever was sent
 * for it; a step counts when it happened, so a visit without a file does not count as a file. */
export function countSteps(homes: readonly (readonly Step[])[]): StepCount[] {
	const written = homes.filter((h) => h.some((s) => s.kind === "written"));
	const having = (kinds: readonly Step["kind"][]) =>
		written.filter((h) => h.some((s) => kinds.includes(s.kind))).length;
	return [
		{ key: "written", label: "Written to", count: written.length },
		{
			key: "answered",
			label: "Answered",
			// a visit is an answer, even when nobody wrote it down as one
			count: having([...ANSWERS, "visit_offered"]),
		},
		{ key: "file_sent", label: "File sent", count: having(["file_sent"]) },
		{
			key: "visit_offered",
			label: "Visit offered",
			count: having(["visit_offered"]),
		},
		{ key: "visited", label: "Visited", count: having(["visited"]) },
	];
}

/** The last weeks, the oldest first: messages that left and visits that were made. */
export function countWeeks(
	writtenOn: readonly string[],
	visitedOn: readonly string[],
	today: string,
	startsOn: number,
	howMany = 6,
): Week[] {
	const last = weekOf(today, startsOn);
	const count = (days: readonly string[], start: string) =>
		days.filter((d) => weekOf(d, startsOn) === start).length;
	return Array.from({ length: howMany }, (_, i) => {
		const start = addDays(last, -7 * (howMany - 1 - i));
		return {
			start,
			written: count(writtenOn, start),
			visits: count(visitedOn, start),
		};
	});
}
