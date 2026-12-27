// A pay is read as the company writes it, and compared for a year only when that can be said.

import assert from "node:assert/strict";
import { test } from "node:test";

import { forAYear, payIn, theirDollar } from "./pay";

test("a pay by the hour is read as it is written, with the hours of the week", () => {
	assert.deepEqual(
		payIn(
			"Poste permanent, 37,5 h par semaine, de 27 à 31 $ de l'heure selon expérience.",
			"CAD",
		),
		{ min: 27, max: 31, currency: "CAD", per: "hour", hours: 37.5 },
	);
	assert.deepEqual(payIn("$27.50 - $31.25 an hour. 40-hour week.", "USD"), {
		min: 27.5,
		max: 31.25,
		currency: "USD",
		per: "hour",
		hours: 40,
	});
	assert.deepEqual(payIn("£12.60 per hour, 35 to 40 hours a week", null), {
		min: 12.6,
		max: 12.6,
		currency: "GBP",
		per: "hour",
	});
});

test("by the day, the month and the year", () => {
	assert.deepEqual(payIn("Salaire : 2 400 € brut par mois.", null), {
		min: 2400,
		max: 2400,
		currency: "EUR",
		per: "month",
	});
	assert.deepEqual(payIn("TJM : 450 à 500 €/jour", null), {
		min: 450,
		max: 500,
		currency: "EUR",
		per: "day",
	});
	assert.deepEqual(payIn("Salary: CA$62,000 to CA$70,000 per year", null), {
		min: 62_000,
		max: 70_000,
		currency: "CAD",
	});
	assert.equal(
		payIn("Salary range\n$62,000 - $70,000 per year", "CAD")?.max,
		70_000,
	);
	assert.deepEqual(payIn("Rémunération de 42 à 48 k€ par an", null), {
		min: 42_000,
		max: 48_000,
		currency: "EUR",
	});
	assert.deepEqual(payIn("The salary is $90,000 USD a year.", "CAD"), {
		min: 90_000,
		max: 90_000,
		currency: "USD",
	});
});

test("what is not surely the pay is not read", () => {
	for (const text of [
		"",
		"We make 27 to 31 deliveries an hour.",
		"A budget of 1 000 € par an for your training.",
		"Prime de nuit : 3 € de l'heure.",
		"We serve 40 clients a day and turn over €5,000 a month.",
		"Junior: $27 an hour. Senior: $40 an hour.",
	])
		assert.equal(payIn(text, "CAD"), null, text);
	// which dollar it is, nobody said
	assert.equal(payIn("$27 an hour", null), null);
	assert.deepEqual(["CAD", "USD", "EUR"].map(theirDollar), [
		"CAD",
		"USD",
		null,
	]);
});

test("a year is counted only when the offer lets it be, and says how", () => {
	const hour = { min: 27, max: 31, currency: "CAD", per: "hour" as const };
	assert.equal(forAYear(hour), null);
	assert.deepEqual(forAYear({ ...hour, hours: 37.5 }), {
		min: 52_650,
		max: 60_450,
		currency: "CAD",
		counted: "52 weeks of 37.5 hours",
	});
	assert.equal(forAYear({ ...hour, per: "day" }), null);
	assert.equal(forAYear({ ...hour, per: "month", max: 3000 })?.max, 36_000);
	assert.deepEqual(forAYear({ min: null, max: 50_000, currency: "EUR" }), {
		min: null,
		max: 50_000,
		currency: "EUR",
		counted: null,
	});
});
