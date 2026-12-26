// The everyday words: each food is in the table with its values, a word means one food only, and more words
// than that mean something else.

import assert from "node:assert/strict";
import { test } from "node:test";

import { EVERYDAY_IDS, everydayFood } from "./everyday";
import { createCiqualSource } from "./sources";

test("every food of the list is in Ciqual, with its values", () => {
	const foods = new Map(
		createCiqualSource()
			.all()
			.map((f) => [f.id, f]),
	);
	assert.equal(new Set(EVERYDAY_IDS).size, EVERYDAY_IDS.length);
	for (const id of EVERYDAY_IDS)
		assert.ok(foods.get(id)?.complete, `${id}: ${foods.get(id)?.name}`);
});

test("singular or plural, English or French, accents or not", () => {
	for (const said of ["banana", "Bananas", "banane", "BANANES"])
		assert.equal(everydayFood(said), "ciqual:13005", said);
	assert.equal(everydayFood("huile d’olive"), "ciqual:17270");
	assert.equal(everydayFood("Œufs"), "ciqual:22000");
	assert.equal(everydayFood("strawberries"), "ciqual:13014");
});

test("weighed cooked, the cooked one", () => {
	assert.equal(everydayFood("rice"), "ciqual:9100");
	assert.equal(everydayFood("rice", "cooked"), "ciqual:9104");
	assert.equal(everydayFood("banana", "cooked"), "ciqual:13005");
});

test("more words, or words with several foods behind them, are not decided here", () => {
	for (const said of ["banana bread", "cooked rice", "cheese", "chips", ""])
		assert.equal(everydayFood(said), null, said);
});
