import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatFor, KG_PER_LB, NBSP, NNBSP } from "./format";
import { plain } from "./test-kit";

const metric = { weight: "kg", energy: "kcal" } as const;
/** the same figures in three places: groups and decimals change, never the value */
const british = formatFor({ locale: "en-GB", units: metric });
const french = formatFor({ locale: "fr-FR", units: metric });
const american = formatFor({
	locale: "en-US",
	units: { weight: "lb", energy: "kcal" },
});
const australian = formatFor({
	locale: "en-AU",
	units: { weight: "kg", energy: "kJ" },
});

describe("the units they count in", () => {
	it("energy in kJ: shown converted, typed back to kcal", () => {
		assert.equal(australian.fmtKcal(1000), `4,184${NBSP}kJ`);
		assert.equal(australian.fmtEnergy(250), "1,046");
		assert.equal(australian.kcalFrom(4184), 1000);
		assert.equal(british.kcalFrom(640), 640);
		for (const typed of [500, 1234, 8790])
			assert.equal(
				Math.round(australian.energyOf(australian.kcalFrom(typed))),
				typed,
			);
	});
	it("an estimate in kJ is rounded too, never falsely precise", () => {
		assert.equal(british.fmtAbout(2150), `2,150${NBSP}kcal`);
		assert.equal(australian.fmtAbout(2150), `9,000${NBSP}kJ`);
	});
	it("body weight in lb: what they typed is what they read", () => {
		assert.equal(american.fmtKg(100 * KG_PER_LB), `100.0${NBSP}lb`);
		for (const typed of [98.6, 142.3, 205])
			assert.equal(
				american.fmtWeight(american.kgFrom(typed)),
				typed.toFixed(1),
			);
		assert.equal(plain(american.fmtRate(-0.5)), "-1.1 lb/week");
		assert.equal(plain(american.fmtGPerKg(2)), "0.91 g/lb");
	});
	it("a day is written in the order of their English, else day first", () => {
		assert.equal(british.fmtDay("2026-09-03"), "3 Sep");
		assert.equal(american.fmtDay("2026-09-03"), "Sep 3");
		assert.equal(french.fmtDay("2026-09-03"), "3 Sep");
	});
});

describe("French numbers", () => {
	const { fmtKcal, fmtInt, fmtNumber, fmtGrams, fmtPercent } = french;
	it("thousands use U+202F, units U+00A0", () => {
		assert.equal(fmtKcal(1640), `1${NNBSP}640${NBSP}kcal`);
		assert.equal(fmtInt(1_234_567), `1${NNBSP}234${NNBSP}567`);
	});
	it("comma decimals, U+2212 minus, no negative zero", () => {
		assert.equal(fmtNumber(12.5, 1), "12,5");
		assert.equal(plain(fmtNumber(-1250.25, 1)), "-1 250,3");
		assert.equal(fmtNumber(-0.04, 1), "0,0");
		assert.equal(plain(fmtGrams(8.46)), "8,5 g");
		assert.equal(plain(fmtPercent(0.734)), "73 %");
	});
});

const {
	fmtGPerKg,
	fmtGrams,
	fmtInt,
	fmtKcal,
	fmtKg,
	fmtKgDelta,
	fmtNumber,
	fmtPercent,
	fmtQuantity,
	fmtRate,
	parseDecimal,
} = british;

