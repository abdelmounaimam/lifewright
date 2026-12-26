// Recurring charges: a stopped charge and what replaced it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { engine } from "./index";
import { moved } from "./test-kit";

describe("a replaced charge frees nothing: the engine says what replaced it", () => {
	it("20 Nov 2026: the old rent and the old gym have their replacement; the pass just stopped", () => {
		const items = engine.recurring(moved("2026-11-20"));
		const by = (m: string) => items.find((r) => r.merchant === m);
		assert.equal(by("Old Mill Lettings")?.stopped, true);
		assert.equal(by("Old Mill Lettings")?.replacedBy, "Northside Lettings");
		assert.equal(by("Corner Gym")?.replacedBy, "Peak Gym");
		assert.equal(by("City Transport Pass")?.stopped, true);
		assert.equal(by("City Transport Pass")?.replacedBy, null);
		for (const r of items.filter((x) => !x.stopped))
			assert.equal(r.replacedBy, null, r.merchant);
	});
});
