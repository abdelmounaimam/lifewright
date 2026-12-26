// The recipe book through the real FoodService, at a fixed instant: cards and views per owner, logging a recipe as ordinary lines in one
// batch, the recipe id kept through copy, move, delete and restore, the equipment setting, two owners.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import { foodServings, foodSettings } from "#/db/schema";
import type {
	Equipment,
	FoodService,
	Recipe,
	RecipeMethod,
} from "#/food/contract";
import { bookFor } from "#/food/recipes/book";

import { readSettings } from "./core.server";
import { type Db, startSettings } from "./me";
import { closeDb, NOW, openDb, serviceFor, TODAY } from "./test-kit";
import * as v from "./validate";

after(closeDb);

const RECIPES = bookFor("fr");
const START = startSettings({});
const ALL: Equipment[] = ["pan", "pot", "microwave", "oven", "air_fryer"];
const SMALL: Equipment[] = ["pan", "pot", "microwave"];
const YASSA = "poulet-yassa";

let db: Db;
before(async () => {
	db = await openDb();
});

const svcFor = (owner: string, recipes?: readonly Recipe[]): FoodService =>
	serviceFor(db, owner, { recipes });

const rejectsWith = (p: Promise<unknown>, code: string) =>
	assert.rejects(p, (err: Error & { code?: string }) => {
		assert.equal(err.name, "FoodError");
		assert.equal(err.code, code);
		return true;
	});

const recipe = (id: string): Recipe => {
	const r = RECIPES.find((x) => x.id === id);
	assert.ok(r, id);
	return r;
};
const methodOf = (r: Recipe, id: string): RecipeMethod => {
	const m = r.methods.find((x) => x.id === id);
	assert.ok(m, id);
	return m;
};
const near = (a: number, b: number, eps = 1e-6) =>
	assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

describe("the book for one owner", () => {
	test("recipes(): the whole book in book order, cookable with the default kitchen", async () => {
		const cards = await svcFor("r-reader").recipes();
		assert.deepEqual(
			cards.map((c) => c.id),
			RECIPES.map((r) => r.id),
		);
		assert.ok(cards.every((c) => c.canCook));
		const yassa = cards.find((c) => c.id === YASSA);
		assert.ok(yassa);
		assert.equal(yassa.methodId, "pan");
		assert.equal(yassa.minutes, 50);
		assert.deepEqual(yassa.equipment, ["pan", "pot"]);
		assert.equal(Math.round(yassa.perServing.kcal), 763);
		assert.equal(yassa.description, recipe(YASSA).description);
	});

	test("recipe(id): every method with its lines, and the oven method without oil", async () => {
		const view = await svcFor("r-reader").recipe(YASSA);
		assert.deepEqual(
			view.methods.map((m) => [m.id, m.lines.length, m.canCook]),
			[
				["pan", 7, true],
				["oven", 6, true],
			],
		);
		const [pan, oven] = view.methods;
		assert.ok(pan && oven);
		assert.ok(!oven.lines.some((l) => l.ingredient.foodId === "ciqual:17270"));
		near(pan.totals.kcal - oven.totals.kcal, 0.15 * 899);
		assert.equal(pan.lines[0]?.food.id, "ciqual:36017");
		assert.equal(pan.lines[0]?.food.origin, "ciqual");
		assert.deepEqual(view.extras, recipe(YASSA).extras);
		await rejectsWith(
			svcFor("r-reader").recipe("pas-une-recette"),
			"not_found",
		);
	});

	test("a recipe whose food cannot be loaded is left out, not_found when asked or logged", async () => {
		const broken: Recipe = {
			...recipe("seigle-saumon-fume"),
			id: "tartines-perdues",
			ingredients: [
				...recipe("seigle-saumon-fume").ingredients,
				{ foodId: "ciqual:99999999", quantity: 10, unit: "g" },
			],
		};
		const svc = svcFor("r-broken", [...RECIPES, broken]);
		assert.deepEqual(
			(await svc.recipes()).map((c) => c.id),
			RECIPES.map((r) => r.id),
		);
		await rejectsWith(svc.recipe("tartines-perdues"), "not_found");
		await rejectsWith(
			svc.logRecipe({
				recipeId: "tartines-perdues",
				day: TODAY,
				meal: "breakfast",
			}),
			"not_found",
		);
	});
});

