import assert from "node:assert/strict";
import { test } from "node:test";

import type { FoodHit, SavedMealView } from "#/food/contract";

import {
	asShown,
	byUse,
	filterFoods,
	frequentNotMine,
	matchesQuery,
} from "./foods-order";

const meal = (
	name: string,
	uses: number,
	lastUsedAt: string | null,
): SavedMealView =>
	({
		id: name,
		name,
		uses,
		lastUsedAt,
		usesByMeal: {},
	}) as unknown as SavedMealView;

test("saved meals by use, then last used, then name", () => {
	const order = byUse([
		meal("A never", 0, null),
		meal("B twice", 2, "2026-11-10T08:00:00Z"),
		meal("C often", 9, "2026-11-01T08:00:00Z"),
		meal("D twice later", 2, "2026-11-20T08:00:00Z"),
		meal("0 never", 0, null),
	]).map((m) => m.name);
	assert.deepEqual(order, [
		"C often",
		"D twice later",
		"B twice",
		"0 never",
		"A never",
	]);
});

test("most logged never repeats my foods", () => {
	const hit = (id: string) => ({ id }) as FoodHit;
	assert.deepEqual(
		frequentNotMine([hit("a"), hit("b"), hit("c")], [hit("b")]).map(
			(h) => h.id,
		),
		["a", "c"],
	);
});

const food = (name: string, extra: Partial<FoodHit> = {}): FoodHit =>
	({ id: name, name, brand: null, aka: null, ...extra }) as FoodHit;

test("asShown puts their short name on the row, keeps the rest", () => {
	const h = food("Skyr nature 0 % MG", {
		aka: "Skyr",
		brand: "Danone",
	});
	assert.equal(asShown(h).name, "Skyr");
	assert.equal(asShown(h).brand, "Danone");
	assert.equal(asShown(food("Emmental")).name, "Emmental");
	const said = food("Skyr nature 0 % MG", {
		aka: "Skyr, Danone",
		brand: "Danone",
	});
	assert.equal(asShown(said).brand, null);
});

test("matchesQuery ignores accents and case, every word starts a word", () => {
	assert.ok(matchesQuery("creme", "Crème épaisse légère"));
	assert.ok(matchesQuery("LEGERE cre", "Crème épaisse légère"));
	assert.ok(matchesQuery("", "anything"));
	assert.ok(matchesQuery("  ", "anything"));
	assert.ok(!matchesQuery("eme", "Crème"));
	assert.ok(!matchesQuery("creme beurre", "Crème légère"));
	assert.ok(matchesQuery("oeufs", "Œuf cru"));
});

test("filterFoods searches meals by name and their foods, foods by aka, name and brand", () => {
	const skyr = food("Skyr nature 0 % MG", {
		aka: "SK Danon",
		brand: "Danone",
	});
	const meals = [
		{ ...meal("Petit déj", 0, null), lines: [{ food: skyr }] },
		{ ...meal("Pâtes du soir", 0, null), lines: [] },
	] as unknown as SavedMealView[];
	const foods = [skyr, food("Emmental", { brand: "Président" })];
	const r = filterFoods("skyr", { meals, foods });
	assert.deepEqual(
		r.meals.map((m) => m.name),
		["Petit déj"],
	);
	assert.deepEqual(
		r.foods.map((h) => h.id),
		[skyr.id],
	);
	assert.deepEqual(
		filterFoods("pates", { meals, foods }).meals.map((m) => m.name),
		["Pâtes du soir"],
	);
	assert.deepEqual(filterFoods("danon", { meals, foods }).foods.length, 1);
	assert.deepEqual(
		filterFoods("president", { meals, foods }).foods.map((h) => h.name),
		["Emmental"],
	);
	assert.equal(filterFoods("", { meals, foods }).meals.length, 2);
});
