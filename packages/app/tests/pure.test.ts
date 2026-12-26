// Builds and days: the small rules without a server.

import assert from "node:assert/strict";
import { test } from "node:test";

import { type Build, buildLabel, due, isBuild, isUpdate } from "../src/build";
import { addDays, dayIn, formatDay, hourIn, isDay } from "../src/dates";

const local: Build = { id: "b2", builtAt: 1_795_000_000_000, sha: "a1b2c3d" };

test("any other build is an update, an older one too (a rollback)", () => {
	assert.equal(isUpdate(local, { ...local }), false);
	assert.equal(isUpdate(local, { id: "b3", builtAt: local.builtAt + 1 }), true);
	assert.equal(isUpdate(local, { id: "b1", builtAt: local.builtAt - 1 }), true);
	assert.equal(isBuild({ id: "b", builtAt: 1 }), true, "without a commit");
	for (const bad of [
		null,
		"x",
		{},
		{ id: "", builtAt: 1 },
		{ id: "x" },
		{ id: "x", builtAt: Number.NaN },
		{ id: "x", builtAt: 1, sha: 3 },
	])
		assert.equal(isUpdate(local, bad), false, JSON.stringify(bad));
});

test("checks are spaced out, and a clock that went back allows one", () => {
	const min = 60_000;
	assert.equal(due(0, Date.now(), 5 * min), true);
	assert.equal(due(10 * min, 12 * min, 5 * min), false);
	assert.equal(due(10 * min, 15 * min, 5 * min), true);
	assert.equal(due(10 * min, 5 * min, 5 * min), true);
});

test("a build in words, in the person's format and time zone", () => {
	const build = { id: "x", builtAt: Date.UTC(2026, 10, 19, 9, 32) };
	const label = (locale: string, timeZone: string, year: number) =>
		buildLabel(build, { locale, timeZone }, new Date(Date.UTC(year, 11, 1)));
	assert.equal(label("en-GB", "UTC", 2026), "19 Nov, 09:32");
	assert.equal(label("en-GB", "Asia/Tokyo", 2026), "19 Nov, 18:32");
	assert.match(label("en-US", "UTC", 2027), /Nov 19, 2026/);
});

test("a day belongs to a time zone", () => {
	const at = new Date("2026-04-09T22:30:00Z");
	assert.equal(dayIn("UTC", at), "2026-04-09");
	assert.equal(dayIn("Asia/Tokyo", at), "2026-04-10");
	assert.equal(dayIn("America/Los_Angeles", at), "2026-04-09");
	assert.equal(hourIn("Asia/Tokyo", at), 7);
	assert.equal(hourIn("UTC", new Date("2026-04-09T00:10:00Z")), 0);
});

test("days are real, move by the calendar, and are written in the person's format", () => {
	assert.ok(isDay("2028-02-29"));
	for (const bad of ["2026-02-29", "2026-13-01", "26-01-01", "2026-1-1", ""])
		assert.ok(!isDay(bad), bad);
	assert.equal(addDays("2026-03-28", 2), "2026-03-30");
	assert.equal(addDays("2026-01-01", -1), "2025-12-31");
	assert.equal(formatDay("2026-04-09", "en-GB"), "Thu 9 Apr");
	assert.equal(formatDay("2026-04-09", "en-US"), "Thu, Apr 9");
});
