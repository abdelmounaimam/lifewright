import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cleanMerchant, merchantKey } from "./merchant";

describe("cleanMerchant", () => {
	const cases: [string, string][] = [
		["CB*CARREFOUR CITY PARIS 12/10 X1234", "Carrefour City"],
		["TESCO STORES 6432 LEEDS", "Tesco"],
		["AMZN Mktp UK*2K3L45", "Amazon"],
		["AMAZON PRIME FR amzn.fr/prime", "Amazon Prime"],
		["UBER *EATS", "Uber Eats"],
		["UBER *TRIP", "Uber"],
		["GOOGLE *YouTubePremium g.co/helppay#", "YouTube Premium"],
		["OPENAI *CHATGPT SUBSCR", "OpenAI"],
		["CLAUDE.AI SUBSCRIPTION", "Claude"],
		["Spotify P1A2B3C4", "Spotify"],
		["PRLV SEPA EDF CLIENTS PARTICULIERS", "EDF"],
		["To NORTHSIDE LETTINGS: Rent", "Northside Lettings"],
		["Payment from HARBOUR STUDIO LTD: SALARY 10/2026", "Harbour Studio Ltd"],
		["Cash withdrawal at BARCLAYS HIGH STREET", "Barclays High Street"],
		[
			"PAIEMENT PAR CARTE X1234 BOULANGERIE DU PONT 07/11",
			"Boulangerie du Pont",
		],
		["SUMUP *CORNER CAFE", "Corner Cafe"],
		["LIDL 1523", "Lidl"],
		["IKEA CROYDON", "IKEA"],
		["H&M OXFORD STREET", "H&M"],
		["STEAMGAMES.COM 4259522985", "Steamgames"],
		["To pocket GBP Savings", "Pocket GBP Savings"],
		["13. Monatslohn", "13. Monatslohn"],
	];
	for (const [raw, want] of cases)
		it(`${raw} -> ${want}`, () => assert.equal(cleanMerchant(raw), want));

	it("handles empty input", () => {
		assert.equal(cleanMerchant(""), "Unknown");
		assert.equal(cleanMerchant(null), "Unknown");
	});
});

describe("merchantKey", () => {
	it("normalises case, accents and punctuation", () => {
		assert.equal(merchantKey("Bäckerei O'Hara"), "backerei o hara");
		assert.equal(merchantKey("  Café   Luna "), "cafe luna");
		assert.equal(merchantKey("Кофе №1"), "кофе 1");
		assert.equal(merchantKey(cleanMerchant("LIDL 1523")), merchantKey("lidl"));
	});
});
