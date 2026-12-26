import assert from "node:assert/strict";
import { test } from "node:test";

import {
	dayLabels,
	fitSize,
	LABEL_CHARS,
	LABEL_MIN_PX,
	labelCandidates,
} from "./label.ts";
import { TEST_DAYS } from "./plan.test-util.ts";

const day = (name: string, short = name) => ({ id: name, name, short });
const one = (name: string, short?: string) =>
	dayLabels([day(name, short)])[name];

test("a name that fits is kept as written", () => {
	for (const n of ["Upper A", "Lower A", "Push", "Pull B", "Glutes A"])
		assert.equal(one(n), n);
});

test("long names get a gym shorthand within the budget", () => {
	assert.equal(one("Shoulders"), "Delts");
	assert.equal(one("Arms & Back"), "Arms");
	assert.equal(one("Lower Body"), "Lower");
	assert.equal(one("Full Body B"), "Full B");
	assert.equal(one("Back & Biceps"), "Back");
	assert.equal(one("Back and Biceps"), "Back");
	assert.equal(one("Chest & Back A"), "Chest A");
	assert.equal(one("Leg Day"), "Leg Day");
	assert.equal(one("Upper Body Day"), "Upper");
	assert.equal(one("Hamstrings A"), "Hams A");
	assert.equal(one("Posterior Chain A"), "Post A");
});

test("a curated short label wins, a short equal to the name does not", () => {
	// a plan: "Arms & Back" curated as "Pull"
	assert.equal(one("Arms & Back", "Pull"), "Pull");
	assert.equal(one("Shoulders", "Shoulders"), "Delts");
	assert.equal(one("Shoulders", ""), "Delts");
});

test("the measure decides: a name shown whole when it fits", () => {
	const wide = (t: string) => t.length <= 9;
	assert.equal(dayLabels([day("Shoulders")], wide).Shoulders, "Shoulders");
	const none = () => false;
	// nothing fits: the most compact candidate
	assert.equal(
		dayLabels([day("Back & Biceps")], none)["Back & Biceps"],
		"Back",
	);
});

test("two days never read the same", () => {
	const l = dayLabels([day("Chest & Back"), day("Chest & Arms")]);
	assert.notEqual(l["Chest & Back"], l["Chest & Arms"]);
	const d = dayLabels([day("Shoulders"), day("Delts")]);
	assert.deepEqual(d, { Shoulders: "Shoulders", Delts: "Delts" });
});

test("every label of a plan is within the budget", () => {
	const l = dayLabels(TEST_DAYS);
	for (const d of TEST_DAYS) {
		assert.ok(l[d.id].length <= LABEL_CHARS, l[d.id]);
		assert.equal(l[d.id], d.short);
	}
});

test("candidates go from the name to the most compact, without repeats", () => {
	const c = labelCandidates("Back & Biceps");
	assert.equal(c[0], "Back & Biceps");
	assert.equal(c.at(-1), "Back");
	assert.equal(new Set(c).size, c.length);
	assert.deepEqual(labelCandidates("  Push  "), ["Push"]);
});

test("fitSize shrinks to 11.5px at most, then gives up", () => {
	assert.equal(LABEL_MIN_PX, 11.5);
	assert.equal(fitSize(50, 56), 13);
	const px = fitSize(58.9 * (13 / 12), 60);
	assert.ok(px !== null && px >= 12 && px < 13);
	assert.equal(fitSize(80, 56), null);
});

// "Shoulders" in the app's font (600, 13px) measures 63.8px. The room of a label in a strip of five
// cells, 2px side padding, a pixel spare: 61.8px at 390, 58.8px at 375, 47.8px at 320.
test("Shoulders is written whole from 375px up, Delts only at 320px", () => {
	const PER_CHAR = 63.8 / "Shoulders".length;
	const width = (t: string) => t.length * PER_CHAR;
	const at = (room: number) =>
		dayLabels(
			[day("Upper A"), day("Arms"), day("Shoulders"), day("Lower A")],
			(t) => fitSize(width(t), room) !== null,
		).Shoulders;
	assert.equal(at(61.8), "Shoulders");
	assert.equal(fitSize(63.8, 61.8), 12.5);
	assert.equal(at(58.8), "Shoulders");
	assert.equal(fitSize(63.8, 58.8), 11.75);
	assert.equal(at(47.8), "Delts");
});
