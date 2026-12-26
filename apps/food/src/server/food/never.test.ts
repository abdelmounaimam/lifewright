import assert from "node:assert/strict";
import { test } from "node:test";

import { bookFor } from "#/food/recipes/book";

import module from "../../../module.json" with { type: "json" };
import { personOf } from "./me";
import { unknownNever, withoutNever } from "./never";
import { ROBIN } from "./robin";

test("the book leaves out a food by either of its names, whatever language the book is in", () => {
	const ids = (never: string, language: "en" | "fr") =>
		withoutNever(bookFor(language), [never]).map((r) => r.id);
	const pairs = [
		["bell pepper", "poivron"],
		["mint", "menthe"],
		["salmon", "saumon"],
		["red meat", "viande rouge"],
	];
	for (const [en = "", fr = ""] of pairs) {
		assert.deepEqual(ids(en, "en"), ids(fr, "en"), en);
		assert.deepEqual(ids(en, "en"), ids(en, "fr"), en);
		assert.ok(ids(en, "en").length < bookFor("en").length, en);
	}
	assert.equal(withoutNever(bookFor("en"), []), bookFor("en"));
});

test("a word nothing here knows is given back, and the setup question takes it", () => {
	const said = ["dairy and red meat", "zorglub", "rhubarb"];
	assert.deepEqual(unknownNever(said), ["zorglub"]);
	assert.deepEqual(unknownNever([]), []);
	assert.equal(
		withoutNever(bookFor("en"), ["zorglub"]).length,
		bookFor("en").length,
	);
	// a list of any words, bounded in no other way: a word nobody knows never blocks the setup
	const q = module.questions.find((x) => x.id === "neverEat");
	assert.equal(q?.type, "list");
	assert.match(q?.why ?? "", /words the app does not know/);
	assert.deepEqual(
		personOf({ ...ROBIN, answers: { neverEat: said } }).neverEat,
		said,
	);
});
