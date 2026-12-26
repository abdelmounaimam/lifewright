import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Meal, QuantityUnit } from "../contract";
import {
	frequentFoods,
	RECENTS,
	rankRecents,
	rankSavedMeals,
	type SavedMealUse,
	type Usage,
} from "./recents";
import { close } from "./test-kit";

const NOW = new Date("2026-11-21T12:00:00Z");
const daysAgo = (d: number) =>
	new Date(NOW.getTime() - d * 86_400_000).toISOString();

const usage = (
	foodId: string | null,
	meal: Meal,
	ago: number,
	quantity = 100,
	unit: QuantityUnit = "g",
	servingId: string | null = null,
): Usage => ({
	foodId,
	meal,
	quantity,
	unit,
	servingId,
	createdAt: daysAgo(ago),
});

describe("rankRecents", () => {
	const usages: Usage[] = [
		usage("skyr", "breakfast", 1, 300),
		usage("skyr", "breakfast", 2, 250),
		usage("skyr", "breakfast", 3, 300),
		usage("oats", "breakfast", 1, 1, "serving", "serving"),
		usage("oats", "breakfast", 2, 1, "serving", "serving"),
		usage("salmon", "lunch", 0, 200),
		usage("salmon", "lunch", 1, 200),
		usage("salmon", "lunch", 2, 200),
		usage("salmon", "lunch", 3, 200),
		usage("apple", "snack", 0, 120),
		usage("old", "breakfast", 61, 50), // outside 60 days
		usage(null, "breakfast", 0), // quick add
	];

	it("score = Σ exp(−age / 14), twice at the same meal", () => {
		const r = rankRecents(usages, "breakfast", NOW);
		// skyr 2 × (e1 + e2 + e3) ≈ 5.21; salmon e0 + e1 + e2 + e3 ≈ 3.61; oats 2 × (e1 + e2) ≈ 3.60
		assert.deepEqual(
			r.map((x) => x.foodId),
			["skyr", "salmon", "oats", "apple"],
		);
		const e = (d: number) => Math.exp(-d / RECENTS.decayDays);
		assert.ok(close(r[0]?.score ?? 0, 2 * (e(1) + e(2) + e(3))));
		assert.ok(close(r[1]?.score ?? 0, e(0) + e(1) + e(2) + e(3)));
		assert.ok(close(r[2]?.score ?? 0, 2 * (e(1) + e(2))));
		assert.deepEqual(
			r.map((x) => x.mealUses),
			[3, 0, 2, 0],
		);
	});

	it("the same meal can beat a more frequent food", () => {
		// at snack: salmon ≈ 3,6, skyr ≈ 2,6, apple 1 × 2 = 2, oats ≈ 1.8
		assert.deepEqual(
			rankRecents(usages, "snack", NOW).map((x) => x.foodId),
			["salmon", "skyr", "apple", "oats"],
		);
		assert.equal(rankRecents(usages, "lunch", NOW)[0]?.foodId, "salmon");
	});

	it("an old habit fades: 10 uses two months ago lose to 2 uses this week", () => {
		const r = rankRecents(
			[
				...Array.from({ length: 10 }, () => usage("old", "lunch", 55)),
				usage("new", "lunch", 2),
				usage("new", "lunch", 4),
			],
			"lunch",
			NOW,
		);
		assert.deepEqual(
			r.map((x) => x.foodId),
			["new", "old"],
		);
	});

	it("last use is the most recent one, count over the window", () => {
		const r = rankRecents(usages, "breakfast", NOW);
		assert.deepEqual(r[0]?.lastUse, {
			quantity: 300,
			unit: "g",
			servingId: null,
			at: daysAgo(1),
			count: 3,
		});
		assert.equal(
			r.find((x) => x.foodId === "oats")?.lastUse.servingId,
			"serving",
		);
		assert.equal(r.find((x) => x.foodId === "apple")?.lastUse.count, 1);
	});

	it("limit, no usage, stable ties", () => {
		assert.equal(rankRecents(usages, "lunch", NOW, 2).length, 2);
		assert.deepEqual(rankRecents([], "dinner", NOW), []);
		const same = [usage("b", "dinner", 1), usage("a", "dinner", 1)];
		assert.deepEqual(
			rankRecents(same, "dinner", NOW).map((x) => x.foodId),
			["a", "b"],
		);
	});
});

