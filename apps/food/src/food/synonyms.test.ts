// The shared synonym list (synonyms.ts): the query first, then its rewrites.

import assert from "node:assert/strict";
import { test } from "node:test";

import { alternatives, SYNONYMS, sameFoodRewrites } from "./synonyms.ts";

test("alternatives: the query first, then phrase and word rewrites", () => {
	assert.deepEqual(alternatives("blanc de poulet"), [
		"blanc de poulet",
		"poulet filet",
	]);
	assert.deepEqual(alternatives("Steak haché"), ["Steak haché", "boeuf hache"]);
	assert.deepEqual(alternatives("wrap poulet"), [
		"wrap poulet",
		"tortilla poulet",
	]);
	assert.deepEqual(alternatives("2 wraps"), ["2 wraps", "2 tortilla"]);
	assert.deepEqual(alternatives("poulet cuit"), [
		"poulet cuit",
		"poulet grille",
		"poulet poele",
		"poulet roti",
	]);
	assert.deepEqual(alternatives("riz"), ["riz"]);
	assert.deepEqual(SYNONYMS.cuit, ["grille", "poele", "roti"]);
});

test("coca, coca zero and plant milks name Ciqual's foods", () => {
	assert.deepEqual(sameFoodRewrites("coca"), ["cola sucre"]);
	assert.deepEqual(sameFoodRewrites("coca zero"), [
		"cola sans sucres ajoutes avec edulcorants",
	]);
	assert.deepEqual(sameFoodRewrites("lait d'amande"), ["boisson a l amande"]);
	assert.deepEqual(sameFoodRewrites("lait de soja"), ["boisson au soja"]);
});
