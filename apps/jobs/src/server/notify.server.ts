// One notification, off until they turn it on: something waits for them, and its day is near. Never an
// offer, never a company to chase.

import { addDays, hourIn } from "@lifewright/app/dates";
import type { Job, JobContext, NotificationKind } from "@lifewright/app/server";

import type { tables } from "#/db/schema";
import type { Waiting } from "#/jobs/contract";

import { jobsOf } from "./jobs.server";

export const WAITING = {
	id: "waiting",
	label: "Something waits for you",
	detail: "In the morning, when a company expects something by tomorrow",
	defaultOn: false,
} as const satisfies NotificationKind;

const FROM_HOUR = 9;
const TO_HOUR = 20;

/** What to say today, or null: only what has a day, until the day after it. */
export function messageFor(
	waiting: readonly Waiting[],
	today: string,
): { title: string; body: string } | null {
	const near = waiting.filter(
		(w) =>
			w.kind === "answer" &&
			w.until !== null &&
			w.until <= addDays(today, 1) &&
			w.until >= addDays(today, -1),
	);
	const [first] = near;
	if (!first) return null;
	const when =
		first.until === today
			? "today"
			: (first.until ?? today) > today
				? "tomorrow"
				: "since yesterday";
	return {
		title: `${first.company} waits for you, ${when}`,
		body:
			near.length > 1
				? `${first.what}. ${near.length - 1} more in the app.`
				: first.what,
	};
}

export const waitingJob: Job<JobContext<typeof tables>> = {
	name: "what waits",
	everyMinutes: 15,
	async run({ owners, as, notify }) {
		for (const owner of owners()) {
			const me = await as(owner);
			const hour = hourIn(me.timeZone);
			if (hour < FROM_HOUR || hour >= TO_HOUR) continue;
			const { waiting, today } = await jobsOf(me).today();
			const message = messageFor(waiting, today);
			if (message)
				await notify(owner, WAITING.id, {
					...message,
					url: "/",
					tag: WAITING.id,
				});
		}
	},
};
