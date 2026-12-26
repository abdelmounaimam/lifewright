// Revolut Pockets seen from the main account: its two ways to write a move, both directions, any
// currency, what a move counts as by role, and the mapping and categoriser around them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { categorize, internalAfterDecision } from "./categorize";
import {
	type EbTransaction,
	type MapContext,
	mapTransactions,
} from "./enable-banking";
import {
	defaultPocketName,
	derivedPocketIdOf,
	isDerivedPocket,
	isPocketMove,
	namedPocketAccountId,
	parsePocketMove,
	parseShortMove,
	pocketAccountId,
	pocketMoveCategory,
	pocketOf,
	takesPocket,
} from "./pockets";

// two lines as the main account shows them
const SAFETY = "To EUR MB:3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41";
const HOLIDAY = "To EUR MB:a92e4b07-61cd-4f38-8e25-d07b6c13f9a4";

const eb = (
	description: string,
	amount: string,
	side: "DBIT" | "CRDT",
	extra: Partial<EbTransaction> = {},
): EbTransaction => ({
	entry_reference: `ref-${description}-${amount}`,
	transaction_amount: { amount, currency: "EUR" },
	credit_debit_indicator: side,
	status: "BOOK",
	booking_date: "2026-12-08",
	remittance_information: [description],
	...extra,
});

const OWNER = {
	accountId: "eb_main",
	ownerNames: ["Alex Morgan"],
	pockets: true,
};

const mapOne = (t: EbTransaction, ctx: MapContext) =>
	mapTransactions([t], ctx).lines[0];

describe("a Pocket move on the main account", () => {
	it("is read from the exact strings of the bank", () => {
		assert.deepEqual(parsePocketMove({ description: SAFETY }), {
			direction: "to",
			currency: "EUR",
			ref: "3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41",
		});
		assert.deepEqual(parsePocketMove({ description: HOLIDAY }), {
			direction: "to",
			currency: "EUR",
			ref: "a92e4b07-61cd-4f38-8e25-d07b6c13f9a4",
		});
	});

	it("both directions, any currency code, any case, and in the counterparty", () => {
		assert.equal(
			parsePocketMove({
				description: "From EUR MB:3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41",
			})?.direction,
			"from",
		);
		assert.equal(
			parsePocketMove({
				description: "to usd mb: 3C1D8F52-7A04-4E6B-9B1D-5F0A2C7E8D41",
			})?.currency,
			"USD",
		);
		assert.equal(
			derivedPocketIdOf({
				description: "Transfer",
				counterparty: "From GBP MB:3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41",
			}),
			pocketAccountId("3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41"),
		);
	});

	it("is not any line that only looks like one", () => {
		for (const description of [
			"To pocket EUR Big project",
			"To EUR Main",
			"To EUR MB:not-a-uuid",
			"Sent from Revolut To Alex Morgan",
			"Refund from apple.com/bill",
		])
			assert.equal(parsePocketMove({ description }), null, description);
	});

	it("one stable account id per Pocket, and a neutral name until it is named", () => {
		const m = parsePocketMove({ description: SAFETY });
		assert.ok(m);
		const id = pocketAccountId(m.ref);
		assert.equal(id, derivedPocketIdOf({ description: SAFETY.toLowerCase() }));
		assert.ok(isDerivedPocket({ id }));
		assert.ok(!isDerivedPocket({ id: "eb_main" }));
		assert.equal(defaultPocketName(m), "Pocket EUR 3c1d");
	});

	it("counts by the pocket's role: savings roles save, spending and not set never do", () => {
		for (const role of [
			"emergency",
			"project",
			"zakat",
			"tax",
			"travel",
			"purchases",
		])
			assert.equal(pocketMoveCategory(role).category, "SAVINGS", role);
		assert.equal(pocketMoveCategory("spending").category, "TRANSFER");
		assert.equal(pocketMoveCategory("other").category, "TRANSFER");
	});

	it("finds its pocket: a derived one by uuid, a named one (the mock's) by name", () => {
		const accounts = [
			{ id: "rev_eur_main", name: "Main · EUR", type: "current" as const },
			{
				id: "rev_pocket_project",
				name: "Big project",
				type: "pocket" as const,
			},
			{
				id: pocketAccountId("3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41"),
				name: "Emergency fund",
				type: "pocket" as const,
			},
		];
		assert.equal(
			pocketOf({ amountCents: -1_000, description: SAFETY }, accounts),
			pocketAccountId("3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41"),
		);
		assert.equal(
			pocketOf(
				{ amountCents: -1_000, description: "To pocket EUR Big project" },
				accounts,
			),
			"rev_pocket_project",
		);
		// a Pocket not derived yet, and a line that is no move
		assert.equal(
			pocketOf({ amountCents: -1_000, description: HOLIDAY }, accounts),
			null,
		);
		assert.equal(
			pocketOf({ amountCents: -1_000, description: "Carrefour" }, accounts),
			null,
		);
	});
});

