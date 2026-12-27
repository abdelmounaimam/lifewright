import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	DEMO_BANK,
	generateMockData,
	MOCK_ACCOUNT_IDS,
	MockBankProvider,
	steadyLife,
} from "./mock";
import { createProvider, providerKindOf } from "./provider";
import { BankError } from "./types";

const NOW = new Date("2026-11-17T10:00:00Z");

describe("mock data", () => {
	const data = generateMockData("money", NOW);

	it("is deterministic for a seed and differs across seeds", () => {
		assert.deepEqual(generateMockData("money", NOW), data);
		const other = generateMockData("other", NOW);
		assert.notDeepEqual(
			other.transactions.map((t) => t.id),
			data.transactions.map((t) => t.id),
		);
	});

	it("keeps past ids and amounts when today moves forward", () => {
		const tomorrow = generateMockData(
			"money",
			new Date(NOW.getTime() + 86_400_000),
		);
		const key = (t: { id: string; amountCents: number; bookingDate: string }) =>
			`${t.id}|${t.amountCents}|${t.bookingDate}`;
		const later = new Set(tomorrow.transactions.map(key));
		for (const t of data.transactions)
			assert.ok(later.has(key(t)), `missing ${t.bookingDate} ${t.description}`);
	});

	it("covers about 15 months up to today", () => {
		assert.equal(data.windowStart, "2025-08-01");
		const days = data.transactions.map((t) => t.bookingDate).sort();
		assert.ok((days[0] ?? "") <= "2025-08-05");
		assert.equal(days[days.length - 1], "2026-11-17");
		assert.ok(data.transactions.every((t) => t.bookingDate <= "2026-11-17"));
		assert.ok(
			data.transactions.every(
				(t) => Number.isInteger(t.amountCents) && t.amountCents !== 0,
			),
		);
		assert.equal(
			new Set(data.transactions.map((t) => t.id)).size,
			data.transactions.length,
		);
	});

	it("has balances consistent with the transactions", () => {
		for (const acc of data.accounts) {
			const own = data.transactions.filter((t) => t.accountId === acc.id);
			const start = data.opening[acc.id] ?? 0;
			const booked = data.balances.find(
				(b) => b.accountId === acc.id && b.kind === "booked",
			);
			const available = data.balances.find(
				(b) => b.accountId === acc.id && b.kind === "available",
			);
			assert.equal(
				booked?.amountCents,
				start +
					own
						.filter((t) => t.status === "booked")
						.reduce((s, t) => s + t.amountCents, 0),
			);
			assert.equal(
				available?.amountCents,
				start + own.reduce((s, t) => s + t.amountCents, 0),
			);
		}
		// pockets never go negative
		for (const id of [MOCK_ACCOUNT_IDS.savings, MOCK_ACCOUNT_IDS.project]) {
			let bal = data.opening[id] ?? 0;
			for (const t of data.transactions
				.filter((x) => x.accountId === id)
				.reverse()) {
				bal += t.amountCents;
				assert.ok(bal >= 0, `${id} negative on ${t.bookingDate}`);
			}
		}
	});

	it("mirrors every pocket move on both sides", () => {
		const internal = data.transactions.filter((t) => t.internalTransfer);
		assert.ok(internal.length > 10);
		assert.equal(
			internal.reduce((s, t) => s + t.amountCents, 0),
			0,
		);
		assert.ok(internal.some((t) => t.description === "To pocket GBP Savings"));
		assert.ok(
			internal.some((t) => t.description === "To pocket GBP Big project"),
		);
	});

	it("has the scripted life events", () => {
		const has = (re: RegExp, day?: string) =>
			data.transactions.some(
				(t) => re.test(t.description) && (!day || t.bookingDate === day),
			);
		assert.ok(has(/HARBOUR STUDIO LTD: /, "2026-10-30"));
		assert.ok(
			has(/AMAZON PRIME/, "2025-09-17") && has(/AMAZON PRIME/, "2026-09-17"),
			"yearly forgotten subscription",
		);
		assert.ok(has(/IKEA/, "2026-08-22"), "big one-off");
		assert.ok(has(/^Refund from/));
		assert.ok(has(/^Cash withdrawal/));
		assert.ok(has(/^To Mum/));
		assert.ok(has(/^To Sam/));
		assert.ok(data.transactions.some((t) => t.mcc === "5411"));
	});

	it("has pending card lines only in the last two days", () => {
		const pending = data.transactions.filter((t) => t.status === "pending");
		assert.ok(pending.length >= 2);
		assert.ok(pending.every((t) => t.bookingDate >= "2026-11-16" && t.mcc));
	});
});

