import assert from "node:assert/strict";
import { test } from "node:test";

import { amountSource, axisNumber, figureParts, readAmount } from "./amounts";
import { formatFor } from "./money";

const pounds = formatFor({ locale: "en-GB", currency: "GBP" });
const euros = formatFor({ locale: "fr-FR", currency: "EUR" });
const yen = formatFor({ locale: "ja-JP", currency: "JPY" });
const francs = formatFor({ locale: "de-CH", currency: "CHF" });

test("a symbol before the number stays with it, one after becomes the unit", () => {
	assert.deepEqual(figureParts(pounds.whole(123_400), pounds), {
		value: "£1,234",
		suffix: undefined,
	});
	const e = figureParts(euros.money(-1_234_50), euros);
	assert.equal(e.unit, "€");
	assert.match(e.value, /^−1\s234,50$/u);
	assert.equal(figureParts(yen.money(1234), yen).unit, undefined);
});

test("what follows an amount is the suffix", () => {
	assert.deepEqual(figureParts(`${pounds.whole(3400)} / day`, pounds), {
		value: "£34",
		suffix: "/ day",
	});
	assert.equal(
		figureParts(`${euros.whole(3400)} / day`, euros).suffix,
		"/ day",
	);
});

test("a percentage and a count of months", () => {
	assert.deepEqual(figureParts("37%", pounds), {
		value: "37",
		unit: "%",
		suffix: undefined,
	});
	assert.equal(figureParts("37 %", euros).unit, "%");
	assert.equal(figureParts("2.1 months", pounds).unit, "months");
});

test("an amount is found in a sentence, and no word around it", () => {
	const all = [pounds, euros, yen, francs];
	for (const f of all) {
		const amount = f.money(1_234_500);
		const m = new RegExp(amountSource(f), "u").exec(
			`take ${amount}, then wait`,
		);
		assert.equal(m?.[0], amount);
	}
});

test("an amount is read back with its sign", () => {
	for (const f of [pounds, euros, yen, francs])
		assert.equal(readAmount(f.money(-5_000), f), -5_000);
	assert.equal(readAmount("nothing", pounds), null);
});

test("an axis has short numbers", () => {
	assert.equal(axisNumber(-1500, pounds), "−1.5k");
	assert.equal(axisNumber(500, euros), "500");
	assert.equal(axisNumber(0, pounds), "0");
});
