// The bounds of a write, shared by the data layer, the MCP and the screens.

import assert from "node:assert/strict";
import { test } from "node:test";

import { FORMAT } from "#/food/engine/test-kit";
import { LOG_BOUNDS as fromServer } from "#/server/food/util";

import {
	firstLogDay,
	LOG_BOUNDS,
	lastLogDay,
	WEIGHT_KG,
	weightPointFix,
	weightInRange,
} from "./bounds.ts";

test("one rule, a day ahead and a year back, with its two days", () => {
	assert.deepEqual(LOG_BOUNDS, { aheadDays: 1, backDays: 365 });
	assert.equal(
		fromServer,
		LOG_BOUNDS,
		"the data layer re-exports the same object",
	);
	assert.equal(lastLogDay("2026-11-21"), "2026-11-22");
	assert.equal(firstLogDay("2026-11-21"), "2025-11-21");
	// across a month and a leap day
	assert.equal(lastLogDay("2026-11-30"), "2026-12-01");
	assert.equal(firstLogDay("2028-03-01"), "2027-03-02");
});

test("one weight bound, 30 to 300 kg, and the decimal fix", () => {
	assert.deepEqual(WEIGHT_KG, { min: 30, max: 300 });
	assert.equal(weightInRange(30), true);
	assert.equal(weightInRange(300), true);
	assert.equal(weightInRange(29.9), false);
	assert.equal(weightInRange(300.1), false);
	assert.equal(weightInRange(Number.NaN), false);
	// 642 typed for 64.2: the chip offers 64.2
	assert.equal(weightPointFix(642, FORMAT), 64.2);
	assert.equal(weightPointFix(1200, FORMAT), 120);
	// in range already, or nothing in range by 10, or a decimal that is not a lost decimal
	assert.equal(weightPointFix(64.2, FORMAT), null);
	assert.equal(weightPointFix(6420, FORMAT), null);
	assert.equal(weightPointFix(12, FORMAT), null);
	assert.equal(weightPointFix(642.5, FORMAT), null);
	assert.equal(weightPointFix(null, FORMAT), null);
});
