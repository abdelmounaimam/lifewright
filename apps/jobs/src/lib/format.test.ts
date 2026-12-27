import assert from "node:assert/strict";
import { test } from "node:test";

import { formatFor } from "./format";

test("a day of another year is written with its year when it is far", () => {
	const f = formatFor({
		locale: "en-GB",
		currency: "GBP",
		today: "2026-06-10",
	});
	assert.equal(f.day("2026-04-09"), "Thu 9 Apr");
	assert.match(f.day("2021-04-09"), /2021$/);
	assert.doesNotMatch(f.day("2025-12-22"), /2025/, "a near day needs none");
	assert.match(f.shortDay("2021-04-09"), /2021$/);
	assert.equal(f.until("2026-06-10"), "today");
	assert.match(f.until("2026-06-09"), /^it was for/);
	assert.match(f.until("2026-06-11"), /^until/);
});
