import assert from "node:assert/strict";
import { test } from "node:test";

import {
	createOutboundLimiter,
	DEFAULT_LIMITS,
	MAX_BLOCK_SECONDS,
} from "./limiter";

test("defaults stay under the Open Food Facts limits", () => {
	assert.deepEqual(DEFAULT_LIMITS, { product: 12, search: 8 });
});

test("allows the limit in a window, then refuses without taking a slot", () => {
	let t = 1_000_000;
	const l = createOutboundLimiter({ product: 3 }, () => t);
	assert.equal(l.retryAfterSeconds("product"), 0);
	assert.ok(l.take("product"));
	t += 1000;
	assert.ok(l.take("product"));
	t += 1000;
	assert.ok(l.take("product"));
	assert.equal(l.take("product"), false);
	assert.equal(l.take("product"), false);
	// the first slot frees 60 s after it was taken: 58 s from now
	assert.equal(l.retryAfterSeconds("product"), 58);
	t += 58_000;
	assert.ok(l.take("product"));
	assert.equal(l.take("product"), false);
});

test("never more than the limit in any rolling 60 s window", () => {
	let t = 0;
	const l = createOutboundLimiter({ search: 8 }, () => t);
	const taken: number[] = [];
	for (let i = 0; i < 600; i++) {
		if (l.take("search")) taken.push(t);
		t += 500;
	}
	for (const start of taken) {
		const inWindow = taken.filter(
			(x) => x >= start && x < start + 60_000,
		).length;
		assert.ok(
			inWindow <= 8,
			`${inWindow} calls in the window starting at ${start}`,
		);
	}
	assert.ok(taken.length >= 8 * 4, "keeps a steady rate");
});

test("kinds are independent", () => {
	const l = createOutboundLimiter({ product: 1, search: 1 }, () => 0);
	assert.ok(l.take("product"));
	assert.equal(l.take("product"), false);
	assert.ok(l.take("search"));
});

test("block: refuses until the time OFF asked for, a shorter block never shortens it", () => {
	let t = 0;
	const l = createOutboundLimiter({ product: 3 }, () => t);
	l.block("product", 42);
	assert.equal(l.take("product"), false);
	assert.equal(l.retryAfterSeconds("product"), 42);
	assert.equal(l.retryAfterSeconds("search"), 0);
	assert.ok(l.take("search"));
	l.block("product", 5);
	t += 30_000;
	assert.equal(l.retryAfterSeconds("product"), 12);
	assert.equal(l.take("product"), false);
	t += 12_000;
	assert.ok(l.take("product"));
	l.block("product", 0);
	l.block("product", Number.NaN);
	assert.ok(l.take("product"));
});

test("block: a huge Retry-After is capped at an hour", () => {
	const l = createOutboundLimiter({}, () => 0);
	l.block("search", 10 ** 9);
	assert.equal(l.retryAfterSeconds("search"), MAX_BLOCK_SECONDS);
});

test("block and a full window: the longer wait wins", () => {
	let t = 0;
	const l = createOutboundLimiter({ product: 1 }, () => t);
	assert.ok(l.take("product"));
	l.block("product", 10);
	assert.equal(l.retryAfterSeconds("product"), 60);
	t += 60_000;
	assert.ok(l.take("product"));
});
