import assert from "node:assert/strict";
import { test } from "node:test";

import { fromText, toText } from "./typed";

test("an empty field is not known, and a surface keeps its unit", () => {
	assert.equal(fromText(" ", "amount"), null);
	assert.equal(fromText("x", "amount"), undefined);
	assert.equal(fromText("1.250,50", "amount"), 1250.5);
	assert.equal(fromText("48,125", "number"), 48.125);
	assert.deepEqual(fromText("lift, balcony ,", "list"), ["lift", "balcony"]);
	assert.equal(fromText("no", "yesno"), false);
	assert.equal(fromText("homes.example", "url"), undefined);
	assert.equal(toText(42, "area", true), "452");
	// what they typed comes back, whatever it is in square metres
	for (let feet = 200; feet <= 2000; feet++)
		assert.equal(
			toText(fromText(String(feet), "area", true), "area", true),
			String(feet),
		);
	assert.equal(toText(null, "amount"), "");
});
