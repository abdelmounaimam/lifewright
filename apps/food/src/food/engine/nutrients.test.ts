import assert from "node:assert/strict";
import { describe, it, test } from "node:test";

import type { Nutrients } from "../contract";
import {
	computedKcal,
	energyCheck,
	kcalFromKj,
	labelErrors,
	resolveKcal,
} from "./energy";
import { FOODS } from "./fixture";
import {
	densityFor,
	entryNutrients,
	extrasCoverage,
	foodDensity,
	NutrientError,
	OIL_DENSITY,
	scaleNutrients,
	sumNutrients,
	zeroNutrients,
} from "./nutrients";
import { close } from "./test-kit";

const n = (o: Partial<Nutrients>): Nutrients => ({
	...zeroNutrients(),
	fiber: null,
	sugars: null,
	satFat: null,
	salt: null,
	...o,
});

describe("entryNutrients", () => {
	it("grams on a 100 g food", () => {
		const { nutrients, amount } = entryNutrients(FOODS.skyr, 250, "g");
		assert.equal(amount, 250);
		assert.ok(close(nutrients.kcal, 160));
		assert.ok(close(nutrients.protein, 27.5));
		assert.ok(close(nutrients.salt, 0.3));
	});
	it("servings multiply by the serving amount", () => {
		const r = entryNutrients(FOODS.rapeseedOil, 2, "serving", "tbsp");
		assert.equal(r.amount, 28);
		assert.ok(close(r.nutrients.kcal, 252));
		assert.ok(close(r.nutrients.fat, 28));
		const half = entryNutrients(FOODS.oats, 0.5, "serving", "serving");
		assert.equal(half.amount, 20);
		assert.ok(close(half.nutrients.kcal, 74.8));
	});
	it("liquids in ml, and their servings", () => {
		const r = entryNutrients(FOODS.oatDrink, 200, "ml");
		assert.equal(r.amount, 200);
		assert.ok(close(r.nutrients.kcal, 94));
		const glass = entryNutrients(FOODS.oatDrink, 1, "serving", "glass");
		assert.deepEqual(glass, r);
	});
	it("unknown extras stay null", () => {
		const r = entryNutrients(FOODS.salmon, 150, "g");
		assert.equal(r.nutrients.fiber, null);
		assert.ok(close(r.nutrients.protein, 30.6));
		assert.ok(close(r.nutrients.sugars, 0));
	});
	it("grams on a 100 ml food: 1 g = 1 ml, oils 0.92 g per ml", () => {
		const milk = entryNutrients(FOODS.oatDrink, 200, "g");
		assert.deepEqual(milk, entryNutrients(FOODS.oatDrink, 200, "ml"));
		const oil = { ...FOODS.rapeseedOil, basis: "100ml" as const };
		const r = entryNutrients(oil, 9.2, "g");
		assert.ok(close(r.amount, 10));
		assert.ok(close(r.nutrients.kcal, oil.per100.kcal / 10));
		// the food's own density wins over the name
		const dense = entryNutrients(
			{ ...FOODS.oatDrink, density: 1.25 },
			250,
			"g",
		);
		assert.ok(close(dense.amount, 200));
		// a nameless oil is told by its kcal (over 700 per 100 ml)
		const { name: _n, ...nameless } = oil;
		assert.ok(close(entryNutrients(nameless, 9.2, "g").amount, 10));
	});
	it("densityFor: oils by name or by kcal, nothing for the rest", () => {
		assert.equal(densityFor("Huile d'olive vierge extra"), OIL_DENSITY);
		assert.equal(densityFor("HUILES de colza"), 0.92);
		assert.equal(densityFor("Sunflower oil"), 0.92);
		assert.equal(densityFor("Mystery fat", 820), 0.92);
		assert.equal(densityFor("Lait demi-écrémé", 46), null);
		assert.equal(densityFor("Huilerie bio jus"), null);
		assert.equal(
			foodDensity({ per100: FOODS.oatDrink.per100, name: "Lait" }),
			1,
		);
		assert.equal(foodDensity({ per100: FOODS.oatDrink.per100, density: 0 }), 1);
	});
	it("rejects ml on a 100 g food", () => {
		assert.throws(
			() => entryNutrients(FOODS.apple, 200, "ml"),
			(e: unknown) => e instanceof NutrientError && e.code === "unit_mismatch",
		);
	});
	it("rejects unknown servings and bad quantities", () => {
		for (const id of [null, undefined, "nope"])
			assert.throws(
				() => entryNutrients(FOODS.apple, 1, "serving", id),
				(e: unknown) =>
					e instanceof NutrientError && e.code === "unknown_serving",
			);
		for (const q of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
			assert.throws(
				() => entryNutrients(FOODS.apple, q, "g"),
				(e: unknown) =>
					e instanceof NutrientError && e.code === "invalid_quantity",
			);
	});
});

describe("sums and scaling", () => {
	it("the empty sum is zero, extras included", () => {
		assert.deepEqual(sumNutrients([]), zeroNutrients());
	});
	it("extras: unknown parts count as 0, null only when every part is null", () => {
		const s = sumNutrients([
			n({ kcal: 100, protein: 10, fiber: 2 }),
			n({ kcal: 50, protein: 5, fiber: null }),
		]);
		assert.equal(s.kcal, 150);
		assert.equal(s.protein, 15);
		assert.equal(s.fiber, 2);
		assert.equal(s.sugars, null);
		const cov = extrasCoverage([n({ fiber: 2 }), n({})]);
		assert.deepEqual(cov, {
			total: 2,
			known: { fiber: 1, sugars: 0, satFat: 0, salt: 0 },
		});
	});
	it("scaling keeps null and does not mutate", () => {
		const a = n({ kcal: 100, fat: 4, salt: 1 });
		const b = scaleNutrients(a, 2.5);
		assert.equal(b.kcal, 250);
		assert.equal(b.salt, 2.5);
		assert.equal(b.fiber, null);
		assert.equal(a.kcal, 100);
	});
});

describe("energyCheck", () => {
	it("every fixture food is consistent", () => {
		for (const f of Object.values(FOODS))
			assert.equal(energyCheck(f.per100), "ok", f.name);
	});
	it("counts fiber at 2 kcal/g when known", () => {
		assert.equal(
			computedKcal({ protein: 10, carbs: 50, fat: 10, fiber: 5 }),
			340,
		);
		assert.equal(
			computedKcal({ protein: 10, carbs: 50, fat: 10, fiber: null }),
			330,
		);
	});
	it("tolerance is max(15% of the label, 15 kcal)", () => {
		// computed 100: 15 % of 117 = 17.55 >= 17; 15 % of 118 = 17.7 < 18
		const base = { protein: 0, carbs: 25, fat: 0 };
		assert.equal(energyCheck({ ...base, kcal: 117 }), "ok");
		assert.equal(energyCheck({ ...base, kcal: 118 }), "mismatch");
		assert.equal(energyCheck({ ...base, kcal: 85 }), "ok"); // 15 <= max(12,75, 15)
		assert.equal(energyCheck({ ...base, kcal: 84 }), "mismatch");
		// small values: the 15 kcal floor
		assert.equal(energyCheck({ protein: 0, carbs: 2, fat: 0, kcal: 23 }), "ok");
		assert.equal(
			energyCheck({ protein: 0, carbs: 2, fat: 0, kcal: 24 }),
			"mismatch",
		);
		// alcohol counts 7 kcal/g when known
		assert.equal(
			computedKcal({ protein: 0, carbs: 3, fat: 0, alcohol: 4 }),
			40,
		);
		assert.equal(
			energyCheck({ kcal: 42, protein: 0.5, carbs: 3, fat: 0, alcohol: 3.9 }),
			"ok",
		);
		assert.equal(
			energyCheck({ kcal: 42, protein: 0.5, carbs: 3, fat: 0 }),
			"mismatch",
		);
	});
	it("water and zero foods are ok", () => {
		assert.equal(energyCheck({ kcal: 0, protein: 0, carbs: 0, fat: 0 }), "ok");
	});
	it("unknown when a macro or the energy is missing", () => {
		assert.equal(
			energyCheck({ kcal: 100, protein: 1, carbs: null, fat: 1 }),
			"unknown",
		);
		assert.equal(
			energyCheck({ kcal: null, protein: 1, carbs: 1, fat: 1 }),
			"unknown",
		);
		assert.equal(
			energyCheck({ kcal: 100, protein: 1, carbs: Number.NaN, fat: 1 }),
			"unknown",
		);
		assert.equal(energyCheck({}), "unknown");
	});
	it("kJ to kcal, and kJ typed in the kcal field", () => {
		// peanut butter: 594 kcal, 2,485 kJ; 29 P, 11.3 C, 46.2 F -> computed 577
		const spread = { protein: 29, carbs: 11.3, fat: 46.2 };
		assert.deepEqual(resolveKcal({ ...spread, kcal: 594 }), {
			kcal: 594,
			origin: "label",
		});
		const kj = resolveKcal({ ...spread, kcal: 2485 });
		assert.equal(kj.origin, "kj_as_kcal");
		assert.ok(close(kj.kcal, 2485 / 4.184));
		assert.deepEqual(resolveKcal({ ...spread, kcal: null, kj: 4184 }), {
			kcal: 1000,
			origin: "from_kj",
		});
		assert.ok(close(resolveKcal({ ...spread }).kcal, 577));
		assert.equal(resolveKcal({ ...spread }).origin, "estimated");
		assert.deepEqual(resolveKcal({ kcal: null, protein: 1 }), {
			kcal: null,
			origin: "missing",
		});
		// a ratio just outside 3.8 to 4.5 stays a label value
		assert.equal(
			resolveKcal({ protein: 0, carbs: 25, fat: 0, kcal: 460 }).origin,
			"label",
		);
	});
	it("blocking label errors", () => {
		assert.deepEqual(
			labelErrors({
				kcal: 594,
				protein: 29,
				carbs: 11.3,
				fat: 46.2,
				fiber: 8.3,
			}),
			[],
		);
		assert.deepEqual(
			labelErrors({ kcal: 900, protein: 0, carbs: 0, fat: 100 }),
			[],
		);
		assert.deepEqual(labelErrors({ kcal: -1, protein: 0, carbs: 0, fat: 0 }), [
			"negative",
		]);
		assert.deepEqual(
			labelErrors({ kcal: 901, protein: 0, carbs: 0, fat: 100 }),
			["kcal_over_900"],
		);
		assert.deepEqual(
			labelErrors({ kcal: 400, protein: 50, carbs: 51, fat: 5, fiber: 1 }),
			["sum_over_105"],
		);
		assert.deepEqual(
			labelErrors({ kcal: 400, protein: 101, carbs: 0, fat: 0 }),
			["macro_over_100"],
		);
		// an American bran cereal: its 43 g of fibre are part of its 77 g of carbs
		assert.deepEqual(
			labelErrors({ kcal: 267, protein: 10, carbs: 77, fat: 3, fiber: 43 }),
			[],
		);
		assert.deepEqual(
			labelErrors({ kcal: 300, protein: 30, carbs: 5, fat: 5, fiber: 80 }),
			["sum_over_105"],
		);
	});
	it("kJ to kcal", () => {
		assert.ok(close(kcalFromKj(4184), 1000));
		assert.ok(close(kcalFromKj(2255), 538.958, 1e-3));
	});
});

test("honey and syrups weigh more than water", () => {
	assert.equal(densityFor("Miel"), 1.4);
	assert.equal(densityFor("Sirop d'érable"), 1.3);
	assert.equal(densityFor("Lait demi-écrémé"), null);
});
