// What the server does for the log on its own (the frame's background jobs): every 5 minutes the due
// notifications (notify.server.ts), every hour the log lines, saved meals and custom foods deleted more than a
// week ago (past the 24 h Undo) are removed for good. Two instances are safe: the frame claims a
// notification in the database before it is sent, and a purge done twice removes nothing the second time.

import type { Job, JobContext } from "@lifewright/app/server";

import type { tables } from "#/db/schema";
import { server } from "#/server/app.server";

import {
	pruneDeletedEntries,
	pruneDeletedFoods,
	pruneDeletedMeals,
} from "./core.server";
import { notifyPerson } from "./notify.server";
import { foodOf } from "./service.server";

type Context = JobContext<typeof tables>;

const wants = async (owner: string, kind: string) =>
	(await server.notifications.choices(owner)).some(
		(c) => c.id === kind && c.on,
	);

export const notifications: Job<Context> = {
	name: "reminder and weekly summary",
	everyMinutes: 5,
	async run({ owners, as, notify }) {
		for (const owner of owners()) {
			try {
				const me = await as(owner);
				const kind = await notifyPerson(me, {
					service: foodOf(me),
					send: notify,
					wants,
				});
				if (kind) console.log(`[food] ${owner}: ${kind}`);
			} catch (err) {
				console.error(`[food] notify ${owner}`, err);
			}
		}
	},
};

export const purge: Job<Context> = {
	name: "removal of what was deleted a week ago",
	everyMinutes: 60,
	async run() {
		const db = await server.getDb();
		await pruneDeletedEntries(db);
		await pruneDeletedMeals(db);
		// after the meals: a food is kept while a saved meal (even a deleted one) still names it
		await pruneDeletedFoods(db);
	},
};
