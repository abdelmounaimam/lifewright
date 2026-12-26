import assert from "node:assert/strict";
import { test } from "node:test";

import type { Food } from "../contract";
import { CIQUAL, createCiqualSource } from "./ciqual";

const source = createCiqualSource();
const all = source.all();
const byCode = new Map(
	all.map((f) => [Number(f.id.slice("ciqual:".length)), f]),
);
const get = (code: number): Food => {
	const f = byCode.get(code);
	assert.ok(f, `Ciqual ${code}`);
	return f;
};

test("the 2025 table loads whole", () => {
	assert.equal(source.version, "ciqual-2025");
	assert.equal(CIQUAL.date, "2025-11-03");
	assert.equal(CIQUAL.license, "CC BY 4.0");
	assert.equal(all.length, 3484);
	assert.equal(
		new Set(CIQUAL.foods.map((f) => f.code)).size,
		CIQUAL.foods.length,
		"no duplicate codes",
	);
	assert.equal(new Set(all.map((f) => f.id)).size, all.length);
});

test("every row maps to a generic Food", () => {
	for (const f of all) {
		assert.match(f.id, /^ciqual:\d+$/);
		assert.equal(f.source, "ciqual");
		assert.ok(f.name.trim().length > 0 && f.name === f.name.trim(), f.id);
		assert.equal(f.brand, null);
		assert.equal(f.barcode, null);
		assert.equal(f.basis, "100g");
		assert.deepEqual(f.servings, []);
		assert.equal(f.defaultServingId, null);
		assert.equal(f.imageUrl, null);
		assert.equal(f.updatedAt, "2025-11-03T00:00:00.000Z");
		for (const v of Object.values(f.per100))
			assert.ok(v === null || (Number.isFinite(v) && v >= 0), f.id);
		if (!f.complete) assert.equal(f.energyCheck, "unknown", f.id);
	}
});

test("most foods are complete and consistent with 4/4/9", () => {
	const complete = all.filter((f) => f.complete);
	assert.ok(complete.length > 3200, `${complete.length} complete`);
	const mismatch = complete.filter((f) => f.energyCheck === "mismatch");
	// vinegars, lemon, sugar free sweets (organic acids and polyols are not in 4/4/9)
	assert.ok(mismatch.length <= 12, mismatch.map((f) => f.name).join(", "));
	assert.equal(get(11018).energyCheck, "mismatch"); // Vinaigre
});

test("known foods have plausible values", () => {
	const chicken = get(36017); // Poulet, filet sans peau cru
	assert.equal(chicken.name, "Poulet, filet sans peau cru");
	assert.deepEqual([chicken.per100.kcal, chicken.per100.protein], [110, 23.4]);
	assert.equal(chicken.state, "raw");

	const pasta = get(9810); // Pâtes sèches, standard, crues
	assert.deepEqual(
		[pasta.per100.kcal, pasta.per100.protein, pasta.per100.carbs],
		[364, 12, 72.7],
	);
	assert.equal(pasta.state, "dry");

	const oil = get(17270); // Huile d'olive vierge extra
	assert.equal(oil.name, "Huile d'olive vierge extra");
	assert.equal(oil.per100.kcal, 899);
	assert.ok(oil.per100.fat > 99);
	assert.equal(oil.energyCheck, "ok");

	const banana = get(13005); // Banane, chair sans peau, crue
	assert.ok(Math.abs(banana.per100.kcal - 88) < 1);
	assert.ok(banana.per100.carbs > 18 && banana.per100.carbs < 22);
	assert.equal(banana.per100.fiber, 2.7);

	const rice = get(9100);
	assert.equal(rice.per100.kcal, 350);
	assert.equal(get(9104).per100.kcal, 155);
	assert.equal(get(12115).per100.protein, 27.9); // Emmental
});

test("alcohol counts in the energy check (7 kcal/g)", () => {
	const pastis = get(1000);
	assert.equal(pastis.per100.protein, 0);
	assert.equal(pastis.energyCheck, "ok");
});

test("all() hands out a new list each time", () => {
	const a = source.all();
	a.pop();
	assert.equal(source.all().length, 3484);
});
