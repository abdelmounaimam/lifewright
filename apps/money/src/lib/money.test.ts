// Run: pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	addMonths,
	currencyDigits,
	formatFor,
	glueNumbers,
	timeAgo,
	toCents,
} from "./money.ts";

const gb = formatFor({ locale: "en-GB", currency: "GBP" });
const us = formatFor({ locale: "en-US", currency: "USD" });
const fr = formatFor({ locale: "fr-FR", currency: "EUR" });
const jp = formatFor({ locale: "ja-JP", currency: "JPY" });
const india = formatFor({ locale: "en-IN", currency: "INR" });
const plain = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");

test("an amount is shown in the person's currency, their way", () => {
	assert.equal(gb.money(123456), "£1,234.56");
	assert.equal(gb.money(-1250, { signed: true }), "\u2212£12.50");
	assert.equal(plain(fr.money(123456)), "1 234,56 €");
	assert.equal(india.money(12_345_600), "₹1,23,456.00");
	// the yen has no cents: the smallest unit is the whole one
	assert.equal(jp.money(1234).replace("￥", "¥"), "¥1,234");
	assert.equal(currencyDigits("JPY"), 0);
	assert.equal(currencyDigits("KWD"), 3);
	assert.equal(toCents(12.5, "GBP"), 1250);
	assert.equal(toCents(1200, "JPY"), 1200);
});

test("what rounds to zero is zero, never minus zero", () => {
	assert.equal(gb.whole(-20), "£0");
	assert.equal(gb.money(-20, { cents: false, signed: true }), "£0");
});

test("typed amounts become the smallest unit, and nonsense is refused", () => {
	for (const f of [gb, us, fr]) {
		assert.equal(f.parseAmount("12"), 1200);
		assert.equal(f.parseAmount("12,5"), 1250);
		assert.equal(f.parseAmount("12.50"), 1250);
		assert.equal(f.parseAmount("1 234,56"), 123456);
		assert.equal(f.parseAmount("-40"), 4000);
		assert.equal(f.parseAmount(""), null);
		assert.equal(f.parseAmount("abc"), null);
	}
	assert.equal(gb.parseAmount("£1,234.56"), 123456);
	assert.equal(fr.parseAmount("1 234,56 €"), 123456);
	// three digits after the sign that groups thousands there: thousands, not decimals
	assert.equal(gb.parseAmount("12,345"), 1_234_500);
	assert.equal(fr.parseAmount("12,345"), null);
	assert.equal(jp.parseAmount("1200"), 1200);
});

test("a field reads back what it shows", () => {
	assert.equal(gb.centsToInput(1250), "12.50");
	assert.equal(gb.centsToInput(1200), "12");
	assert.equal(fr.centsToInput(1234_50), "1\u202f234,50");
	for (const f of [gb, us, fr, india])
		for (const c of [1250, 1200, 1250_00, 1234_50])
			assert.equal(f.parseAmount(f.centsToInput(c)), c);
	assert.equal(jp.parseAmount(jp.centsToInput(123_400)), 123_400);
});

test("days and months are calendar values, not instants", () => {
	assert.equal(gb.formatDay("2026-11-30"), "30 Nov");
	assert.equal(gb.formatDay("2026-11-30", true), "30 Nov 2026");
	assert.equal(addMonths("2026-12", 1), "2027-01");
	assert.equal(addMonths("2027-01", -1), "2026-12");
	assert.equal(addMonths("2026-05", -12), "2025-05");
	assert.equal(gb.formatMonthKey("2026-12"), "December 2026");
	assert.equal(gb.formatMonthKey("2026-12", "short"), "Dec");
});

test("September is Sep, like the engine", () => {
	assert.equal(gb.formatMonthKey("2026-09", "short"), "Sep");
	assert.equal(gb.formatDay("2026-09-18"), "18 Sep");
	assert.equal(gb.formatMonthKey("2026-09"), "September 2026");
});

test("the words stay English, the order of a date follows an English locale", () => {
	assert.equal(us.formatDay("2026-11-30"), "Nov 30");
	assert.equal(fr.formatDay("2026-11-30"), "30 Nov");
});

