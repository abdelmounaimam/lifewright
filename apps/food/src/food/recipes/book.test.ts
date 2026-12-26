import assert from "node:assert/strict";
import { test } from "node:test";

import { bookFor, RECIPES } from "./book";
import { ENGLISH, ENGLISH_INGREDIENTS } from "./english";

test("every recipe has its English: the same methods, steps, extras and ingredients", () => {
	assert.deepEqual(
		Object.keys(ENGLISH).sort(),
		RECIPES.map((r) => r.id).sort(),
	);
	for (const r of RECIPES) {
		const en = ENGLISH[r.id];
		assert.ok(en, r.id);
		assert.equal(en.extras.length, r.extras.length, `${r.id}: extras`);
		assert.deepEqual(
			Object.keys(en.methods).sort(),
			r.methods.map((m) => m.id).sort(),
		);
		for (const m of r.methods)
			assert.equal(
				en.methods[m.id]?.length,
				m.steps.length + 1,
				`${r.id}, ${m.id}: steps`,
			);
		for (const i of [
			...r.ingredients,
			...r.methods.flatMap((m) => m.adjust ?? []),
		])
			for (const w of [i.label, i.note])
				if (w) assert.ok(ENGLISH_INGREDIENTS[w], `${r.id}: "${w}"`);
	}
});

test("the two languages differ by their words only", () => {
	const figures = (rs: ReturnType<typeof bookFor>) =>
		rs.map((r) => [
			r.id,
			r.meals,
			r.servings,
			r.protein,
			r.tags,
			r.ingredients.map((i) => [i.foodId, i.quantity, i.unit]),
			r.methods.map((m) => [
				m.id,
				m.equipment,
				m.prepMinutes,
				m.cookMinutes,
				(m.adjust ?? []).map((i) => [i.foodId, i.quantity]),
			]),
		]);
	assert.deepEqual(figures(bookFor("en")), figures(bookFor("fr")));
	assert.ok(bookFor("en").every((r) => !/[éèêœàç]/.test(r.name)));
	assert.equal(bookFor("fr"), RECIPES);
});
