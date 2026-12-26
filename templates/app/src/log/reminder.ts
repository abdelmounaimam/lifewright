// A reminder in the evening, when nothing was written that day. The person turns it off in Settings;
// the frame sends at most one notification a day to each of them. Remove this file, and its two lines
// in src/server/app.server.ts, when the app has nothing to remind of.

import { hourIn } from "@lifewright/app/dates";
import type { Job, JobContext } from "@lifewright/app/server";

import type { tables } from "#/db/schema";

import { logOf } from "./log.server";

const FROM_HOUR = 20;

export const EVENING_REMINDER = {
	id: "evening_reminder",
	label: "Evening reminder",
	detail: "When nothing is written yet that day",
};

export const reminder: Job<JobContext<typeof tables>> = {
	name: "evening reminder",
	everyMinutes: 10,
	async run({ owners, as, notify }) {
		for (const owner of owners()) {
			const me = await as(owner);
			if (hourIn(me.timeZone) < FROM_HOUR) continue;
			const { entries } = await logOf(me).read();
			if (entries.some((e) => e.day === me.today)) continue;
			await notify(owner, EVENING_REMINDER.id, {
				title: "Nothing written today",
				body: "One line is enough.",
				url: "/",
				tag: EVENING_REMINDER.id,
			});
		}
	},
};