test("day headings read like a person", () => {
	assert.equal(gb.dayHeading("2026-11-17", "2026-11-17"), "Today");
	assert.equal(gb.dayHeading("2026-11-16", "2026-11-17"), "Yesterday");
	assert.equal(gb.dayHeading("2026-11-15", "2026-11-17"), "Sunday 15 November");
	assert.equal(
		gb.dayHeading("2025-11-16", "2026-11-17"),
		"Sunday 16 November 2025",
	);
});

test("freshness and hours of life", () => {
	const now = Date.parse("2026-11-17T12:00:00Z");
	assert.equal(timeAgo("2026-11-17T11:59:40Z", now), "just now");
	assert.equal(timeAgo("2026-11-17T11:48:00Z", now), "12 min ago");
	assert.equal(timeAgo("2026-11-17T09:00:00Z", now), "3 h ago");
	assert.equal(timeAgo("2026-11-15T12:00:00Z", now), "2 days ago");
	assert.equal(timeAgo(null, now), "never");
	assert.equal(gb.formatHours(13.2), "13\u00a0h");
	assert.equal(gb.formatHours(1.54), "1.5\u00a0h");
	assert.equal(fr.formatHours(1.54), "1,5\u00a0h");
	assert.equal(gb.formatHours(0.4), "24\u00a0min");
});

test("engine text keeps an amount on one line", () => {
	assert.equal(
		glueNumbers("1 640 € planned, 12 % over, 2.9 h of work"),
		"1\u202f640\u00a0€ planned, 12\u00a0% over, 2.9\u00a0h of work",
	);
	// already glued: unchanged
	assert.equal(glueNumbers("1\u202f640\u00a0€"), "1\u202f640\u00a0€");
	// words stay free to wrap
	assert.equal(glueNumbers("in 3 months, 4 hours"), "in 3 months, 4 hours");
});

test("a stored reason says its month in words", () => {
	assert.equal(
		gb.readableText("Moved £41.30 from A to B for 2026-11"),
		"Moved £41.30 from A to B for November 2026",
	);
	// a day stays as it is
	assert.equal(gb.readableText("paid on 2026-11-05"), "paid on 2026-11-05");
});

test("a negative percentage takes the true minus sign", () => {
	assert.equal(gb.percent(-0.05), "\u22125%");
	assert.equal(fr.percent(-0.05).replace("\u202f", "\u00a0"), "\u22125\u00a0%");
});

test("wholeAmounts rounds the amounts with cents, keeps the rest", () => {
	assert.equal(gb.wholeAmounts("take £10.67 from it"), "take £11 from it");
	assert.equal(
		gb.wholeAmounts("£161 short, £9.99 a month, £1,234.50 left"),
		"£161 short, £10 a month, £1,235 left",
	);
	assert.equal(
		plain(fr.wholeAmounts("94 € short, 9,99\u00a0€ a month")),
		"94 € short, 10 € a month",
	);
	assert.equal(gb.wholeAmounts("2.4 h of work, 14%"), "2.4 h of work, 14%");
	assert.equal(jp.wholeAmounts("¥1,200 left"), "¥1,200 left");
});

test("an English sentence for somebody elsewhere: English words, their own order and decimal sign", () => {
	const in_ = (locale: string, currency: string) =>
		formatFor({ locale, currency });
	const french = in_("fr-FR", "EUR");
	assert.equal(french.formatWeekday("2026-12-31"), "Thu 31 Dec");
	assert.equal(plain(french.money(123_456)), "1 234,56 €");
	// never "0,08 $US", "£GB", nor the letters of another language
	assert.equal(plain(in_("fr-FR", "USD").money(8)), "0,08 US$");
	assert.equal(plain(in_("fr-FR", "GBP").money(8)), "0,08 £");
	assert.equal(plain(in_("ar-MA", "MAD").money(8)), "0,08 MAD");
	assert.equal(plain(in_("cs-CZ", "CZK").money(8)), "0,08 Kč");
	assert.equal(
		plain(in_("cs-CZ", "CZK").money(12_345_600, { compact: true })),
		"123,5 k Kč",
	);
	assert.equal(in_("en-CA", "CAD").formatWeekday("2026-12-31"), "Thu Dec 31");
	assert.equal(in_("fr-CA", "CAD").formatWeekday("2026-12-31"), "Thu Dec 31");
	for (const [l, c] of [
		["ar-MA", "MAD"],
		["fr-FR", "USD"],
		["da-DK", "DKK"],
	] as const)
		assert.equal(in_(l, c).parseAmount(in_(l, c).money(123_456)), 123_456);
});
