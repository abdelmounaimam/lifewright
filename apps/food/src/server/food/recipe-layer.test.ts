// Each owner's layer over the recipe book, through the real FoodService on PGlite: what they
// keep or drops, their own recipes (saved, corrected, deleted, restored, logged), changes to a portion,
// suggestions, a batch undone and restored, and that none of it is seen by another owner.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { FoodService, SaveRecipeInput } from "#/food/contract";

import type { Db } from "./me";
import { closeDb, NOW, openDb, serviceFor, TODAY } from "./test-kit";
import * as v from "./validate";

after(closeDb);

const YASSA = "poulet-yassa";
const CHICKEN = "ciqual:36017";
const TURKEY = "ciqual:36304";
const RICE = "ciqual:9100";
const OIL = "ciqual:17270";

let db: Db;
before(async () => {
	db = await openDb();
});
const svcFor = (owner: string, now = NOW): FoodService =>
	serviceFor(db, owner, { now: () => now });
const rejectsWith = (p: Promise<unknown>, code: string) =>
	assert.rejects(p, (err: Error & { code?: string }) => {
		assert.equal(err.name, "FoodError", err.message);
		assert.equal(err.code, code);
		return true;
	});

const TAJINE: SaveRecipeInput = {
	name: "Tajine de dinde",
	description: "  ",
	meals: ["dinner"],
	servings: 2,
	ingredients: [
		{ foodId: TURKEY, quantity: 400, unit: "g", label: "Dinde" },
		{ foodId: RICE, quantity: 120, unit: "g" },
	],
	extras: ["Cumin"],
	methods: [
		{
			id: "cocotte",
			label: "En cocotte",
			equipment: ["pot"],
			prepMinutes: 10,
			cookMinutes: 40,
			steps: ["Saisir.", "Mijoter."],
		},
	],
	protein: "turkey",
	vegetarian: false,
	box: true,
};

describe("their word on a recipe", () => {
	test("keep, drop, back to nothing; on the card, the view and the suggestions", async () => {
		const svc = svcFor("l-rate");
		assert.equal((await svc.recipe(YASSA)).rating, null);
		assert.equal(
			(await svc.rateRecipe({ recipeId: YASSA, rating: "keep" })).rating,
			"keep",
		);
		assert.equal((await svc.recipe(YASSA)).rating, "keep");
		await svc.rateRecipe({ recipeId: YASSA, rating: "drop" });
		const card = (await svc.recipes()).find((c) => c.id === YASSA);
		assert.equal(card?.rating, "drop");
		const all = async () => {
			const out: string[] = [];
			for (let more = true; more;) {
				const s = await svc.suggestRecipes({
					meal: "dinner",
					exclude: out,
					limit: 6,
				});
				out.push(...s.picks.map((p) => p.card.id));
				more = s.more;
			}
			return out;
		};
		assert.ok(!(await all()).includes(YASSA));
		await svc.rateRecipe({ recipeId: YASSA, rating: null });
		assert.ok((await all()).includes(YASSA));
		await rejectsWith(
			svc.rateRecipe({ recipeId: "nothing", rating: "keep" }),
			"not_found",
		);
	});
});

