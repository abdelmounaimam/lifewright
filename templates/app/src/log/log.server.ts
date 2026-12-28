// Everything the app can do, for one person: the screen and the assistant's tools both call this and nothing
// else, so they can never disagree. It gets a Caller (whose rows, the database, what day it is for
// them) and every query names the owner.

import { randomUUID } from "node:crypto";

import type { Answers, Caller } from "@lifewright/app/server";
import { and, desc, eq, isNull } from "drizzle-orm";

import { entries, settings, type tables } from "#/db/schema";

import {
	type Entry,
	goalSchema,
	type Log,
	type NewEntry,
	newEntrySchema,
} from "./contract";

const SHOWN = 100;
const shown = { id: entries.id, day: entries.day, body: entries.body };

export function logOf(me: Caller<typeof tables>) {
	const { db, owner, today } = me;
	const mine = (id: string) =>
		and(eq(entries.id, id), eq(entries.owner, owner));

	/** Marks an entry removed, or brings it back. Null: no such entry for this person. */
	async function setRemoved(
		id: string,
		at: Date | null,
	): Promise<Entry | null> {
		const [entry] = await db
			.update(entries)
			.set({ removedAt: at })
			.where(mine(id))
			.returning(shown);
		return entry ?? null;
	}

	return {
		async read(): Promise<Log> {
			const [chosen] = await db
				.select({ goal: settings.goal })
				.from(settings)
				.where(eq(settings.owner, owner));
			// their choice in Settings, else what they answered at setup, else one line
			const goal =
				chosen?.goal ?? goalSchema.catch(1).parse(me.answers.linesPerDay);
			return {
				today,
				goal,
				entries: await db
					.select(shown)
					.from(entries)
					.where(and(eq(entries.owner, owner), isNull(entries.removedAt)))
					.orderBy(desc(entries.day), desc(entries.createdAt))
					.limit(SHOWN),
			};
		},

		async add(input: NewEntry): Promise<Entry> {
			const { body, day = today } = newEntrySchema.parse(input);
			const entry = { id: randomUUID(), day, body };
			await db.insert(entries).values({ ...entry, owner });
			return entry;
		},

		remove: (id: string) => setRemoved(id, new Date()),
		restore: (id: string) => setRemoved(id, null),

		async setGoal(goal: number) {
			await db
				.insert(settings)
				.values({ owner, goal })
				.onConflictDoUpdate({ target: settings.owner, set: { goal } });
		},

		/** They told their assistant something else: their choice in Settings was the word before. */
		async answersChanged(was: Answers) {
			if ("linesPerDay" in was)
				await db.delete(settings).where(eq(settings.owner, owner));
		},
	};
}
