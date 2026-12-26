import assert from "node:assert/strict";
import { test } from "node:test";

import { formatFor, NBSP } from "#/food/engine";
import { FORMAT } from "#/food/engine/test-kit";

import { weightHint, weightJump } from "./weight-check";

const kg = (s: string) => s.replaceAll(" kg", `${NBSP}kg`);

test("a weigh-in far from the trend asks, near it does not", () => {
	const w = { trendKg: 64.3, latestKg: 64.0, weighIns: 12 };
	const j = weightJump(FORMAT, 55.6, w);
	assert.ok(j);
	assert.equal(j.ref, "trend");
	assert.equal(
		j.message,
		kg("55.6 kg is 8.7 kg from your trend. Save anyway?"),
	);
	assert.equal(weightJump(FORMAT, 63.5, w), null);
	assert.equal(weightJump(FORMAT, 67.3, w), null); // 3.0 kg: not more than 3
	assert.ok(weightJump(FORMAT, 67.4, w));
});

test("under 5 weigh-ins the last weigh-in is the reference", () => {
	const w = { trendKg: 64, latestKg: 63.6, weighIns: 3 };
	const j = weightJump(FORMAT, 73.6, w);
	assert.ok(j);
	assert.equal(j.ref, "last");
	assert.equal(
		j.message,
		kg("73.6 kg is 10.0 kg from your last weigh-in. Save anyway?"),
	);
	assert.equal(weightJump(FORMAT, 62.1, w), null);
});

test("nothing to compare to: the first weigh-in never asks", () => {
	assert.equal(
		weightJump(FORMAT, 55.6, { trendKg: null, latestKg: null, weighIns: 0 }),
		null,
	);
});

test("a weight on its way is never an error; the reason waits for blur, the decimal fix does not", () => {
	// "6" on the way to 64.2: Save off, nothing said
	assert.deepEqual(weightHint(FORMAT, 6, false), { message: false, fix: null });
	// they left the field on "6": now the reason shows
	assert.deepEqual(weightHint(FORMAT, 6, true), { message: true, fix: null });
	// 642: the point was lost, the chip shows at once, the message only after blur
	assert.deepEqual(weightHint(FORMAT, 642, false), {
		message: false,
		fix: 64.2,
	});
	assert.deepEqual(weightHint(FORMAT, 642, true), { message: true, fix: 64.2 });
	assert.deepEqual(weightHint(FORMAT, 64.2, true), {
		message: false,
		fix: null,
	});
	assert.deepEqual(weightHint(FORMAT, null, true), {
		message: false,
		fix: null,
	});
});

test("someone who counts in pounds is asked and helped in pounds", () => {
	const lb = formatFor({
		locale: "en-US",
		units: { weight: "lb", energy: "kcal" },
	});
	const w = { trendKg: 64, latestKg: 64, weighIns: 12 };
	const j = weightJump(lb, lb.kgFrom(121.5), w);
	assert.equal(
		j?.message.replaceAll(NBSP, " "),
		"121.5 lb is 19.6 lb from your trend. Save anyway?",
	);
	// 1412 typed for 141.2
	assert.deepEqual(weightHint(lb, 1412, true), { message: true, fix: 141.2 });
	assert.deepEqual(weightHint(lb, 141.2, true), { message: false, fix: null });
});
