// Reading the bank lines: the loan's transfers, and interest.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ExpectedEvent, TxRow } from "../contract";
import { ctxOf } from "./context";
import { alexSettings } from "./fixture";
import { engine, matchesLoan, matchesLoanReceived } from "./index";
import { at } from "./test-kit";

function tx(base: TxRow, patch: Partial<TxRow>): TxRow {
	return {
		...base,
		id: `test-${Math.random().toString(36).slice(2)}`,
		...patch,
	};
}

describe("matching the loan's transfers", () => {
	const s = alexSettings();
	const base = {
		amountCents: -3_500,
		counterparty: null,
		internalTransfer: false,
	};
	it("ignores card payments and generic words", () => {
		for (const [merchant, description, mcc] of [
			["Sam's Diner", "CARD SAMS DINER LEEDS", "5812"],
			["Amazon", "AMAZON LOAN TONER", "5942"],
			["Big Loan Burger", "BIG LOAN BURGER", undefined],
			["Samsung", "SAMSUNG STORE", "5732"],
		] as const)
			assert.equal(
				matchesLoan({ ...base, merchant, description, mcc }, s),
				false,
				merchant,
			);
	});
	it("matches outgoing transfers to the lender, and only outgoing ones", () => {
		const out = {
			amountCents: -30_000,
			description: "To Sam: Loan repayment",
			counterparty: "Sam",
			merchant: "Sam",
		};
		assert.equal(matchesLoan(out, s), true);
		assert.equal(
			matchesLoan({ ...out, counterparty: null }, s),
			true,
			"description To <name>",
		);
		assert.equal(matchesLoan({ ...out, amountCents: 30_000 }, s), false);
		assert.equal(matchesLoan({ ...out, internalTransfer: true }, s), false);
		assert.equal(
			matchesLoanReceived({ ...out, amountCents: 150_000 }, s),
			true,
		);
	});
	it("without a loan, nothing matches", () => {
		const none = {
			...s,
			loan: { ...s.loan, name: "", initialCents: 0, matchers: [] },
		};
		const out = {
			description: "To Sam: Loan repayment",
			counterparty: "Sam",
			merchant: "Sam",
			internalTransfer: false,
		};
		assert.equal(matchesLoan({ ...out, amountCents: -30_000 }, none), false);
		assert.equal(
			matchesLoanReceived({ ...out, amountCents: 30_000 }, none),
			false,
		);
	});
});

describe("interest is the bank's only", () => {
	it("an incoming transfer saying interest is income, not bank interest", () => {
		const base = at("2026-07-10");
		const main = base.transactions[0] as TxRow;
		const fromFriend = tx(main, {
			amountCents: 5_000,
			category: "INCOME",
			envelope: null,
			description: "Payment from Robin: interest on the loan",
			counterparty: "Robin",
			merchant: "Robin",
			internalTransfer: false,
			bookingDate: "2026-07-09",
		});
		const s = { ...base, transactions: [fromFriend, ...base.transactions] };
		assert.ok(!engine.nudges(s).some((n) => n.rule === "F1"));
		assert.equal(
			engine.month(s).flow.inCents,
			engine.month(base).flow.inCents + 5_000,
		);
		const vault = tx(main, {
			amountCents: 184,
			category: "INCOME",
			envelope: null,
			description: "Savings vault interest",
			counterparty: null,
			merchant: "Savings vault interest",
			internalTransfer: false,
			bookingDate: "2026-07-09",
		});
		assert.ok(
			engine
				.nudges({ ...base, transactions: [vault, ...base.transactions] })
				.some((n) => n.rule === "F1"),
		);
	});
});