describe("logging a recipe", () => {
	test("one ordinary line per ingredient, in order, one batch, the recipe id kept", async () => {
		const svc = svcFor("r-log");
		const lines = await svc.logRecipe({
			recipeId: YASSA,
			day: TODAY,
			meal: "lunch",
		});
		const r = recipe(YASSA);
		assert.deepEqual(
			lines.map((e) => [e.foodId, e.quantity, e.unit]),
			r.ingredients.map((i) => [i.foodId, i.quantity / 2, "g"]),
		);
		const batch = lines[0]?.batchId;
		assert.ok(batch);
		for (const e of lines) {
			assert.equal(e.batchId, batch);
			assert.equal(e.recipeId, YASSA);
			assert.equal(e.savedMealId, null);
			assert.equal(e.day, TODAY);
			assert.equal(e.meal, "lunch");
			assert.equal(e.source, "ciqual");
		}
		const times = lines.map((e) => e.createdAt);
		assert.deepEqual([...times].sort(), times);
		assert.equal(new Set(times).size, times.length);
		// the entry name is the food's, not the recipe's label
		assert.equal(lines[0]?.name, "Poulet, filet sans peau cru");
		// one portion is the card's per serving
		const card = (await svc.recipes()).find((c) => c.id === YASSA);
		const day = await svc.day(TODAY);
		near(day.totals.kcal, card?.perServing.kcal ?? 0);
		near(day.totals.protein, card?.perServing.protein ?? 0);
		// read back from the database, the same
		const back = await svc.entry(lines[0]?.id ?? "");
		assert.equal(back.recipeId, YASSA);
	});

	test("a method that removes a food writes no line for it; portions scale; deleteBatch undoes", async () => {
		const svc = svcFor("r-oven");
		const lines = await svc.logRecipe({
			recipeId: YASSA,
			methodId: "oven",
			day: TODAY,
			meal: "dinner",
			portions: 3,
		});
		assert.equal(lines.length, 6);
		assert.ok(!lines.some((e) => e.foodId === "ciqual:17270"));
		assert.equal(lines[0]?.quantity, 660);
		await svc.deleteBatch(lines[0]?.batchId ?? "");
		assert.equal((await svc.day(TODAY)).entryCount, 0);
	});

	test("a name of their own on a food is the line's name, as for any entry", async () => {
		await db.insert(foodServings).values({
			owner: "r-aka",
			foodId: "ciqual:26037",
			servings: [],
			aka: "Saumon Maison Durand",
			updatedAt: NOW,
		});
		const lines = await svcFor("r-aka").logRecipe({
			recipeId: "seigle-saumon-fume",
			day: TODAY,
			meal: "breakfast",
		});
		assert.equal(
			lines.find((e) => e.foodId === "ciqual:26037")?.name,
			"Saumon Maison Durand",
		);
		assert.equal(lines.length, recipe("seigle-saumon-fume").ingredients.length);
	});

	test("bounds: portions, recipe, method, meal and day are checked like the other writes", async () => {
		const svc = svcFor("r-bounds");
		const base = { recipeId: YASSA, day: TODAY, meal: "lunch" as const };
		for (const portions of [0, -1, 20.5, Number.NaN, Number.POSITIVE_INFINITY])
			await rejectsWith(svc.logRecipe({ ...base, portions }), "invalid");
		await rejectsWith(
			svc.logRecipe({ ...base, recipeId: "pas-une-recette" }),
			"not_found",
		);
		await rejectsWith(
			svc.logRecipe({ ...base, methodId: "air-fryer" }),
			"not_found",
		);
		await rejectsWith(
			// @ts-expect-error a meal the contract does not have
			svc.logRecipe({ ...base, meal: "brunch" }),
			"invalid",
		);
		await rejectsWith(svc.logRecipe({ ...base, day: "2026-11-30" }), "invalid");
		assert.equal((await svc.day(TODAY)).entryCount, 0);
		// 20 portions is the most
		assert.equal((await svc.logRecipe({ ...base, portions: 20 })).length, 7);
	});

	test("the zod schema at the boundary", () => {
		const ok = { recipeId: YASSA, day: TODAY, meal: "lunch" };
		assert.ok(v.logRecipeInput.safeParse(ok).success);
		assert.ok(
			v.logRecipeInput.safeParse({ ...ok, methodId: "oven", portions: 1.5 })
				.success,
		);
		for (const bad of [
			{ ...ok, portions: 0 },
			{ ...ok, portions: 21 },
			{ ...ok, meal: "brunch" },
			{ ...ok, recipeId: "" },
			{ ...ok, methodId: "" },
		])
			assert.ok(!v.logRecipeInput.safeParse(bad).success, JSON.stringify(bad));
	});

	test("the recipe id stays through copy, move, delete, restore, clear and restore", async () => {
		const svc = svcFor("r-keep");
		const lines = await svc.logRecipe({
			recipeId: "parmentier-patate-douce",
			day: "2026-11-20",
			meal: "dinner",
		});
		const copied = await svc.copyMeal({
			fromDay: "2026-11-20",
			fromMeal: "dinner",
			toDay: TODAY,
			toMeal: "lunch",
		});
		assert.ok(copied.every((e) => e.recipeId === "parmentier-patate-douce"));
		assert.notEqual(copied[0]?.batchId, lines[0]?.batchId);
		const moved = await svc.moveMeal({
			day: TODAY,
			from: "lunch",
			to: "dinner",
		});
		assert.ok(moved.every((e) => e.recipeId === "parmentier-patate-douce"));
		const one = moved[0]?.id ?? "";
		await svc.deleteEntry(one);
		assert.equal(
			(await svc.restoreEntry(one)).recipeId,
			"parmentier-patate-douce",
		);
		const { ids } = await svc.clearMeal({ day: TODAY, meal: "dinner" });
		const back = await svc.restoreEntries(ids);
		assert.equal(back.length, 7);
		assert.ok(back.every((e) => e.recipeId === "parmentier-patate-douce"));
		// an ordinary line names no recipe
		const plain = await svc.logFood({
			day: TODAY,
			meal: "snack",
			foodId: "ciqual:13005",
			quantity: 120,
			unit: "g",
		});
		assert.equal(plain.recipeId, null);
		const quick = await svc.quickAdd({ day: TODAY, meal: "snack", kcal: 100 });
		assert.equal(quick.recipeId, null);
	});
});

