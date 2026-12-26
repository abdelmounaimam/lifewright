// A number is what was typed, whatever its marks, and nothing when it could be two.

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseNumber, plural } from "../src/numbers";

const reads = (
	cases: [string, number | null][],
	o?: Parameters<typeof parseNumber>[1],
) => {
	for (const [typed, n] of cases)
		assert.equal(parseNumber(typed, o), n, `${typed} ${o?.locale ?? ""}`);
};

test("read the way people write it, without knowing where they are", () => {
	reads([
		["850", 850],
		[" 150 ", 150],
		["850,50", 850.5],
		["850.5", 850.5],
		["1 250,50", 1250.5],
		["1,250.50", 1250.5],
		["1.250,50", 1250.5],
		["45'000", 45_000],
		["£1,250", 1250],
		["45\u202f000,00 €", 45_000],
		["1.250", 1250],
		["1,250,000", 1_250_000],
		["12,50,000", 1_250_000],
		["48.123456", 48.123456],
		["0.125", 0.125],
		["0", 0],
		["45k", 45_000],
		["45,5 k", 45_500],
		["45.500k", 45_500],
	]);
});

test("half typed is read, another thing is not", () => {
	reads([
		[",5", 0.5],
		["12,", 12],
		["", null],
		[" ", null],
		[",", null],
		["k", null],
		["12a", null],
		["about 800", null],
		["12 5", null],
		["12.5.0", null],
		["45.000.50", null],
		["1,2,3", null],
		["1’250.–", null],
		["45-50", null],
		["-5", null],
		["+5", null],
		["1e3", null],
		["Infinity", null],
	]);
});

test("the locale says what three digits after a mark are", () => {
	reads(
		[
			["1,500", 1500],
			["1.500", 1.5],
			["1,500.5", 1500.5],
			["1 234,56", 1234.56],
			// the comma groups here: this was written for somewhere else
			["1.000,5", null],
			["1.250.000", null],
		],
		{ locale: "en-GB" },
	);
	reads(
		[
			["1,500", 1.5],
			["1.500", 1.5],
			["1\u202f000,5", 1000.5],
			["1.250,50", 1250.5],
		],
		{ locale: "fr-FR" },
	);
	reads([["1.500", 1500]], { locale: "de-DE" });
	reads([["12,50,000", 1_250_000]], { locale: "en-IN" });
});

test("more decimals than there can be is a slip", () => {
	reads(
		[
			["12.5", 12.5],
			["12,345", null],
			["4,5000", null],
		],
		{ locale: "fr-FR", decimals: 2 },
	);
	reads(
		[
			["1200", 1200],
			["12.5", null],
		],
		{ decimals: 0 },
	);
});

test("one thing has no s, and a word may have its own plural", () => {
	assert.equal(plural(1, "day"), "1 day");
	assert.equal(plural(0, "day"), "0 days");
	assert.equal(plural(3, "company", "companies"), "3 companies");
});
