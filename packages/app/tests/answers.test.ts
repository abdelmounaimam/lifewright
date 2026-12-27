// What someone says last wins, whether they said it in the app or to their assistant (src/server/answers.ts).

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Answers } from "@lifewright/core/module";
import { and, eq } from "drizzle-orm";

import { DATABASES, exampleApp, MODULE, notes, PROFILE } from "./example";

const QUESTIONS = [
	...MODULE.questions,
	{ id: "place", ask: "Where?", why: "It is shown.", type: "text" },
];

/** An app that lets them change an answer: its own value is a note, and wins over the answer. */
function start(answers: Answers, options: { fails?: boolean } = {}) {
	const alex = {
		...PROFILE.people.alex,
		modules: { example: answers },
	};
	const told: Answers[] = [];
	const app = exampleApp({
		module: { ...MODULE, questions: QUESTIONS },
		profile: { ...PROFILE, people: { alex } },
		onAnswersChanged: async (me, was) => {
			told.push(was);
			for (const id of Object.keys(was))
				await me.db
					.update(notes)
					.set({ body: String(me.answers[id]) })
					.where(and(eq(notes.owner, me.owner), eq(notes.id, id)));
			if (options.fails) throw new Error("no");
		},
	});
	type Me = Awaited<ReturnType<typeof app.as>>;
	const set = async (me: Me, id: string, body: string) => {
		await me.db
			.insert(notes)
			.values({ id, body, owner: me.owner, day: me.today })
			.onConflictDoUpdate({ target: notes.id, set: { body } });
	};
	const shown = async (id: string) => {
		const me = await app.as("alex");
		const [row] = await me.db.select().from(notes).where(eq(notes.id, id));
		return row?.body ?? me.answers[id];
	};
	return {
		app,
		told,
		shown,
		set: async (id: string, body: string) =>
			set(await app.as("alex"), id, body),
	};
}

for (const { where, on } of DATABASES)
	test(`the latest word wins, wherever it was said (${where})`, async (t) => {
		await on({}, async () => {
			const first = start({ goal: 5, place: "Lyon" });
			assert.equal(await first.shown("goal"), 5);
			assert.deepEqual(first.told, [], "the first time is no change");
			await first.set("goal", "8");
			await first.set("place", "Lyon 3");

			// a start with the same answers takes nothing from what they changed in the app
			const again = start({ place: "Lyon", goal: 5 });
			assert.equal(await again.shown("goal"), "8");
			assert.deepEqual(again.told, []);

			// "I moved": said to the assistant, after what the app has
			const moved = start({ goal: 5, place: "Villeurbanne" });
			assert.equal(await moved.shown("place"), "Villeurbanne");
			assert.equal(await moved.shown("goal"), "8", "not said again: it stays");
			assert.deepEqual(moved.told, [{ place: "Lyon" }], "once");

			// then in the app again
			await moved.set("place", "Bron");
			const later = start({ goal: 5, place: "Villeurbanne" });
			assert.equal(await later.shown("place"), "Bron");

			// "I don't know any more" is an answer too; one that fits nothing says nothing
			const unsure = start({ goal: 900 });
			await unsure.app.as("alex");
			assert.deepEqual(unsure.told, [{ place: "Villeurbanne" }]);
		})();
		t.diagnostic(where);
	});

test("a hand over that fails leaves the app open, and is tried at the next start", async (t) => {
	t.mock.method(console, "error", () => {});
	const { on } = DATABASES[0];
	await on({}, async () => {
		const first = start({ goal: 5 });
		await first.shown("goal");
		await first.set("goal", "8");
		const failing = start({ goal: 6 }, { fails: true });
		assert.equal(await failing.shown("goal"), "8", "nothing half done");
		const next = start({ goal: 6 });
		assert.equal(await next.shown("goal"), "6");
	})();
});