describe("the equipment setting", () => {
	test("all five by default, and for settings stored without the field", async () => {
		assert.deepEqual((await svcFor("r-new").settings()).equipment, ALL);
		assert.deepEqual(readSettings({ trackOnly: true }, START).equipment, ALL);
		assert.deepEqual(readSettings(null, START).equipment, ALL);
		// broken stored values are cleaned, never trusted
		assert.deepEqual(
			readSettings({ equipment: ["oven", "wok", "oven", 3] }, START).equipment,
			["oven"],
		);
		assert.deepEqual(readSettings({ equipment: [] }, START).equipment, []);
		await db.insert(foodSettings).values({
			owner: "r-old",
			settings: { trackOnly: false, weighMode: "raw" },
			updatedAt: NOW,
		});
		assert.deepEqual((await svcFor("r-old").settings()).equipment, ALL);
	});

	test("updateSettings: known ids, no duplicates, an empty kitchen allowed, kept in EQUIPMENT order", async () => {
		const svc = svcFor("r-kitchen");
		assert.deepEqual(
			(await svc.updateSettings({ equipment: ["microwave", "pan"] })).equipment,
			["pan", "microwave"],
		);
		assert.deepEqual((await svc.settings()).equipment, ["pan", "microwave"]);
		await rejectsWith(
			svc.updateSettings({ equipment: ["pan", "pan"] }),
			"invalid",
		);
		await rejectsWith(
			// @ts-expect-error an id the contract does not have
			svc.updateSettings({ equipment: ["wok"] }),
			"invalid",
		);
		assert.deepEqual(
			(await svc.updateSettings({ equipment: [] })).equipment,
			[],
		);
		// another field leaves the kitchen as it is
		assert.deepEqual(
			(await svc.updateSettings({ trackOnly: true })).equipment,
			[],
		);
		const [row] = await db
			.select()
			.from(foodSettings)
			.where(eq(foodSettings.owner, "r-kitchen"));
		assert.deepEqual(readSettings(row?.settings, START).equipment, []);
		// with nothing in their kitchen, a cooked recipe is flagged, not hidden
		const cards = await svc.recipes();
		assert.equal(cards.length, RECIPES.length);
		assert.equal(cards.find((c) => c.id === YASSA)?.canCook, false);
		assert.equal(
			cards.find((c) => c.id === "seigle-saumon-fume")?.canCook,
			true,
		);
		// the zod schema says the same
		assert.ok(
			!v.settingsPatch.safeParse({ equipment: ["pan", "pan"] }).success,
		);
		assert.ok(!v.settingsPatch.safeParse({ equipment: ["wok"] }).success);
		assert.ok(v.settingsPatch.safeParse({ equipment: [] }).success);
	});
});

