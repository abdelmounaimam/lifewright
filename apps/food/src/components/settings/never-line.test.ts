import assert from "node:assert/strict";
import { test } from "node:test";

import { neverLine } from "./never-line";

test("Settings promises to leave dishes out only for the words the app knows", () => {
	assert.match(neverLine(["pork"], []), /leave out the dishes with it\./);
	assert.match(neverLine(["pork, zorglub"], ["zorglub"]), /but not for/);
	assert.match(neverLine(["zorglub"], ["zorglub"]), /still shown/);
	assert.match(neverLine([], []), /Every dish/);
});