describe("their own recipes", () => {
	test("saved: first in the list, computed, cookable, logged like the book's", async () => {
		const svc = svcFor("l-own");
		const r = await svc.saveRecipe(TAJINE);
		assert.match(r.id, /^my-/);
		assert.equal(r.own, true);
		assert.equal(r.description, null);
		assert.deepEqual(r.tags, ["box"]);
		assert.equal(r.minutes, 50);
		assert.ok(r.perServing.kcal > 350 && r.perServing.protein > 40);
		const list = await svc.recipes();
		assert.equal(list[0]?.id, r.id);
		assert.ok(list.slice(1).every((c) => !c.own));
		const lines = await svc.logRecipe({
			recipeId: r.id,
			day: TODAY,
			meal: "dinner",
		});
		assert.deepEqual(
			lines.map((l) => [l.foodId, l.quantity, l.recipeId]),
			[
				[TURKEY, 200, r.id],
				[RICE, 60, r.id],
			],
		);
		assert.equal((await svc.recipe(r.id)).lastLogged, TODAY);
	});

	test("corrected in place, deleted, restored; its logged lines stay", async () => {
		const svc = svcFor("l-edit");
		const { id } = await svc.saveRecipe(TAJINE);
		await svc.logRecipe({ recipeId: id, day: TODAY, meal: "dinner" });
		const next = await svc.saveRecipe({
			...TAJINE,
			id,
			name: "Tajine léger",
			methods: TAJINE.methods.map((m) => ({ ...m, equipment: [] })),
		});
		assert.equal(next.id, id);
		assert.equal(next.name, "Tajine léger");
		assert.deepEqual(next.tags, ["box", "no_cook"]);
		await svc.deleteRecipe(id);
		assert.ok(!(await svc.recipes()).some((c) => c.own));
		await rejectsWith(svc.recipe(id), "not_found");
		await rejectsWith(svc.deleteRecipe(id), "not_found");
		await rejectsWith(svc.saveRecipe({ ...TAJINE, id }), "not_found");
		assert.equal((await svc.day(TODAY)).entryCount, 2);
		// too late to undo
		const late = svcFor("l-edit", new Date(NOW.getTime() + 25 * 3600_000));
		await rejectsWith(late.restoreRecipe(id), "not_found");
		assert.equal((await svc.restoreRecipe(id)).name, "Tajine léger");
	});

	test("the book never changes, and a recipe needs real foods and steps", async () => {
		const svc = svcFor("l-bad");
		await rejectsWith(svc.saveRecipe({ ...TAJINE, id: YASSA }), "not_found");
		await rejectsWith(svc.deleteRecipe(YASSA), "not_found");
		await rejectsWith(
			svc.saveRecipe({
				...TAJINE,
				ingredients: [{ foodId: "ciqual:99999999", quantity: 1, unit: "g" }],
			}),
			"not_found",
		);
		const line = TAJINE.ingredients[0] as SaveRecipeInput["ingredients"][0];
		for (const bad of [
			{ name: " " },
			{ meals: [] },
			{ servings: 0 },
			{ ingredients: [] },
			{ ingredients: [line, line] },
			{ ingredients: [{ ...line, quantity: 0 }] },
			{ methods: [] },
			{ methods: TAJINE.methods.map((m) => ({ ...m, steps: [" "] })) },
			{ methods: TAJINE.methods.map((m) => ({ ...m, cookMinutes: 999 })) },
		])
			await rejectsWith(svc.saveRecipe({ ...TAJINE, ...bad }), "invalid");
		assert.ok(!(await svc.recipes()).some((c) => c.own));
	});

	test("a food of theirs, removed since, stays in their recipe", async () => {
		const svc = svcFor("l-food");
		const skyr = await svc.saveFood({
			name: "Skyr maison",
			basis: "100g",
			per100: { kcal: 60, protein: 11, carbs: 4, fat: 0 },
		});
		const { id } = await svc.saveRecipe({
			...TAJINE,
			ingredients: [{ foodId: skyr.id, quantity: 300, unit: "g" }],
		});
		await svc.deleteFood(skyr.id);
		assert.equal(Math.round((await svc.recipe(id)).perServing.kcal), 90);
		assert.equal(
			(await svc.logRecipe({ recipeId: id, day: TODAY, meal: "lunch" })).length,
			1,
		);
	});
});

describe("a portion with changes", () => {
	test("another weight, left out, added: for the portions logged", async () => {
		const svc = svcFor("l-changes");
		const lines = await svc.logRecipe({
			recipeId: YASSA,
			methodId: "pan",
			day: TODAY,
			meal: "lunch",
			portions: 1,
			changes: [
				{ foodId: RICE, quantity: 100, unit: "g" },
				{ foodId: OIL, quantity: 0, unit: "g" },
				{ foodId: CHICKEN, quantity: 0, unit: "g" },
				{ foodId: TURKEY, quantity: 200, unit: "g" },
			],
		});
		const by = new Map(lines.map((l) => [l.foodId, l.quantity]));
		assert.equal(by.get(RICE), 100);
		assert.equal(by.get(TURKEY), 200);
		assert.ok(!by.has(OIL) && !by.has(CHICKEN));
		assert.equal(by.get("ciqual:20009"), 120);
		assert.equal(new Set(lines.map((l) => l.batchId)).size, 1);
	});

	test("a batch undone gives its ids, and they come back", async () => {
		const svc = svcFor("l-undo");
		const lines = await svc.logRecipe({
			recipeId: YASSA,
			day: TODAY,
			meal: "lunch",
		});
		const { ids } = await svc.deleteBatch(lines[0]?.batchId ?? "");
		assert.deepEqual(ids.sort(), lines.map((l) => l.id).sort());
		assert.equal((await svc.day(TODAY)).entryCount, 0);
		await svc.restoreEntries(ids);
		assert.equal((await svc.day(TODAY)).entryCount, lines.length);
	});
});

