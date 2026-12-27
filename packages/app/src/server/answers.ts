// The latest word wins. Someone answers a question at setup, changes it in the app, then tells the assistant
// something else: what they said last counts, wherever they said it. An app that lets them change an answer
// keeps its own value over the profile's, so a new answer in the profile would be ignored in silence.
//
// The app remembers here the answers it knew. At its next start, those that changed since are handed to it
// (`onAnswersChanged`), once. An answer that did not change is never handed over: what was changed in the app
// stays. The very first time there is nothing to compare with: the answers are only remembered.

import {
	type Answers,
	givenAnswers,
	type Module,
} from "@lifewright/core/module";
import type { Db, Schema } from "@lifewright/platform/db";
import type { AppMetaTable } from "@lifewright/platform/db/schema";
import { eq } from "drizzle-orm";

export const answersKey = (owner: string) => `answers:${owner}`;

const same = (a: unknown, b: unknown) =>
	JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Calls `tell` in one transaction with what is remembered: all of it, or nothing and again at the next start. */
export async function handOver<S extends Schema>(o: {
	db: Db<S>;
	appMeta: AppMetaTable;
	owner: string;
	module: Module;
	/** as the profile has them */
	answers: Answers;
	/** the ids of the questions whose answer changed, each with what it was */
	tell: (tx: Db<S>, was: Answers) => Promise<unknown>;
}) {
	const key = answersKey(o.owner);
	const its = eq(o.appMeta.key, key);
	const now = givenAnswers(o.module, o.answers);
	await o.db.transaction(async (tx) => {
		const t = tx as unknown as Db<S>;
		// two servers may start together: the second waits here, then finds nothing new
		await t
			.insert(o.appMeta)
			.values({ key, value: now })
			.onConflictDoNothing({ target: o.appMeta.key });
		const [row] = await t
			.select({ value: o.appMeta.value })
			.from(o.appMeta)
			.where(its)
			.for("update");
		const before = (row?.value ?? {}) as Answers;
		const was = Object.fromEntries(
			Object.keys(now)
				.filter((id) => !same(before[id], now[id]))
				.map((id) => [id, before[id] ?? null]),
		);
		if (!Object.keys(was).length) return;
		await o.tell(t, was);
		await t
			.update(o.appMeta)
			.set({ value: { ...before, ...now }, updatedAt: new Date() })
			.where(its);
	});
}
