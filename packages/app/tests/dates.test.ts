import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, dayIn, daysBetween, isDay, weekOf } from "../src/dates.ts";

test("days pass months, years and the change of the clocks", () => {
	assert.equal(addDays("2026-11-30", 1), "2026-12-01");
	assert.equal(addDays("2026-12-31", 1), "2027-01-01");
	assert.equal(addDays("2026-03-01", -1), "2026-02-28");
	assert.equal(addDays("2028-03-01", -1), "2028-02-29");
	assert.equal(addDays("2026-10-24", 2), "2026-10-26");
	assert.equal(daysBetween("2026-11-15", "2026-11-21"), 6);
	assert.equal(daysBetween("2026-11-21", "2026-11-15"), -6);
	assert.equal(daysBetween("2026-03-28", "2026-03-30"), 2);
});

test("only a day of the calendar is one", () => {
	assert.ok(isDay("2026-11-21"));
	for (const no of [
		"2026-02-30",
		"2026-13-01",
		"2026-11-21T00:00",
		"21/11/2026",
	])
		assert.ok(!isDay(no), no);
});

test("a week starts on the day it starts for them", () => {
	assert.equal(weekOf("2026-06-14", 1), "2026-06-08");
	assert.equal(weekOf("2026-06-14", 7), "2026-06-14");
	assert.equal(weekOf("2026-06-14", 0), "2026-06-14");
});

test("the day is the one of the place", () => {
	const at = new Date("2026-06-14T23:30:00Z");
	assert.equal(dayIn("UTC", at), "2026-06-14");
	assert.equal(dayIn("Asia/Tokyo", at), "2026-06-15");
});
