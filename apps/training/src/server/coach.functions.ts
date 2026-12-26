// What the screens read of the coach, and the starting points of a plan. The person is the one of the
// session; what the app holds comes from the frame's knowledge (coach.server.ts).

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { chatIsOn } from "#/env.server";
import { startAnswers, startingPlans, unknownRefusals } from "#/gym/templates";
import type { CoachView, Passage } from "#/lib/coach";
import { score } from "#/lib/match";
import { toSeconds } from "#/lib/protocol";
import { isTime } from "#/lib/youtube";

import { server } from "./app.server";
import { coachOf, type Said, sourceOf } from "./coach.server";

const me = async () => server.as(currentOwner());

/** Whom the person follows, how much of them the app holds, and whether the conversation is on here. */
export const getCoach = createServerFn({ method: "GET" }).handler(
	async (): Promise<CoachView> => {
		const coach = await coachOf(await me());
		return {
			chat: chatIsOn(),
			held: coach
				? {
						name: coach.name,
						names: coach.names,
						texts: coach.texts().length,
						topics: coach
							.topics()
							.sort((a, b) => b.statements - a.statements)
							.slice(0, 6)
							.map((t) => t.what),
					}
				: null,
		};
	},
);

const id = z.string().min(1).max(200);

/** The statement a choice of the plan rests on; null when the app no longer holds it. */
export const getSource = createServerFn({ method: "GET" })
	.validator(z.object({ id }))
	.handler(async ({ data }) => {
		const coach = await coachOf(await me());
		return coach && sourceOf(coach, data.id);
	});

const NOTES = 30;

/** What was said of an exercise that still holds, the newest first. */
export const getNotes = createServerFn({ method: "GET" })
	.validator(z.object({ exercise: z.string().min(1).max(120) }))
	.handler(async ({ data }) => {
		const coach = await coachOf(await me());
		const all = coach?.about(data.exercise) ?? [];
		return { notes: all.slice(0, NOTES), total: all.length };
	});

/**
 * Their exact words around a citation: the statement at that moment (or the one that best backs the
 * answer's sentence), with the one before and the one after.
 */
export const getPassage = createServerFn({ method: "GET" })
	.validator(
		z.object({
			id,
			t: z.string().max(12).nullish(),
			q: z.string().max(600).optional(),
		}),
	)
	.handler(async ({ data }): Promise<Passage | null> => {
		const coach = await coachOf(await me());
		const list = coach?.ofText(data.id) ?? [];
		if (!coach || !list.length) return null;
		const at = (s: Said) => (isTime(s.place) ? toSeconds(s.place) : null);
		let focus = -1;
		let exact = false;
		if (data.t && isTime(data.t)) {
			const want = toSeconds(data.t);
			let gap = Number.POSITIVE_INFINITY;
			list.forEach((s, i) => {
				const d = Math.abs((at(s) ?? Number.POSITIVE_INFINITY) - want);
				if (d < gap) [gap, focus] = [d, i];
			});
			// further than a minute, it is another moment of the video
			if (gap > 60) focus = -1;
			exact = gap <= 1;
		} else if (data.q) {
			let top = 2;
			list.forEach((s, i) => {
				const n = score(`${s.says} ${s.quote}`, data.q ?? "");
				if (n > top) [top, focus] = [n, i];
			});
		}
		const from = Math.max(0, focus - 1);
		return {
			at:
				!data.t && focus >= 0 && at(list[focus]) !== null
					? list[focus].place
					: null,
			matched: focus >= 0,
			exact,
			language: list[0].language,
			summary: coach.summaryOf(data.id),
			blocks: list.slice(from, from + 3).map((s, i) => ({
				place: s.place,
				text: s.quote,
				focus: from + i === focus,
			})),
		};
	});

/** The plain plans to start from, made for the days, the equipment and the time they answered. */
export const getStart = createServerFn({ method: "GET" }).handler(async () => {
	const answers = startAnswers((await me()).answers);
	return {
		plans: startingPlans(answers),
		unknown: unknownRefusals(answers.excluded),
	};
});