describe("matchExpected: the one rule, case by case", () => {
	const TODAY = "2026-11-20";
	const s0 = at(TODAY);
	const template = s0.transactions.find(
		(t) => t.merchant === "Decathlon" && t.status === "booked",
	);
	assert.ok(template);
	const line = (day: string, pounds: number, patch: Partial<TxRow> = {}) =>
		tx(template, {
			bookingDate: day,
			valueDate: day,
			amountCents: -Math.round(pounds * 100),
			merchant: `Shop ${day} ${pounds}`,
			description: `SHOP ${day} ${pounds}`,
			...patch,
		});
	const ev = (
		day: string,
		pounds: number,
		extra: Partial<ExpectedEvent> = {},
	) =>
		({
			id: `ev-${day}-${pounds}`,
			direction: "out",
			day,
			amountCents: Math.round(pounds * 100),
			label: "Thing",
			exceptional: true,
			matchedTxId: null,
			...extra,
		}) as ExpectedEvent;
	/** the fixture without the small payments that could match by chance */
	const quiet = s0.transactions.filter(
		(t) => t.internalTransfer || Math.abs(t.amountCents) > 20_000,
	);
	/** the line `ev` matched among `lines` (added to `around`), null when none */
	const matched = (
		e: ExpectedEvent,
		lines: TxRow[],
		others: ExpectedEvent[] = [],
		around: TxRow[] = quiet,
	) => {
		const s = {
			...s0,
			expected: [e, ...others],
			transactions: [...lines, ...around],
		};
		for (const [txId, m] of ctxOf(s).ledger.matches)
			if (m.event.id === e.id) return txId;
		return null;
	};
	const cases: [string, ExpectedEvent, TxRow, boolean][] = [
		["30% within 3 days", ev("2026-11-16", 100), line("2026-11-17", 128), true],
		[
			"over 30% within 3 days",
			ev("2026-11-16", 100),
			line("2026-11-17", 135),
			false,
		],
		["15% at 8 days", ev("2026-11-06", 100), line("2026-11-14", 114), true],
		[
			"over 15% at 8 days",
			ev("2026-11-06", 100),
			line("2026-11-14", 118),
			false,
		],
		[
			"10% at 20 days late",
			ev("2026-10-25", 100),
			line("2026-11-14", 109),
			true,
		],
		[
			"over 10% at 20 days late",
			ev("2026-10-25", 100),
			line("2026-11-14", 112),
			false,
		],
		["dated today + 3", ev("2026-11-23", 100), line("2026-11-17", 100), true],
		["dated today + 4", ev("2026-11-24", 100), line("2026-11-17", 100), false],
		["45 days late", ev("2026-10-01", 100), line("2026-11-15", 100), true],
		["46 days late", ev("2026-09-30", 100), line("2026-11-15", 100), false],
		["11 days early", ev("2026-11-17", 100), line("2026-11-06", 100), false],
		[
			"a pending line",
			ev("2026-11-16", 100),
			line("2026-11-17", 100, { status: "pending" }),
			false,
		],
		[
			"an internal transfer",
			ev("2026-11-16", 100),
			line("2026-11-17", 100, { internalTransfer: true }),
			false,
		],
		[
			"small: 10% on its day",
			ev("2026-11-16", 20),
			line("2026-11-16", 21.5),
			true,
		],
		["small: over 10%", ev("2026-11-16", 20), line("2026-11-16", 23), false],
		["small: 3 days off", ev("2026-11-16", 20), line("2026-11-17", 20), true],
		["small: 4 days off", ev("2026-11-16", 20), line("2026-11-12", 20), false],
	];
	for (const [name, e, l, yes] of cases)
		it(name, () => {
			assert.equal(matched(e, [l]), yes ? l.id : null);
		});

	it("a line of a recurring charge never matches (a subscription, its day and price)", () => {
		const charge = s0.transactions.find((t) => t.merchant === "OpenAI");
		assert.ok(charge);
		const e = ev(charge.bookingDate, -charge.amountCents / 100);
		const got = matched(e, [], [], s0.transactions);
		assert.notEqual(got, charge.id);
	});

	it("an income inside the pay: only the excess over the expected net is the event", () => {
		const s = at("2026-12-05");
		const m = [...ctxOf(s).ledger.matches].find(
			([, x]) => x.event.id === "exp-bonus",
		);
		assert.ok(m, "the bonus matched inside the pay");
		assert.equal(m[1].insidePay, true);
		assert.ok(m[1].portion <= m[1].event.amountCents);
	});

	it("two events matched to one line: the earlier event keeps the line, the other matches nothing", () => {
		const l = line("2026-11-16", 100);
		const a = ev("2026-11-15", 100, { id: "a", matchedTxId: l.id });
		const b = ev("2026-11-16", 100, { id: "b", matchedTxId: l.id });
		assert.equal(matched(a, [l], [b]), l.id);
		assert.equal(matched(b, [l], [a]), null);
	});
});
