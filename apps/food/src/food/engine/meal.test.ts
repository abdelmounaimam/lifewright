import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	addDays,
	dayInTz,
	dayRange,
	daysBetween,
	isDay,
	diaryDay,
	suggestMeal,
	wallClock,
} from "./meal";

/** one hour ahead of UTC, two in summer */
const BERLIN = "Europe/Berlin";
const at = (iso: string) => new Date(iso);

describe("suggestMeal and diaryDay (Europe/Berlin)", () => {
	it("boundaries in winter (UTC+1)", () => {
		assert.equal(suggestMeal(at("2026-11-21T02:59:00Z"), BERLIN), "snack"); // 03:59, late snack
		assert.equal(suggestMeal(at("2026-11-21T03:00:00Z"), BERLIN), "breakfast"); // 04:00
		assert.equal(suggestMeal(at("2026-11-21T09:29:00Z"), BERLIN), "breakfast"); // 10:29
		assert.equal(suggestMeal(at("2026-11-21T09:30:00Z"), BERLIN), "lunch"); // 10:30
		assert.equal(suggestMeal(at("2026-11-21T13:59:59Z"), BERLIN), "lunch"); // 14:59
		assert.equal(suggestMeal(at("2026-11-21T14:00:00Z"), BERLIN), "snack"); // 15:00
		assert.equal(suggestMeal(at("2026-11-21T17:29:00Z"), BERLIN), "snack"); // 18:29
		assert.equal(suggestMeal(at("2026-11-21T17:30:00Z"), BERLIN), "dinner"); // 18:30
		assert.equal(suggestMeal(at("2026-11-21T22:59:00Z"), BERLIN), "dinner"); // 23:59
		assert.equal(suggestMeal(at("2026-11-21T23:00:00Z"), BERLIN), "snack"); // 00:00 next day
	});
	it("boundaries in summer (UTC+2)", () => {
		assert.equal(suggestMeal(at("2026-07-01T08:29:00Z"), BERLIN), "breakfast"); // 10:29
		assert.equal(suggestMeal(at("2026-07-01T08:30:00Z"), BERLIN), "lunch"); // 10:30
		assert.equal(suggestMeal(at("2026-07-01T16:29:00Z"), BERLIN), "snack"); // 18:29
		assert.equal(suggestMeal(at("2026-07-01T16:30:00Z"), BERLIN), "dinner"); // 18:30
	});
	it("DST change days", () => {
		// 29/03/2026: clocks go 02:00 -> 03:00. 08:30Z is 10:30 local (UTC+2).
		assert.equal(suggestMeal(at("2026-03-29T08:29:00Z"), BERLIN), "breakfast");
		assert.equal(suggestMeal(at("2026-03-29T08:30:00Z"), BERLIN), "lunch");
		// 25/10/2026: clocks go 03:00 -> 02:00. 09:30Z is 10:30 local (UTC+1).
		assert.equal(suggestMeal(at("2026-10-25T09:29:00Z"), BERLIN), "breakfast");
		assert.equal(suggestMeal(at("2026-10-25T09:30:00Z"), BERLIN), "lunch");
		assert.equal(suggestMeal(at("2026-10-25T17:30:00Z"), BERLIN), "dinner");
	});
	it("another time zone", () => {
		assert.equal(suggestMeal(at("2026-11-21T09:30:00Z"), "UTC"), "breakfast");
		assert.equal(
			suggestMeal(at("2026-11-21T12:00:00Z"), "America/New_York"),
			"breakfast",
		);
	});
	it("between 00:00 and 04:00 the proposed day is the day before", () => {
		assert.equal(diaryDay(at("2026-11-21T22:59:00Z"), BERLIN), "2026-11-21"); // 23:59
		assert.equal(diaryDay(at("2026-11-21T23:30:00Z"), BERLIN), "2026-11-21"); // 00:30 on the 22nd
		assert.equal(diaryDay(at("2026-11-22T02:59:00Z"), BERLIN), "2026-11-21"); // 03:59
		assert.equal(diaryDay(at("2026-11-22T03:00:00Z"), BERLIN), "2026-11-22"); // 04:00
		assert.equal(diaryDay(at("2027-01-01T00:30:00Z"), BERLIN), "2026-12-31"); // 01:30, new year
	});
	it("diaryDay on DST change nights", () => {
		// 29/03/2026 02:00 does not exist: 01:59 UTC+1 is 00:59Z, 03:00 UTC+2 is 01:00Z, 04:00 is 02:00Z
		assert.equal(diaryDay(at("2026-03-29T01:30:00Z"), BERLIN), "2026-03-28"); // 03:30 local
		assert.equal(diaryDay(at("2026-03-29T02:00:00Z"), BERLIN), "2026-03-29"); // 04:00 local
		// 25/10/2026 02:00 to 03:00 happens twice; 04:00 local is 03:00Z
		assert.equal(diaryDay(at("2026-10-25T02:59:00Z"), BERLIN), "2026-10-24"); // 03:59 local
		assert.equal(diaryDay(at("2026-10-25T03:00:00Z"), BERLIN), "2026-10-25"); // 04:00 local
	});
});

