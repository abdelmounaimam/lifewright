import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	CATEGORIES,
	CATEGORY_BY_CODE,
	categorize,
	isSpending,
} from "./categorize";
import { merchantKey } from "./merchant";
import { generateMockData } from "./mock";

const tx = (
	description: string,
	amountCents: number,
	extra: {
		mcc?: string;
		counterparty?: string;
		internalTransfer?: boolean;
	} = {},
) => ({
	description,
	amountCents,
	internalTransfer: extra.internalTransfer ?? false,
	counterparty: extra.counterparty ?? null,
	...(extra.mcc ? { mcc: extra.mcc } : {}),
});

describe("categories", () => {
	it("have unique codes, a lucide icon name and a group", () => {
		assert.equal(
			new Set(CATEGORIES.map((c) => c.code)).size,
			CATEGORIES.length,
		);
		for (const c of CATEGORIES) {
			assert.match(c.icon, /^[a-z0-9-]+$/);
			assert.ok(
				["essential", "flexible", "income", "savings", "excluded"].includes(
					c.group,
				),
			);
		}
		for (const code of [
			"HOUSING",
			"GROCERIES",
			"EATING_OUT",
			"TRANSPORT",
			"SUBSCRIPTIONS",
			"HEALTH",
			"FAMILY",
			"SHOPPING",
			"CASH",
			"OTHER",
			"INCOME",
			"SAVINGS",
			"DEBT",
			"TRANSFER",
		])
			assert.ok(code in CATEGORY_BY_CODE, code);
		assert.equal(isSpending("EATING_OUT"), true);
		assert.equal(isSpending("TRANSFER"), false);
		assert.equal(isSpending("SAVINGS"), false);
	});
});

describe("categorize", () => {
	const cases: [ReturnType<typeof tx>, string][] = [
		[
			tx("Payment from HARBOUR STUDIO LTD: SALARY 10/2026", 215_000, {
				counterparty: "HARBOUR STUDIO LTD",
			}),
			"INCOME",
		],
		[tx("To NORTHSIDE LETTINGS: Rent", -66_000), "HOUSING"],
		[tx("TESCO EXPRESS LEEDS 3", -1250, { mcc: "5411" }), "GROCERIES"],
		[tx("CARREFOUR CITY PARIS", -1250), "GROCERIES"],
		[tx("REWE SAGT DANKE BERLIN", -1250), "GROCERIES"],
		[tx("UBER *EATS", -2390, { mcc: "5814" }), "EATING_OUT"],
		[tx("UBER *TRIP", -1490, { mcc: "4121" }), "TRANSPORT"],
		[tx("AMAZON PRIME", -9500, { mcc: "5968" }), "SUBSCRIPTIONS"],
		[tx("AMZN Mktp UK*2K3L45", -2999, { mcc: "5999" }), "SHOPPING"],
		[tx("Refund from Amazon", 3499, { mcc: "5999" }), "SHOPPING"],
		[tx("Payment from CPAM: REMBT SOINS", 2000), "HEALTH"],
		[tx("To Sam: Loan repayment", -13_000, { counterparty: "Sam" }), "DEBT"],
		[tx("To Mum", -8000, { counterparty: "Mum" }), "FAMILY"],
		[tx("To Maman", -8000, { counterparty: "Maman" }), "FAMILY"],
		[tx("To Central Mosque: Zakat al-fitr 2026", -900), "ZAKAT"],
		[tx("ISLAMIC RELIEF", -1000, { mcc: "8398" }), "DONATIONS"],
		[tx("OXFAM", -1000), "DONATIONS"],
		[
			tx("Cash withdrawal at BARCLAYS HIGH STREET", -4000, { mcc: "6011" }),
			"CASH",
		],
		[tx("INTERFLORA", -3500, { mcc: "5992" }), "GIFTS"],
		[tx("ODEON HOLLOWAY", -1190, { mcc: "7832" }), "LEISURE"],
		[tx("SOME SHOP WITH ONLY AN MCC", -1500, { mcc: "5912" }), "HEALTH"],
		[
			tx("To pocket GBP Savings", -60_000, { internalTransfer: true }),
			"SAVINGS",
		],
		[
			tx("From pocket GBP Savings", 13_500, { internalTransfer: true }),
			"SAVINGS",
		],
		[tx("From GBP Main", 60_000, { internalTransfer: true }), "TRANSFER"],
		[tx("SUMUP *J HARGREAVES", -900), "OTHER"],
	];
	for (const [t, want] of cases)
		it(`${t.description} -> ${want}`, () =>
			assert.equal(categorize(t).category, want));

	it("applies user overrides by normalized merchant", () => {
		const t = tx("SUMUP *J HARGREAVES", -900);
		const r = categorize(t, { [merchantKey("J Hargreaves")]: "EATING_OUT" });
		assert.deepEqual([r.category, r.confidence], ["EATING_OUT", 1]);
	});

	it("categorises at least 95% of the mock's non internal lines as something other than OTHER", () => {
		const { transactions } = generateMockData(
			"money",
			new Date("2026-11-17T10:00:00Z"),
		);
		const external = transactions.filter((t) => !t.internalTransfer);
		const unsorted = external.filter((t) => categorize(t).category === "OTHER");
		const share = 1 - unsorted.length / external.length;
		assert.ok(external.length > 400);
		assert.ok(
			share >= 0.95,
			`coverage ${(share * 100).toFixed(1)}%, OTHER: ${unsorted.map((t) => t.description).join(", ")}`,
		);
		// and internal lines never count as spending
		for (const t of transactions.filter((x) => x.internalTransfer))
			assert.equal(isSpending(categorize(t).category), false);
	});
});