describe("a demo on somebody's own answers", () => {
	const of = (
		currency: string,
		country: string,
		payCents: number,
		startDay = "2026-10-01",
		leftCents = payCents,
	) =>
		generateMockData(
			"money",
			NOW,
			steadyLife({
				currency,
				country,
				payCents,
				payRule: 25,
				housingCents: Math.round(payCents * 0.3),
				savingCents: Math.round(payCents * 0.1),
				loan: {
					name: "Robin",
					leftCents,
					monthlyCents: Math.round(payCents * 0.05),
					startDay,
				},
			}),
		);
	const main = (d: ReturnType<typeof of>) =>
		d.transactions.filter((t) => t.accountId === MOCK_ACCOUNT_IDS.main);

	for (const [currency, country, pay] of [
		["EUR", "FR", 240_000],
		["INR", "IN", 7_000_000],
		["JPY", "JP", 310_000],
	] as const)
		it(`pays them their pay, in ${currency}, and never runs dry`, () => {
			const d = of(currency, country, pay);
			assert.ok(d.transactions.every((t) => t.currency === currency));
			const pays = main(d).filter((t) => t.amountCents === pay);
			assert.ok(pays.length >= 14, `${pays.length} pays`);
			let bal = d.opening[MOCK_ACCOUNT_IDS.main] ?? 0;
			for (const t of main(d).reverse()) {
				bal += t.amountCents;
				assert.ok(bal >= 0, `${bal} on ${t.bookingDate}`);
			}
			if (currency === "JPY")
				assert.ok(d.transactions.every((t) => Number.isInteger(t.amountCents)));
		});

	it("pays the loan back until nothing is left", () => {
		const repaid = main(of("EUR", "FR", 240_000)).filter(
			(t) => t.counterparty === "Robin",
		);
		assert.ok(repaid.length >= 12, "it was already paid back before");
		assert.ok(repaid.every((t) => t.amountCents === -12_000));
		// what is left on the day the app starts is paid back once, never more
		const over = main(of("EUR", "FR", 240_000, "2025-09-01", 30_000)).filter(
			(t) => t.counterparty === "Robin" && t.bookingDate >= "2025-09-01",
		);
		assert.deepEqual(
			over.map((t) => t.amountCents),
			[-6_000, -12_000, -12_000],
		);
	});
});

describe("MockBankProvider", () => {
	it("serves accounts, balances and filtered transactions", async () => {
		const p = new MockBankProvider({ now: () => NOW });
		const accounts = await p.listAccounts();
		assert.deepEqual(
			accounts.map((a) => [a.name, a.type]),
			[
				["Main · GBP", "current"],
				["Savings", "savings"],
				["Big project", "pocket"],
			],
		);
		const txs = await p.getTransactions(MOCK_ACCOUNT_IDS.main, {
			from: "2026-10-01",
			to: "2026-10-31",
		});
		assert.ok(txs.length > 30);
		assert.ok(
			txs.every(
				(t) =>
					t.bookingDate.startsWith("2026-10") &&
					t.accountId === MOCK_ACCOUNT_IDS.main,
			),
		);
		assert.equal((await p.getBalances(MOCK_ACCOUNT_IDS.main)).length, 2);
		await assert.rejects(
			p.getBalances("nope"),
			(e: unknown) => e instanceof BankError && e.code === "not_found",
		);
	});

	it("has an active 150 day consent and a working auth round trip", async () => {
		const p = new MockBankProvider({ now: () => NOW, consent: "expired" });
		assert.equal((await p.consent()).status, "expired");
		await assert.rejects(
			p.listAccounts(),
			(e: unknown) => e instanceof BankError && e.code === "consent_expired",
		);
		const { url } = await p.startAuth({
			redirectUrl: "http://localhost:3000/api/bank/callback",
			state: "abc",
		});
		const u = new URL(url);
		assert.equal(u.searchParams.get("state"), "abc");
		const c = await p.completeAuth({ code: u.searchParams.get("code") ?? "" });
		assert.equal(c.status, "active");

		const fresh = await new MockBankProvider({ now: () => NOW }).consent();
		assert.equal(fresh.status, "active");
		assert.equal(
			Date.parse(fresh.validUntil ?? "") - NOW.getTime(),
			150 * 86_400_000,
		);
		assert.deepEqual(fresh.aspsp, { name: DEMO_BANK, country: "GB" });
	});
});

describe("createProvider", () => {
	it("is the demo only when it is asked for", () => {
		assert.equal(createProvider({ BANK_PROVIDER: "mock" }).id, "mock");
		assert.equal(providerKindOf({}), "none");
		assert.equal(
			providerKindOf({ ENABLE_BANKING_APP_ID: "x" }),
			"enablebanking",
		);
		assert.throws(
			() => createProvider({}),
			(e: unknown) => e instanceof BankError && e.code === "config",
		);
	});
	it("needs Enable Banking credentials", () => {
		assert.throws(
			() => createProvider({ BANK_PROVIDER: "enablebanking" }),
			(e: unknown) => e instanceof BankError && e.code === "config",
		);
	});
	it("rejects unknown providers", () => {
		assert.throws(
			() => createProvider({ BANK_PROVIDER: "plaid" }),
			/Unknown BANK_PROVIDER/,
		);
	});
});