// the short forms, as the main account shows them (no party on the line)
describe("a Pocket move with no uuid", () => {
	const rent = {
		description: "To EUR Rent",
		amountCents: -48_000,
		currency: "EUR",
	};
	const back = {
		description: "To EUR",
		amountCents: 17_500,
		currency: "EUR",
	};

	it("reads the exact lines of the bank", () => {
		assert.deepEqual(parseShortMove(rent), { name: "Rent" });
		assert.deepEqual(parseShortMove(back), { name: null });
		assert.equal(takesPocket(rent), false, "the line names its pocket");
		assert.equal(takesPocket(back), true);
		assert.ok(isPocketMove({ description: SAFETY, amountCents: -1 }));
	});

	it("is not a person, a party, another currency or the wrong direction", () => {
		for (const tx of [
			{ description: "To Eva Martin", amountCents: -2_000, currency: "EUR" },
			{ description: "To EVA Martin", amountCents: -2_000, currency: "EUR" },
			{ description: "to eur rent", amountCents: -2_000, currency: "EUR" },
			{ ...rent, counterparty: "Rent SARL" },
			{ ...rent, currency: "USD" },
			{ ...rent, amountCents: 48_000 },
			{ ...back, amountCents: -17_500 },
			{ ...back, counterparty: "Someone" },
			{ description: "From EUR", amountCents: 17_500, currency: "EUR" },
			{
				description: "To EUR MB:not-a-uuid",
				amountCents: -100,
				currency: "EUR",
			},
		])
			assert.equal(parseShortMove(tx), null, JSON.stringify(tx));
	});

	it("finds its pocket: the name, a uuid pocket called the same first, the person's pick for a bare return", () => {
		const uuid = {
			id: pocketAccountId("3c1d8f52-7a04-4e6b-9b1d-5f0a2c7e8d41"),
			name: "Pocket EUR 3c1d",
			type: "pocket" as const,
		};
		const id = namedPocketAccountId("Rent", "EUR");
		assert.ok(id);
		assert.equal(id, "pocket-name-eur-rent");
		const named = { id, name: "The flat", type: "pocket" as const };
		assert.ok(isDerivedPocket(named));
		assert.equal(pocketOf(rent, [uuid]), null);
		assert.equal(pocketOf(rent, [uuid, named]), id, "renamed, still the same");
		const both = [{ ...uuid, name: "rent" }, named];
		assert.equal(pocketOf(rent, both), uuid.id);
		assert.equal(pocketOf(back, both), null);
		assert.equal(pocketOf({ ...back, pocketId: id }, [uuid, named]), id);
		assert.equal(
			pocketOf({ ...back, pocketId: id }, both),
			uuid.id,
			"a pick follows the merge",
		);
		assert.equal(pocketOf({ ...back, pocketId: "gone" }, both), null);
	});

	it("is mapped internal and categorised as a transfer, never family spending or income", () => {
		for (const [text, amount, side] of [
			["To EUR Rent", "480.00", "DBIT"],
			["To EUR", "175.00", "CRDT"],
		] as const) {
			const t = mapOne(eb(text, amount, side), OWNER);
			assert.ok(t);
			assert.equal(t.internalTransfer, true, text);
			assert.equal(t.merchant, "Pocket", text);
			assert.equal(categorize(t).category, "TRANSFER", text);
		}
	});
});

describe("Enable Banking mapping", () => {
	it("a Pocket move is internal, its merchant is 'Pocket', never the uuid", () => {
		const t = mapOne(eb(SAFETY, "410.00", "DBIT"), OWNER);
		assert.ok(t);
		assert.equal(t.internalTransfer, true);
		assert.equal(t.merchant, "Pocket");
		assert.equal(t.amountCents, -41_000);
		const back = mapOne(
			eb("From EUR MB:a92e4b07-61cd-4f38-8e25-d07b6c13f9a4", "260.00", "CRDT"),
			OWNER,
		);
		assert.equal(back?.internalTransfer, true);
	});

	it("a card refund with their own name as the party is money back, not a transfer", () => {
		const t = mapOne(
			eb("Refund from apple.com/bill", "89.00", "CRDT", {
				debtor: { name: "Alex Morgan" },
			}),
			OWNER,
		);
		assert.ok(t);
		assert.equal(t.internalTransfer, false);
		assert.equal(t.merchant, "Apple Services");
		const c = categorize(t);
		assert.equal(c.category, "SUBSCRIPTIONS");
		assert.ok(t.amountCents > 0, "it nets the subscriptions down");
	});

	it("money sent to their own name stays a transfer to themselves", () => {
		const t = mapOne(
			eb("Sent from Revolut To Alex Morgan", "20.00", "DBIT", {
				creditor: { name: "Alex Morgan" },
			}),
			OWNER,
		);
		assert.equal(t?.internalTransfer, true);
	});
});

describe("categoriser", () => {
	it("a Pocket move is neither savings nor spending until the role is set, whatever rule exists", () => {
		const c = categorize(
			{
				description: SAFETY,
				amountCents: -41_000,
				internalTransfer: true,
				merchant: "Pocket",
			},
			{ pocket: "FAMILY" },
		);
		assert.equal(c.category, "TRANSFER");
		assert.equal(c.reason, "internal:pocket-move");
		// the same words at a bank without pockets are a line like any other: its rule holds
		assert.equal(
			categorize(
				{
					description: SAFETY,
					amountCents: -41_000,
					internalTransfer: false,
					merchant: "Pocket",
				},
				{ pocket: "FAMILY" },
			).category,
			"FAMILY",
		);
	});

	it("their decision says whether a line is internal: Family is never internal and family at once", () => {
		// "Sent from Revolut To <own name>" filed as Family (by hand or by their rule): money that left
		assert.equal(internalAfterDecision(true, "FAMILY", true), false);
		assert.equal(internalAfterDecision(false, "SAVINGS", true), true);
		assert.equal(internalAfterDecision(false, "TRANSFER", true), true);
		// no decision of theirs: the bank's reading
		assert.equal(internalAfterDecision(true, "FAMILY", false), true);
	});
});
