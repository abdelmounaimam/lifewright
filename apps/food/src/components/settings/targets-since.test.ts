// The Targets card says where the targets come from.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	DEFAULT_SETTINGS,
	DEFAULT_TARGETS,
	FIRST_DAY,
	type TargetVersion,
} from "#/food/contract";
import { FORMAT } from "#/food/engine/test-kit";

import { targetsSince } from "./targets-since.ts";

test("targets from the answers say so, a chosen one its date, none says nothing", () => {
	const since = (v: TargetVersion[]) => targetsSince(FORMAT, v);
	const answered = {
		from: FIRST_DAY,
		targets: { ...DEFAULT_TARGETS, kcal: 2100 },
	};
	assert.equal(since(DEFAULT_SETTINGS.targetVersions), "");
	assert.equal(since([answered]), ", from your answers");
	assert.equal(
		since([
			answered,
			{ from: "2026-11-15", targets: { ...DEFAULT_TARGETS, kcal: 1950 } },
		]),
		", since 15 Nov 2026",
	);
	assert.equal(since([]), "");
});
