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
		{ cents: 193_000, day: 12, rhythm: null },
	);
});

test("a pay of the last days of the month has no day of its own", () => {
	const found = findPay(
		[income("2026-02-27", 1_900), income("2026-03-31", 1_900)],
		TODAY,
	);
	assert.deepEqual(found, { cents: 190_000, day: null, rhythm: null });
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
	assert.deepEqual(found, { cents: 190_000, day: 10, rhythm: null });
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

test("how it comes, when it is clearly not once a month", () => {
	const days = (list: string[]) => list.map((d) => income(d, 640));
	const every = (found: ReturnType<typeof findPay>) => found?.rhythm;
	assert.deepEqual(
		findPay(
			days(["2026-03-05", "2026-03-19", "2026-04-02", "2026-04-16"]),
			TODAY,
		),
		{
			cents: 128_000,
			day: null,
			rhythm: {
				every: "two_weeks",
				from: "2026-04-16",
				days: null,
				eachCents: 64_000,
			},
		},
	);
	const weekly = days(["2026-03-26", "2026-04-02", "2026-04-09", "2026-04-16"]);
	assert.equal(every(findPay(weekly, TODAY))?.every, "week");
	const fixed = days([
		"2026-01-30",
		"2026-02-13",
		"2026-02-27",
		"2026-03-13",
		"2026-03-31",
		"2026-04-15",
	]);
	assert.deepEqual(every(findPay(fixed, TODAY))?.days, [15, 31]);
	const loose = days(["2026-02-03", "2026-02-24", "2026-03-04", "2026-04-15"]);
	assert.equal(every(findPay(loose, TODAY)), null);
});