describe("suggestions from their own day", () => {
	test("the next empty meal, its share of what is left, within their kitchen", async () => {
		const svc = svcFor("l-suggest");
		await svc.updateSettings({ equipment: ["pan", "pot", "microwave"] });
		const lunch = await svc.suggestRecipes();
		assert.equal(lunch.day, TODAY);
		assert.equal(lunch.meal, "lunch");
		assert.equal(lunch.picks.length, 3);
		assert.ok(lunch.picks.every((p) => p.card.canCook));
		await svc.quickAdd({ day: TODAY, meal: "lunch", kcal: 900, protein: 60 });
		const next = await svc.suggestRecipes();
		// after lunch it is dinner, not the snack
		assert.equal(next.meal, "dinner");
		const dinner = await svc.suggestRecipes({ meal: "dinner" });
		assert.deepEqual(next, dinner);
		// 1,200 left, held to one and a half times dinner's usual share
		assert.equal(Math.round(dinner.budget.kcal ?? 0), 945);
		// tomorrow has its whole target and starts at breakfast
		const tomorrow = await svc.suggestRecipes({ day: "2026-11-22" });
		assert.equal(tomorrow.meal, "breakfast");
		assert.equal(Math.round(tomorrow.budget.kcal ?? 0), 525);
	});
});

test("two owners: neither sees the other's ratings, recipes or meals", async () => {
	const a = svcFor("l-a");
	const b = svcFor("l-b");
	const { id } = await a.saveRecipe(TAJINE);
	await a.rateRecipe({ recipeId: YASSA, rating: "drop" });
	await a.logRecipe({ recipeId: YASSA, day: TODAY, meal: "lunch" });
	const cards = await b.recipes();
	assert.ok(!cards.some((c) => c.own || c.rating || c.lastLogged));
	for (const p of [
		b.recipe(id),
		b.deleteRecipe(id),
		b.restoreRecipe(id),
		b.saveRecipe({ ...TAJINE, id }),
		b.rateRecipe({ recipeId: id, rating: "keep" }),
		b.logRecipe({ recipeId: id, day: TODAY, meal: "lunch" }),
	])
		await rejectsWith(p, "not_found");
	assert.equal((await a.recipe(id)).name, TAJINE.name);
	// a food that is only the other's cannot go in a recipe
	const food = await b.saveFood({
		name: "À B",
		basis: "100g",
		per100: { kcal: 100, protein: 10, carbs: 5, fat: 4 },
	});
	await rejectsWith(
		a.saveRecipe({
			...TAJINE,
			name: "Autre",
			ingredients: [{ foodId: food.id, quantity: 100, unit: "g" }],
		}),
		"not_found",
	);
});

test("the screens' inputs: bounds and unknown values are refused", () => {
	assert.ok(v.saveRecipeInput.safeParse(TAJINE).success);
	assert.ok(v.suggestRecipesInput.safeParse(undefined).success);
	for (const bad of [
		{ meal: "brunch" },
		{ limit: 50 },
		{ maxMinutes: -1 },
		{ have: [""] },
	])
		assert.ok(!v.suggestRecipesInput.safeParse(bad).success);
	assert.ok(
		!v.rateRecipeInput.safeParse({ recipeId: YASSA, rating: "love" }).success,
	);
	assert.ok(
		!v.saveRecipeInput.safeParse({ ...TAJINE, protein: "pork" }).success,
	);
});