describe("owners are isolated", () => {
	// the yassa with the oven first, and a chicken that needs an air fryer: two kitchens tell them apart
	const yassa = recipe(YASSA);
	const book: Recipe[] = [
		{
			...yassa,
			id: "poulet-yassa-four",
			methods: [methodOf(yassa, "oven"), methodOf(yassa, "pan")],
		},
		{
			...yassa,
			id: "poulet-air-fryer",
			methods: [
				{
					...methodOf(yassa, "oven"),
					id: "air-fryer",
					label: "À l'air fryer",
					equipment: ["air_fryer", "pot"],
				},
			],
		},
	];

	test("equipment is their own: different canCook and method shown, a logged recipe in their day only", async () => {
		const small = svcFor("r-small", book);
		const full = svcFor("r-full", book);
		await small.updateSettings({ equipment: SMALL });
		await full.updateSettings({ equipment: ALL });
		assert.deepEqual((await full.settings()).equipment, ALL);

		const mine = await small.recipes();
		const theirs = await full.recipes();
		const pick = (cards: typeof mine, id: string) => {
			const c = cards.find((x) => x.id === id);
			assert.ok(c, id);
			return c;
		};
		assert.equal(pick(mine, "poulet-yassa-four").methodId, "pan");
		assert.equal(pick(theirs, "poulet-yassa-four").methodId, "oven");
		assert.ok(pick(mine, "poulet-yassa-four").canCook);
		assert.equal(pick(mine, "poulet-air-fryer").canCook, false);
		assert.deepEqual(pick(mine, "poulet-air-fryer").equipment, [
			"air_fryer",
			"pot",
		]);
		assert.equal(pick(theirs, "poulet-air-fryer").canCook, true);
		// one portion with the method each card shows: pan (oil) for them, oven (no oil) for the other
		near(
			pick(mine, "poulet-yassa-four").perServing.kcal -
				pick(theirs, "poulet-yassa-four").perServing.kcal,
			(0.15 * 899) / 2,
		);

		// no method named: the method their card shows
		const logged = await small.logRecipe({
			recipeId: "poulet-yassa-four",
			day: TODAY,
			meal: "lunch",
		});
		assert.equal(logged.length, 7);
		assert.equal((await small.day(TODAY)).entryCount, 7);
		assert.equal((await full.day(TODAY)).entryCount, 0);
		// their batch is not the other's to undo
		await rejectsWith(full.deleteBatch(logged[0]?.batchId ?? ""), "not_found");
		assert.equal((await small.day(TODAY)).entryCount, 7);
	});
});
