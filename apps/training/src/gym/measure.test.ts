// How the person counts: pounds typed come back as the same pounds, the logbook always holds kilos, numbers
// follow their locale, and a day is the one where they are.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { addDays, fmtBody, fmtKg, weekStart } from "./logic";
import {
	bodyUnit,
	dayAt,
	fmtFixed,
	fmtNum,
	fromKg,
	measureOf,
	NEUTRAL,
	setMeasure,
	snapKg,
	toCm,
	toKg,
} from "./measure";

const POUNDS = measureOf({
	units: { weight: "lb", height: "ft" },
	weekStartsOn: 7,
	locale: "en-US",
	timeZone: "America/Chicago",
});
afterEach(() => setMeasure(NEUTRAL));

test("pounds typed are kilos in the logbook, and read back the same", () => {
	setMeasure(POUNDS);
	for (const lb of [2.5, 45, 47.5, 95, 132.5, 137.25, 315, 495]) {
		const kg = toKg(lb);
		assert.ok(Math.abs(kg - lb * 0.4536) < 0.1);
		assert.equal(Math.round(fromKg(kg) * 100) / 100, lb);
		// computed again from what is stored: still a weight they can type
		assert.equal(snapKg(kg), kg);
	}
	assert.match(fmtKg(toKg(137.5)), /^137\.5\slb$/);
});

test("kilos stay as they are", () => {
	assert.equal(toKg(41.25), 41.25);
	assert.equal(fromKg(41.25), 41.25);
	assert.match(fmtKg(41.25), /^41\.25\skg$/);
});

test("pounds on the bar, kilos on the scale", () => {
	setMeasure(
		measureOf({
			units: { weight: "kg", gym: "lb", height: "cm" },
			weekStartsOn: 7,
			locale: "en-CA",
		}),
	);
	assert.match(fmtKg(toKg(135)), /^135\slb$/);
	assert.match(fmtBody(toKg(71.8, bodyUnit())), /^71\.8\skg$/);
	// a profile that says one unit has it for both, as before
	setMeasure(POUNDS);
	assert.match(fmtBody(toKg(158.4, bodyUnit())), /^158\.4\slb$/);
});

test("numbers are written the person's way", () => {
	assert.equal(fmtNum(41.25), "41.25");
	assert.equal(fmtNum(41), "41");
	setMeasure({ ...NEUTRAL, locale: "de-DE" });
	assert.equal(fmtNum(41.25), "41,25");
	assert.equal(fmtFixed(41, 1), "41,0");
});

test("a waist typed in inches is kept in centimetres", () => {
	setMeasure(POUNDS);
	assert.equal(toCm(30), 76.2);
});

test("the week starts on their day", () => {
	// 10 March 2027 is a Wednesday
	assert.equal(weekStart("2027-03-10"), "2027-03-08");
	setMeasure(POUNDS);
	assert.equal(weekStart("2027-03-10"), "2027-03-07");
	assert.equal(weekStart(addDays("2027-03-07", 6)), "2027-03-07");
});

test("a moment falls on the day it was where they are", () => {
	const at = Date.parse("2027-03-10T03:00:00Z");
	setMeasure({ ...NEUTRAL, timeZone: "Europe/Lisbon" });
	assert.equal(dayAt(at), "2027-03-10");
	setMeasure(POUNDS);
	assert.equal(dayAt(at), "2027-03-09");
});
