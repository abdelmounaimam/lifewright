// Recurring charges: a stopped charge and what replaced it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { engine } from "./index";
import { line, moved, told } from "./test-kit";

describe("a replaced charge frees nothing: the engine says what replaced it", () => {
	it("20 Nov 2026: the old rent and the old gym have their replacement; the pass just stopped", () => {
		const items = engine.recurring(moved("2026-11-20"));
		const by = (m: string) => items.find((r) => r.merchant === m);
		assert.equal(by("Old Mill Lettings")?.stopped, true);
		assert.equal(by("Old Mill Lettings")?.replacedBy, "Northside Lettings");
		assert.equal(by("Corner Gym")?.replacedBy, "Peak Gym");
		assert.equal(by("City Transport Pass")?.stopped, true);
		assert.equal(by("City Transport Pass")?.replacedBy, null);
		for (const r of items.filter((x) => !x.stopped))
			assert.equal(r.replacedBy, null, r.merchant);
	});
});

describe("two subscriptions of one shop are two charges", () => {
	const shop = (charges: [day: string, cents: number][]) =>
		engine.recurring(
			told("2026-05-25", {
				lines: ["01", "02", "03", "04", "05"].flatMap((m) =>
					charges.map(([day, cents]) =>
						line(`2026-${m}-${day}`, -cents, "SUBSCRIPTIONS", "Cloudbox"),
					),
				),
			}),
		);
	const seen = (charges: [string, number][]) =>
		shop(charges)
			.map((r) => `${r.nextDay} ${r.amountCents}`)
			.sort();

	it("on two days, for two amounts, or twice the same day", () => {
		assert.deepEqual(
			seen([
				["05", 1_000],
				["20", 1_000],
			]),
			["2026-06-05 1000", "2026-06-20 1000"],
		);
		assert.deepEqual(
			seen([
				["05", 1_000],
				["20", 300],
			]),
			["2026-06-05 1000", "2026-06-20 300"],
		);
		assert.deepEqual(
			seen([
				["12", 1_000],
				["12", 1_000],
			]),
			["2026-06-12 1000", "2026-06-12 1000"],
		);
	});

	it("a shop paid when it is needed makes no charge", () => {
		const days = ["02", "06", "09", "14", "17", "21", "24"];
		assert.deepEqual(seen(days.map((d) => [d, 1_000])), []);
	});
});

describe("with a bank too, a charge already paid is not owed again", () => {
	/** 2 000 of pay on the 28th and 700 of rent, as a bank sends them; this much is left on the account */
	const seen = (today: string, pays: string[], rents: string[]) =>
		told(today, {
			since: "2026-01-05",
			answers: { monthlyPay: 2_000, payDay: 28, housing: 700 },
			provider: "enablebanking",
			accounts: [
				{
					id: "main",
					provider: "enablebanking",
					name: "Main",
					iban: null,
					currency: "EUR",
					type: "current",
					role: "main",
					balanceCents: 150_000,
					availableCents: 150_000,
				},
			],
			transactions: [
				...pays.map((d) => line(d, 200_000, "INCOME", "Pay")),
				...rents.map((d) => line(d, -70_000, "HOUSING", "Landlord")),
			]
				.map((t, i) => ({ ...t, id: `eb-${i}`, accountId: "main" }))
				.sort((a, b) => b.bookingDate.localeCompare(a.bookingDate)),
		});
	const owed = (s: ReturnType<typeof seen>) =>
		engine
			.today(s)
			.safeToSpend.breakdown.filter((b) => /^Fixed charges/.test(b.label))
			.reduce((t, b) => t + b.amountCents, 0);

	it("the rent that leaves on pay day opens the month with it: once", () => {
		const days = ["2026-01-28", "2026-02-27", "2026-03-27", "2026-04-28"];
		for (const today of ["2026-04-28", "2026-05-03", "2026-05-20"])
			assert.equal(owed(seen(today, days, days)), 0, today);
	});

	it("a true second rent before the next pay is owed", () => {
		// the pay came two days early in February: 26 February and 26 March are before the one of 27 March
		const pays = ["2025-12-26", "2026-01-28", "2026-02-25"];
		const rents = ["2025-12-26", "2026-01-26", "2026-02-26"];
		assert.equal(owed(seen("2026-03-10", pays, rents)), -70_000);
	});
});