describe("rankRecents with saved meal lines (batch)", () => {
	const batch = (foodId: string, meal: Meal, ago: number): Usage => ({
		...usage(foodId, meal, ago),
		batch: true,
	});
	const e = (d: number) => Math.exp(-d / RECENTS.decayDays);

	it("a saved meal's line counts half, never twice at the same meal", () => {
		const r = rankRecents(
			[
				batch("rice", "lunch", 1),
				batch("rice", "lunch", 2),
				usage("pear", "lunch", 1),
			],
			"lunch",
			NOW,
		);
		const rice = r.find((x) => x.foodId === "rice");
		assert.ok(close(rice?.score ?? 0, 0.5 * (e(1) + e(2))));
		assert.equal(rice?.mealUses, 0);
		assert.equal(rice?.lastUse.count, 2);
		// a direct pick at this meal leads: 2 × e(1) against ~0.93
		assert.deepEqual(
			r.map((x) => x.foodId),
			["pear", "rice"],
		);
	});

	it("weeks of saved meals only: recents stay filled", () => {
		const usages = Array.from({ length: 21 }, (_, d) => [
			batch("rice", "lunch", d),
			batch("salmon", "lunch", d),
			batch("skyr", "breakfast", d),
		]).flat();
		assert.deepEqual(
			rankRecents(usages, "dinner", NOW).map((x) => x.foodId),
			["rice", "salmon", "skyr"],
		);
	});

	it("a direct pick beats a batch line used as often", () => {
		const r = rankRecents(
			[batch("a", "dinner", 1), usage("b", "dinner", 1)],
			"lunch",
			NOW,
		);
		assert.deepEqual(
			r.map((x) => x.foodId),
			["b", "a"],
		);
	});
});

describe("rankSavedMeals", () => {
	const m = (
		id: string,
		uses: number,
		usesByMeal: SavedMealUse["usesByMeal"],
		ago: number | null,
	): SavedMealUse => ({
		id,
		uses,
		usesByMeal,
		lastUsedAt: ago === null ? null : daysAgo(ago),
	});

	it("never used meals keep the order given", () => {
		const meals = [
			m("k1", 0, {}, null),
			m("k2", 0, {}, null),
			m("k3", 0, {}, null),
		];
		assert.deepEqual(
			rankSavedMeals(meals, "lunch", NOW).map((x) => x.id),
			["k1", "k2", "k3"],
		);
	});

	it("meals used at this meal come first; uses elsewhere weigh a quarter", () => {
		const meals = [
			m("unused", 0, {}, null),
			m("breakfast bowl", 4, { breakfast: 4 }, 1),
			m("lunch box", 3, { lunch: 3 }, 1),
			m("old", 10, { lunch: 10 }, 29),
		];
		// at lunch, tier 0 (used at lunch): lunch box 3 × e(1) ≈ 2.8; old 10 × e(29) ≈ 1.3
		// then the rest: breakfast bowl 0.25 × 4 × e(1) ≈ 0.9; unused 0
		assert.deepEqual(
			rankSavedMeals(meals, "lunch", NOW).map((x) => x.id),
			["lunch box", "old", "breakfast bowl", "unused"],
		);
		assert.deepEqual(
			rankSavedMeals(meals, "breakfast", NOW).map((x) => x.id),
			["breakfast bowl", "lunch box", "old", "unused"],
		);
	});

	it("a meal made for this meal comes before one only eaten elsewhere", () => {
		const porridge = {
			...m("porridge", 26, { breakfast: 26 }, 1),
			defaultMeal: "breakfast" as const,
		};
		const curry = {
			...m("curry", 0, {}, null),
			defaultMeal: "dinner" as const,
		};
		assert.deepEqual(
			rankSavedMeals([porridge, curry], "dinner", NOW).map((x) => x.id),
			["curry", "porridge"],
		);
	});

	it("returns the caller's objects, ties in the given order", () => {
		const a = { ...m("a", 1, { dinner: 1 }, 2), name: "A" };
		const b = { ...m("b", 1, { dinner: 1 }, 2), name: "B" };
		const r = rankSavedMeals([a, b], "dinner", NOW);
		assert.equal(r[0], a);
		assert.equal(r[1]?.name, "B");
	});
});

describe("frequentFoods", () => {
	it("most used over 60 days, then recency", () => {
		const usages = [
			usage("a", "lunch", 50),
			usage("a", "lunch", 45),
			usage("a", "dinner", 40),
			usage("b", "lunch", 1),
			usage("b", "lunch", 2),
			usage("c", "lunch", 0),
			usage("c", "lunch", 3),
			usage("d", "lunch", 61),
			usage("d", "lunch", 62),
			usage("d", "lunch", 63),
			usage(null, "lunch", 0),
		];
		const r = frequentFoods(usages, NOW, 10);
		assert.deepEqual(
			r.map((x) => [x.foodId, x.lastUse.count, x.score]),
			[
				["a", 3, 3],
				["c", 2, 2],
				["b", 2, 2],
			],
		);
		assert.equal(frequentFoods(usages, NOW, 1).length, 1);
	});
});