describe("English numbers", () => {
	it("thousands use a comma, units U+00A0", () => {
		assert.equal(fmtKcal(1640), `1,640${NBSP}kcal`);
		assert.equal(fmtInt(1_234_567), "1,234,567");
		assert.equal(fmtInt(999), "999");
	});
	it("rounds kcal, never shows decimals", () => {
		assert.equal(plain(fmtKcal(1639.6)), "1,640 kcal");
		assert.equal(plain(fmtKcal(0.4)), "0 kcal");
	});
	it("point decimals, U+2212 minus, no negative zero", () => {
		assert.equal(fmtNumber(12.5, 1), "12.5");
		assert.equal(plain(fmtNumber(-1250.25, 1)), "-1,250.3");
		assert.equal(fmtNumber(-0.04, 1), "0.0");
		assert.equal(fmtNumber(Number.NaN), "?");
	});
	it("grams: whole from 10 g, one decimal from 0.5 to 10 g, < 0.5 g below", () => {
		assert.equal(plain(fmtGrams(142.4)), "142 g");
		assert.equal(plain(fmtGrams(10)), "10 g");
		assert.equal(plain(fmtGrams(9.96)), "10 g");
		assert.equal(plain(fmtGrams(8.46)), "8.5 g");
		assert.equal(plain(fmtGrams(5)), "5 g");
		assert.equal(plain(fmtGrams(0.5)), "0.5 g");
		assert.equal(plain(fmtGrams(0.3)), "< 0.5 g");
		assert.equal(plain(fmtGrams(0)), "0 g");
	});
	it("grams: whole only when not precise", () => {
		assert.equal(plain(fmtGrams(8.46, { precise: false })), "8 g");
		assert.equal(plain(fmtGrams(0.3, { precise: false })), "0 g");
		assert.equal(plain(fmtGrams(1234.4, { precise: false })), "1,234 g");
	});
	it("kg, kg deltas and percents", () => {
		assert.equal(plain(fmtKg(63.25)), "63.3 kg");
		assert.equal(plain(fmtKg(80)), "80.0 kg");
		assert.equal(plain(fmtKgDelta(0.42)), "+0.4 kg");
		assert.equal(plain(fmtKgDelta(-0.3)), "-0.3 kg");
		assert.equal(plain(fmtKgDelta(0.01)), "0.0 kg");
		assert.equal(plain(fmtRate(-0.3)), "-0.3 kg/week");
		assert.equal(fmtRate(-0.3), `\u22120.3${NBSP}kg/week`); // a real minus sign
		assert.equal(plain(fmtRate(0.24)), "+0.2 kg/week");
		assert.equal(plain(fmtRate(-0.04)), "0.0 kg/week");
		assert.equal(plain(fmtGPerKg(1.94)), "1.9 g/kg");
		assert.equal(plain(fmtPercent(0.734)), "73%");
		assert.equal(plain(fmtPercent(1.25)), "125%");
	});
});

describe("fmtQuantity", () => {
	it("base units", () => {
		assert.equal(plain(fmtQuantity(150, "g")), "150 g");
		assert.equal(plain(fmtQuantity(13.5, "g")), "13.5 g");
		assert.equal(plain(fmtQuantity(250, "ml")), "250 ml");
		assert.equal(plain(fmtQuantity(1500, "ml")), "1,500 ml");
	});
	it("servings", () => {
		assert.equal(
			plain(fmtQuantity(1, "serving", "1 pot (125 g)")),
			"1 pot (125 g)",
		);
		assert.equal(
			plain(fmtQuantity(2, "serving", "1 pot (125 g)")),
			"2 × pot (125 g)",
		);
		assert.equal(
			plain(fmtQuantity(0.5, "serving", "1 pot (125 g)")),
			"0.5 × pot (125 g)",
		);
		assert.equal(plain(fmtQuantity(1, "serving", "Slice")), "1 × Slice");
		assert.equal(plain(fmtQuantity(2, "serving", null)), "2 servings");
		assert.equal(plain(fmtQuantity(1, "serving")), "1 serving");
	});
});

describe("parseDecimal", () => {
	it("accepts comma, point, thousands and typing states", () => {
		assert.equal(parseDecimal("12,5"), 12.5);
		assert.equal(parseDecimal("12.5"), 12.5);
		assert.equal(parseDecimal(" 150 "), 150);
		assert.equal(parseDecimal(",5"), 0.5);
		assert.equal(parseDecimal("12,"), 12);
		assert.equal(parseDecimal("1 000"), 1000);
		assert.equal(parseDecimal(`1${NNBSP}000,5`), 1000.5);
		assert.equal(parseDecimal("0"), 0);
	});
	it("three digits after the separator that groups thousands there", () => {
		assert.equal(british.parseDecimal("1,500"), 1500);
		assert.equal(british.parseDecimal("1,500.5"), 1500.5);
		assert.equal(french.parseDecimal("1,500"), 1.5);
		assert.equal(british.parseDecimal("1.500"), 1.5);
	});
	it("reads back what the format writes", () => {
		for (const f of [british, french, american, australian])
			for (const n of [0.25, 13.5, 1234.5, 20500])
				assert.equal(f.parseDecimal(f.fmtAmount(n)), n);
	});
	it("rejects garbage", () => {
		for (const bad of [
			"",
			" ",
			"abc",
			"12a",
			"-5",
			"+5",
			"1,2,3",
			"1.000,5",
			"1e3",
			",",
			"12 5",
			"Infinity",
		])
			assert.equal(parseDecimal(bad), null, bad);
	});
});
