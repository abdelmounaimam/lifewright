// The month view: envelopes and what they have left, the groceries row, the early month projection, the
// savings rate star, and a month that has not started.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MOCK_ACCOUNT_IDS } from "#/bank/mock";

import { engine } from "./index";
import { rateStatus } from "./month-view";
import { at } from "./test-kit";

describe("envelopes carry what is left, provisions over their pot say so", () => {
	for (const d of ["2026-11-17", "2027-06-20"])
		it(`every envelope has leftCents = available − spent (${d})`, () => {
			for (const e of engine.month(at(d)).envelopes)
				assert.equal(e.leftCents, e.availableCents - e.spentCents, e.envelope);
		});
	it("a provision over its pot is an alert with an 'over by' note", () => {
		const base = at("2026-11-17");
		const main = base.transactions.find(
			(t) => t.accountId === MOCK_ACCOUNT_IDS.main,
		);
		assert.ok(main);
		const big = {
			...main,
			id: "tx-family",
			amountCents: -90_000,
			category: "FAMILY" as const,
			envelope: "family_travel" as const,
			merchant: "Easyjet",
			description: "EASYJET",
			counterparty: null,
			internalTransfer: false,
			exceptional: false,
			isSalary: false,
			isDebtRepayment: false,
			userCategorized: true,
			bookingDate: "2026-11-18",
		};
		const s = { ...base, transactions: [big, ...base.transactions] };
		const e = engine
			.month(s)
			.envelopes.find((x) => x.envelope === "family_travel");
		assert.ok(e);
		assert.ok((e.leftCents ?? 0) < 0);
		assert.equal(e.status, "alert");
		assert.match(e.note ?? "", /^Over by /);
	});
});

describe("the groceries row says which part is the meal vouchers", () => {
	it("5 Dec 2026: plan £380 = £260 line + £120 vouchers, spent includes the estimate", () => {
		const g = engine
			.month(at("2026-12-05"))
			.envelopes.find((e) => e.envelope === "groceries");
		assert.ok(g?.mealVouchers);
		assert.equal(g.mealVouchers.planCents, 12_000);
		assert.equal(g.planCents - g.mealVouchers.planCents, 26_000);
		assert.ok(
			g.mealVouchers.spentCents > 0 && g.mealVouchers.spentCents < 12_000,
		);
		assert.ok(
			!engine
				.month(at("2026-12-05"))
				.envelopes.some((e) => e.envelope !== "groceries" && e.mealVouchers),
		);
	});
});

describe("early month projection", () => {
	it("projects flexible envelopes at max(plan, spent) before day 5", () => {
		const m = engine.month(at("2026-12-02"));
		assert.ok(m.daysElapsed < 5);
		for (const e of m.envelopes.filter((x) => x.kind === "flexible"))
			assert.equal(e.projectedCents, Math.max(e.planCents, e.spentCents));
	});
});

describe("the savings rate star", () => {
	it("a 14% target: good from 11.2%, watch down to 7%, alert below", () => {
		assert.equal(rateStatus(0.113, 0.14, 1), "good");
		assert.equal(rateStatus(0.11, 0.14, 1), "watch");
		assert.equal(rateStatus(0.07, 0.14, 1), "watch");
		assert.equal(rateStatus(0.069, 0.14, 1), "alert");
		// a 37% target keeps the 7 points
		assert.equal(rateStatus(0.3, 0.37, 1), "good");
		assert.equal(rateStatus(0.29, 0.37, 1), "watch");
	});
	it("the savings rate star says when one-offs are left out of it", () => {
		const star = (d: string) => engine.today(at(d)).stars[0]?.detail ?? "";
		assert.match(star("2027-04-20"), /, one-offs excluded$/);
		assert.ok(!/one-offs/.test(star("2026-11-17")), star("2026-11-17"));
	});
});

describe("days left and months not started", () => {
	it("Month and Today count the same days left", () => {
		for (const d of ["2026-11-17", "2026-12-20", "2027-06-20"]) {
			const s = at(d);
			assert.equal(engine.month(s).daysLeft, engine.today(s).daysLeft, d);
		}
	});
	it("a month that has not started explains nothing (never 'stayed within plan')", () => {
		const s = at("2026-11-20");
		const next = engine.month(s, "2027-01");
		assert.equal(next.isCurrent, false);
		assert.deepEqual(next.explanation, ["This month has not started yet."]);
	});
});
