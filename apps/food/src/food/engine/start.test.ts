import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_SETTINGS, type Settings } from "../contract";
import { offeredKcal, startingKcal } from "./start";

const body = { kg: 64, cm: 170, birthYear: 1990 };
const keep = { goal: "maintain", percentPerWeek: 0.5 } as const;

test("a first estimate from weight, height and year of birth, moved by the goal", () => {
	// at rest 640 + 1062.5 − 177.5 − 78 = 1447; × 1.5 = 2170.5
	assert.equal(startingKcal(body, keep, 2026), 2150);
	// 0.5 % of 64 kg a week is 0.32 kg: 352 kcal a day
	assert.equal(startingKcal(body, { ...keep, goal: "lose" }, 2026), 1800);
	assert.equal(startingKcal(body, { ...keep, goal: "gain" }, 2026), 2500);
});

test("nothing is said when a figure is missing, too young, or already lean and losing", () => {
	assert.equal(startingKcal({ kg: 64, cm: 170 }, keep, 2026), null);
	assert.equal(startingKcal({ ...body, birthYear: 2010 }, keep, 2026), null);
	const lean = { kg: 54, cm: 170, birthYear: 1990 };
	assert.equal(startingKcal(lean, { ...keep, goal: "lose" }, 2026), null);
	assert.equal(typeof startingKcal(lean, keep, 2026), "number");
	assert.equal(
		startingKcal({ kg: 45, cm: 145, birthYear: 1950 }, keep, 2026),
		null,
	);
});

test("Today offers it to someone who never decided, and never again after", () => {
	const with_ = (more: Partial<Settings>) =>
		offeredKcal({ ...DEFAULT_SETTINGS, ...more }, 1850);
	const none = DEFAULT_SETTINGS.targets;
	assert.equal(with_({}), 1850);
	assert.equal(with_({ trackOnly: true }), null);
	assert.equal(with_({ targets: { ...none, kcal: 2000 } }), null);
	const left = [
		...DEFAULT_SETTINGS.targetVersions,
		{ from: "2026-11-21", targets: none },
	];
	assert.equal(with_({ targetVersions: left }), null, "they left it");
	assert.equal(offeredKcal(DEFAULT_SETTINGS, null), null);
});