describe("dayInTz", () => {
	it("midnight there, not UTC midnight", () => {
		assert.equal(dayInTz(at("2026-11-21T22:59:59Z"), BERLIN), "2026-11-21");
		assert.equal(dayInTz(at("2026-11-21T23:00:00Z"), BERLIN), "2026-11-22");
		assert.equal(dayInTz(at("2026-07-01T21:59:59Z"), BERLIN), "2026-07-01");
		assert.equal(dayInTz(at("2026-07-01T22:00:00Z"), BERLIN), "2026-07-02");
	});
	it("DST change days", () => {
		assert.equal(dayInTz(at("2026-03-28T23:00:00Z"), BERLIN), "2026-03-29"); // 00:00 UTC+1
		assert.equal(dayInTz(at("2026-03-29T21:59:00Z"), BERLIN), "2026-03-29"); // 23:59 UTC+2
		assert.equal(dayInTz(at("2026-03-29T22:00:00Z"), BERLIN), "2026-03-30");
		assert.equal(dayInTz(at("2026-10-24T22:00:00Z"), BERLIN), "2026-10-25"); // 00:00 UTC+2
		assert.equal(dayInTz(at("2026-10-25T22:59:00Z"), BERLIN), "2026-10-25"); // 23:59 UTC+1
		assert.equal(dayInTz(at("2026-10-25T23:00:00Z"), BERLIN), "2026-10-26");
		assert.equal(wallClock(at("2026-10-25T00:30:00Z"), BERLIN).minutes, 150); // first 02:30
		assert.equal(wallClock(at("2026-10-25T01:30:00Z"), BERLIN).minutes, 150); // second 02:30
	});
	it("year end", () => {
		assert.equal(dayInTz(at("2026-12-31T23:30:00Z"), BERLIN), "2027-01-01");
		assert.equal(dayInTz(at("2026-12-31T23:30:00Z"), "UTC"), "2026-12-31");
	});
});

describe("day arithmetic", () => {
	it("addDays across months, years and DST", () => {
		assert.equal(addDays("2026-11-30", 1), "2026-12-01");
		assert.equal(addDays("2026-12-31", 1), "2027-01-01");
		assert.equal(addDays("2026-03-01", -1), "2026-02-28");
		assert.equal(addDays("2028-03-01", -1), "2028-02-29");
		assert.equal(addDays("2026-03-28", 2), "2026-03-30");
		assert.equal(addDays("2026-10-24", 2), "2026-10-26");
	});
	it("daysBetween and dayRange", () => {
		assert.equal(daysBetween("2026-11-15", "2026-11-21"), 6);
		assert.equal(daysBetween("2026-11-21", "2026-11-15"), -6);
		assert.equal(daysBetween("2026-03-28", "2026-03-30"), 2);
		assert.deepEqual(dayRange("2026-10-24", "2026-10-26"), [
			"2026-10-24",
			"2026-10-25",
			"2026-10-26",
		]);
		assert.deepEqual(dayRange("2026-10-26", "2026-10-24"), []);
	});
	it("isDay", () => {
		assert.ok(isDay("2026-11-21"));
		assert.ok(!isDay("2026-02-30"));
		assert.ok(!isDay("2026-11-21T00:00"));
		assert.ok(!isDay("21/11/2026"));
	});
});
