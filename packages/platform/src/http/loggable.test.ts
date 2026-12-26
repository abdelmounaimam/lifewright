import assert from "node:assert/strict";
import { test } from "node:test";

import { loggable } from "./loggable";

test("a failed query is logged without what the person wrote", () => {
	const cause = Object.assign(new Error("duplicate key value"), {
		code: "23505",
		detail: "Key (body)=(my secret) already exists.",
	});
	const err = new Error(
		'Failed query: insert into "entries" values ($1)\nparams: my secret',
		{ cause },
	);
	const said = loggable(err);
	assert.match(said, /insert into "entries"/);
	assert.match(said, /23505: duplicate key/);
	assert.match(said, /\n\s+at /);
	assert.doesNotMatch(said, /my secret/);
	assert.equal(loggable("my secret"), "string");
});
