// The pay of someone who did not say it, read from their lines.

import assert from "node:assert/strict";
import { test } from "node:test";

import { findPay } from "./find-pay";

const TODAY = "2026-04-20";
type Line = Parameters<typeof findPay>[0][number];
const income = (
	bookingDate: string,
	pounds: number,
	from = "Harbour Studio Ltd",
	over: Partial<Line> = {},
): Line => ({
	amountCents: pounds * 100,
	bookingDate,
	category: "INCOME",
	counterparty: from,
	internalTransfer: false,
	merchant: from,
	status: "booked",
	...over,
});

test("the amount that comes back each month from one sender, and its usual day", () => {
	assert.deepEqual(
		findPay(
			[
				income("2026-02-12", 1_900),
				income("2026-03-12", 1_950),
				income("2026-04-13", 1_930),
				income("2026-04-02", 60, "Tax Office"),
				income("2026-03-02", 60, "Tax Office"),
			],
			TODAY,
		),
		{ cents: 193_000, day: 12 },
	);
});

test("a pay of the last days of the month has no day of its own", () => {
	const found = findPay(
		[income("2026-02-27", 1_900), income("2026-03-31", 1_900)],
		TODAY,
	);
	assert.deepEqual(found, { cents: 190_000, day: null });
});

test("two amounts of a month from one sender are one pay", () => {
	const found = findPay(
		[
			income("2026-02-10", 1_500),
			income("2026-02-24", 400),
			income("2026-03-10", 1_500),
			income("2026-03-24", 400),
		],
		TODAY,
	);
	assert.deepEqual(found, { cents: 190_000, day: 10 });
});

test("nothing is a pay when it came once, stopped, is old, or is not income", () => {
	assert.equal(findPay([], TODAY), null);
	assert.equal(findPay([income("2026-04-01", 9_000)], TODAY), null, "once");
	assert.equal(
		findPay([income("2026-01-28", 1_900), income("2026-02-26", 1_900)], TODAY),
		null,
		"stopped",
	);
	assert.equal(
		findPay([income("2025-11-10", 1_900), income("2026-04-10", 1_900)], TODAY),
		null,
		"one of the two is too old",
	);
	const twice = (over: Partial<Line>) => [
		income("2026-03-10", 1_900, undefined, over),
		income("2026-04-10", 1_900, undefined, over),
	];
	assert.equal(findPay(twice({ internalTransfer: true }), TODAY), null);
	assert.equal(findPay(twice({ status: "pending" }), TODAY), null);
	assert.equal(findPay(twice({ category: "SAVINGS" }), TODAY), null);
});
