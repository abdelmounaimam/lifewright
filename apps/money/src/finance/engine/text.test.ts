// The engine's text style: the person's own currency and numbers, no-break spaces, one date format, rounding.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { engine } from "./index";
import { at, DATES } from "./test-kit";
import { nearest10, round10, textsFor } from "./text";

const NBSP = "\u00a0";

describe("amounts, shares, hours and months in the person's own style", () => {
	it("pounds in British English", () => {
		const t = textsFor({ locale: "en-GB", currency: "GBP" });
		assert.equal(t.money(123_456), "£1,235");
		assert.equal(t.money(184), "£1.84");
		assert.equal(t.pct(0.14), "14%");
		assert.equal(t.hours(1.84), `1.8${NBSP}hours`);
		assert.equal(t.months(0.14), `0.1${NBSP}months`);
	});
	it("euros in French: the narrow no-break space of Intl becomes U+00A0", () => {
		const t = textsFor({ locale: "fr-FR", currency: "EUR" });
		assert.equal(t.money(123_456), `1${NBSP}235${NBSP}€`);
		assert.equal(t.money(184), `1,84${NBSP}€`);
		assert.equal(t.pct(0.14), `14${NBSP}%`);
		assert.equal(t.hours(1.84), `1,8${NBSP}hours`);
	});
	it("yen have no cents and dinars have three digits", () => {
		const yen = textsFor({ locale: "en-GB", currency: "JPY" });
		assert.equal(yen.money(1_235), "JP¥1,235");
		assert.equal(yen.exactMoney(84), "JP¥84");
		const dinar = textsFor({ locale: "en-GB", currency: "TND" });
		assert.equal(dinar.money(1_840), `TND${NBSP}1.840`);
		assert.equal(dinar.money(123_456_000), `TND${NBSP}123,456`);
	});
});

describe("one text style", () => {
	for (const d of DATES)
		it(`no-break spaces, one date format, one day count (${d})`, () => {
			const s = at(d);
			const v = engine.today(s);
			const texts = [
				...engine.nudges(s).flatMap((n) => [n.title, n.message]),
				...v.stars.flatMap((x) => [x.display, x.detail]),
				...v.safeToSpend.breakdown.map((b) => b.label),
				...engine.canIAfford(s, { amountCents: 12_345 }).reasons,
				engine.review(s).verdict.sentence,
				engine.goals(s).zakat?.message ?? "",
			];
			for (const t of texts) {
				// U+00A0 before hours and months, never U+202F, and one style of decimals
				assert.ok(!/\u202f/.test(t), `narrow no-break space in: ${t}`);
				assert.ok(!/\d[ ](hours|months?\b)/.test(t), `plain space in: ${t}`);
				assert.ok(!/\d,\d{1,2}\b(?!\d)/.test(t), `decimal comma in: ${t}`);
				assert.ok(!/\b\d{2}\/\d{2}\/\d{4}\b/.test(t), `date in digits: ${t}`);
			}
			// a C1 that counts the days to payday uses Today's count
			for (const n of engine.nudges(s).filter((x) => x.rule === "C1"))
				if (/until payday \(/.test(n.message))
					assert.match(
						n.message,
						new RegExp(`until payday \\(${v.daysLeft} days?\\)`),
					);
		});
});

describe("rounding", () => {
	it("nearest10 rounds half up and never below £10", () => {
		assert.equal(nearest10(300), 1_000);
		assert.equal(nearest10(0), 1_000);
		assert.equal(nearest10(1_499), 1_000);
		assert.equal(nearest10(1_500), 2_000);
		assert.equal(nearest10(4_400), 4_000);
	});
	it("a currency with bigger numbers rounds at its own size", () => {
		assert.equal(nearest10(4_400, 100), 100_000);
		assert.equal(round10(100_001, 100), 200_000);
	});
});
