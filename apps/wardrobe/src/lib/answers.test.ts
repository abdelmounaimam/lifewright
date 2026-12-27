import assert from "node:assert/strict";
import { test } from "node:test";

import { changed, linesOf } from "./answers";

test("an empty field is not said, never an empty answer", () => {
	assert.equal(linesOf(""), null);
	assert.equal(linesOf(" \n "), null);
	assert.deepEqual(linesOf("Work\n\n going out "), ["Work", "going out"]);
});

test("only what was touched is written", () => {
	const before = { side: "women", occasions: ["work"], refuses: null };
	const next = { side: "women", occasions: ["work"], refuses: null };
	assert.deepEqual(changed(next, before), {});
	assert.deepEqual(changed({ ...next, refuses: ["heels"] }, before), {
		refuses: ["heels"],
	});
	// taken back is a change too
	assert.deepEqual(changed({ ...next, occasions: null }, before), {
		occasions: null,
	});
});
