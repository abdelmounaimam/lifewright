// Two people on one server: everything it keeps or sends for one of them stays theirs. Reads and writes of
// the log, the views, the export, the notifications, the starting settings, and the tools of the
// connector. (Whose device a notification goes to, and whose token a call carries: the frame's tests.)

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { connectTools } from "@lifewright/app/testing";

import type { FoodService } from "#/food/contract";
import { server } from "#/server/app.server";

import { logCsv, weightsCsv } from "./export.server";
import type { Db, Me } from "./me";
import { notifyPerson } from "./notify.server";
import { ROBIN, ROBIN_ANSWERS } from "./robin";
import { closeDb, openDb, serviceFor } from "./test-kit";

const A = "alice";
const B = "bob";
// Sunday 22 Nov 2026, 19:10 where they are: the weekly summary's window
const SUNDAY = new Date("2026-11-22T18:10:00Z");
const TODAY = "2026-11-22";
const CHICKEN = "ciqual:36017";
const BANANA = "ciqual:13005";

const ME: Record<string, Me> = {
	[A]: { ...ROBIN, owner: A, answers: ROBIN_ANSWERS } as Me,
	[B]: { ...ROBIN, owner: B, answers: {} } as Me,
};
let db: Db;
const serviceOf = (owner: string): FoodService =>
	serviceFor(db, owner, { me: ME[owner], now: () => SUNDAY });

before(async () => {
	// the tools read the process's product source: the recorded one, never the network
	process.env.FOOD_SOURCE = "mock";
	db = await openDb();
});
after(closeDb);

describe("two people on one server", () => {
	test("reads and writes stay with their owner (day, foods, recents, progress, weights, export)", async () => {
		const alice = serviceOf(A);
		const bob = serviceOf(B);
		await alice.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 250,
			unit: "g",
		});
		const secret = await alice.saveFood({
			name: "Alice secret granola",
			basis: "100g",
			per100: { kcal: 450, protein: 10, carbs: 60, fat: 18 },
		});
		await alice.logWeight({ day: TODAY, kg: 72.3 });
		await bob.logFood({
			day: TODAY,
			meal: "breakfast",
			foodId: BANANA,
			quantity: 120,
			unit: "g",
		});

		const lines = (await bob.day(TODAY)).meals.flatMap((m) => m.entries);
		assert.deepEqual(
			lines.map((l) => l.foodId),
			[BANANA],
		);
		assert.ok(!JSON.stringify(await bob.foods()).includes("Alice secret"));
		assert.ok(
			!JSON.stringify(
				await bob.search({ query: "secret granola", remote: false }),
			).includes(secret.id),
		);
		await assert.rejects(bob.food(secret.id), { name: "FoodError" });
		await assert.rejects(bob.deleteFood(secret.id), { name: "FoodError" });
		assert.ok(!JSON.stringify(await bob.recents({})).includes(CHICKEN));
		const bobWeek = await bob.progress({ days: 7, to: TODAY });
		assert.ok(bobWeek.points.every((p) => p.weightKg == null));

		// the CSV export: their lines and weigh-ins only
		assert.ok(!(await logCsv(db, B)).includes("Chicken"));
		assert.ok((await logCsv(db, A)).includes("Chicken"));
		assert.ok(!(await weightsCsv(db, B)).includes("72.3"));
		assert.ok((await weightsCsv(db, A)).includes("72.3"));
	});

	test("their own recipes, words on the book and settings are theirs", async () => {
		const alice = serviceOf(A);
		const bob = serviceOf(B);
		const mine = await alice.saveRecipe({
			name: "Alice secret stew",
			meals: ["dinner"],
			servings: 2,
			ingredients: [{ foodId: CHICKEN, quantity: 400, unit: "g" }],
			extras: [],
			methods: [
				{
					id: "pot",
					label: "In a pot",
					equipment: ["pot"],
					prepMinutes: 10,
					cookMinutes: 30,
					steps: ["Simmer it."],
				},
			],
			protein: "chicken",
			vegetarian: false,
			box: true,
		});
		await assert.rejects(bob.recipe(mine.id), { name: "FoodError" });
		await assert.rejects(bob.deleteRecipe(mine.id), { name: "FoodError" });
		assert.ok(!(await bob.recipes()).some((r) => r.id === mine.id));
		const book = (await bob.recipes())[0];
		assert.ok(book);
		await alice.rateRecipe({ recipeId: book.id, rating: "drop" });
		assert.equal(
			(await bob.recipes()).find((r) => r.id === book.id)?.rating ?? null,
			null,
		);

		// each starts from their own answers, and a change moves one of them only
		assert.equal((await alice.settings()).targets.kcal, 2100);
		assert.equal((await bob.settings()).targets.kcal, null);
		await alice.updateSettings({ targets: { kcal: 2000 } });
		assert.equal((await alice.day(TODAY)).targets.kcal, 2000);
		assert.equal((await bob.day(TODAY)).targets.kcal, null);
	});

	test("each gets their own Sunday summary", async () => {
		// alice eats a lot this week, bob a little: their sentences differ
		for (const day of ["2026-11-19", "2026-11-20", "2026-11-21"])
			await serviceOf(A).logFood({
				day,
				meal: "dinner",
				foodId: CHICKEN,
				quantity: 600,
				unit: "g",
			});
		const sent: Record<string, string> = {};
		for (const owner of [A, B])
			await notifyPerson(
				{ db, owner, timeZone: ROBIN.timeZone },
				{
					now: () => SUNDAY,
					service: serviceOf(owner),
					wants: async () => true,
					send: async (to, _kind, message) => {
						sent[to] = message.body;
						return 1;
					},
				},
			);
		const own = async (o: string) =>
			(await serviceOf(o).progress({ days: 7, to: TODAY })).summary;
		assert.equal(sent[A], await own(A));
		assert.equal(sent[B], await own(B));
		assert.notEqual(sent[A], sent[B]);
	});

	test("the tools act for the person of the token only", async () => {
		const a = await connectTools(server, A);
		let id = "";
		try {
			const r = await a.call("log_food", {
				items: [{ query: "chicken breast", quantity: 200, unit: "g" }],
				meal: "snack",
			});
			assert.equal(r.error, false, r.out[0]);
			const out = JSON.parse(r.out[1] ?? "null");
			assert.equal(out?.status, "logged", r.out.join("\n"));
			id = out.logged[0].id;
			const mine = await a.call("get_day");
			assert.match(mine.out.join("\n"), /chicken/i);
		} finally {
			await a.close();
		}
		const b = await connectTools(server, B);
		try {
			const day = await b.call("get_day");
			assert.equal(day.error, false);
			assert.ok(!day.out.join("\n").includes(id));
			const snack = JSON.parse(day.out[1] ?? "{}").meals?.find(
				(m: { id: string }) => m.id === "snack",
			);
			assert.equal(snack?.entries?.length ?? 0, 0);
			const edit = await b.call("edit_entry", { entry_id: id, delete: true });
			assert.equal(edit.error, true);
		} finally {
			await b.close();
		}
		// still there for alice
		assert.equal((await serviceOf(A).entry(id)).deleted ?? false, false);
	});
});
