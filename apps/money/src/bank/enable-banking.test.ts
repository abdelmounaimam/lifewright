import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
	canSyncNow,
	createAppJwt,
	type EbTransaction,
	EnableBankingClient,
	JwtSigner,
	loadEnableBankingConfig,
	MemorySessionStore,
	mapBalances,
	mapTransactions,
	parseAmountToCents,
	type StoredSession,
	syncBudget,
} from "./enable-banking";
import { BankError } from "./types";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
	modulusLength: 2048,
	privateKeyEncoding: { type: "pkcs8", format: "pem" },
	publicKeyEncoding: { type: "spki", format: "pem" },
});
const APP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const NOW = new Date("2026-11-17T10:00:00Z");

function decode(part: string) {
	return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

describe("JWT", () => {
	it("has the documented header and claims and verifies with the public key", () => {
		const { token, expiresAt } = createAppJwt({
			appId: APP_ID,
			privateKey,
			now: NOW,
		});
		const [h, p, s] = token.split(".") as [string, string, string];
		assert.deepEqual(decode(h), { typ: "JWT", alg: "RS256", kid: APP_ID });
		const claims = decode(p);
		const iat = Math.floor(NOW.getTime() / 1000);
		assert.deepEqual(claims, {
			iss: "enablebanking.com",
			aud: "api.enablebanking.com",
			iat,
			exp: iat + 3600,
		});
		assert.equal(expiresAt, iat + 3600);
		assert.ok(
			verify(
				"RSA-SHA256",
				Buffer.from(`${h}.${p}`),
				publicKey,
				Buffer.from(s, "base64url"),
			),
		);
		assert.ok(
			!verify(
				"RSA-SHA256",
				Buffer.from(`${h}.${p}x`),
				publicKey,
				Buffer.from(s, "base64url"),
			),
		);
	});

	it("never exceeds the 24 h maximum lifetime", () => {
		const { token } = createAppJwt({
			appId: APP_ID,
			privateKey,
			now: NOW,
			ttlSeconds: 999_999,
		});
		const c = decode(token.split(".")[1] as string);
		assert.equal(c.exp - c.iat, 86_400);
	});

	it("caches the token until close to expiry", () => {
		let now = NOW;
		const signer = new JwtSigner(APP_ID, privateKey, () => now);
		const a = signer.token();
		now = new Date(NOW.getTime() + 30 * 60_000);
		assert.equal(signer.token(), a);
		now = new Date(NOW.getTime() + 59 * 60_000);
		assert.notEqual(signer.token(), a);
	});

	it("rejects a bad PEM as a config error", () => {
		assert.throws(
			() => new JwtSigner(APP_ID, "not a key"),
			(e: unknown) => e instanceof BankError && e.code === "config",
		);
	});
});

describe("config", () => {
	it("reads the key from a path, accepts escaped newlines, requires the app id", (t) => {
		const dir = mkdtempSync(join(tmpdir(), "money-eb-"));
		t.after(() => rmSync(dir, { recursive: true, force: true }));
		const file = join(dir, `${APP_ID}.pem`);
		writeFileSync(file, privateKey);
		const store = new MemorySessionStore();
		const a = loadEnableBankingConfig(
			{ ENABLE_BANKING_APP_ID: APP_ID, ENABLE_BANKING_PRIVATE_KEY_PATH: file },
			{ sessionStore: store },
		);
		assert.equal(a.privateKeyPem, privateKey);
		const b = loadEnableBankingConfig(
			{
				ENABLE_BANKING_APP_ID: APP_ID,
				ENABLE_BANKING_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
			},
			{ sessionStore: store },
		);
		assert.equal(b.privateKeyPem, privateKey);
		const lost = loadEnableBankingConfig(
			{
				ENABLE_BANKING_APP_ID: APP_ID,
				ENABLE_BANKING_PRIVATE_KEY: privateKey.replace(/\n/g, ""),
			},
			{ sessionStore: store },
		);
		assert.equal(lost.privateKeyPem, privateKey, "its line breaks were lost");
		assert.throws(
			() =>
				loadEnableBankingConfig(
					{ ENABLE_BANKING_PRIVATE_KEY: privateKey },
					{ sessionStore: store },
				),
			/APP_ID/,
		);
	});
});

describe("amounts and balances", () => {
	it("parses decimal strings exactly", () => {
		assert.equal(parseAmountToCents("12.3", "EUR"), 1230);
		assert.equal(parseAmountToCents("-0.5", "EUR"), -50);
		assert.equal(parseAmountToCents("1999.99", "EUR"), 199_999);
		assert.equal(parseAmountToCents("7", "EUR"), 700);
		assert.equal(parseAmountToCents("0.105", "EUR"), 11);
		assert.equal(parseAmountToCents("1200", "JPY"), 1200, "yen have no cents");
		assert.equal(parseAmountToCents("1.234", "KWD"), 1234, "dinars have mils");
		assert.throws(() => parseAmountToCents("abc", "EUR"));
	});

	it("keeps one booked and one available balance", () => {
		const b = mapBalances(
			[
				{
					balance_amount: { amount: "120.50", currency: "EUR" },
					balance_type: "XPCD",
				},
				{
					balance_amount: { amount: "130.00", currency: "EUR" },
					balance_type: "CLBD",
					reference_date: "2026-11-18",
				},
				{
					balance_amount: { amount: "118.20", currency: "EUR" },
					balance_type: "ITAV",
				},
			],
			"acc",
			"2026-11-17",
		);
		assert.deepEqual(b, [
			{
				accountId: "acc",
				amountCents: 13_000,
				currency: "EUR",
				asOf: "2026-11-18",
				kind: "booked",
			},
			{
				accountId: "acc",
				amountCents: 11_820,
				currency: "EUR",
				asOf: "2026-11-17",
				kind: "available",
			},
		]);
	});
});

const SAMPLE: EbTransaction[] = [
	{
		entry_reference: "rev-001",
		merchant_category_code: "5411",
		transaction_amount: { amount: "23.47", currency: "EUR" },
		creditor: { name: "CARREFOUR CITY" },
		credit_debit_indicator: "DBIT",
		status: "BOOK",
		booking_date: "2026-11-17",
		value_date: "2026-11-17",
		remittance_information: ["Carrefour City"],
	},
	{
		entry_reference: "rev-002",
		transaction_amount: { amount: "2000.12", currency: "EUR" },
		debtor: { name: "HARBOUR STUDIO LTD" },
		debtor_account: { iban: "FR0030004000031234567890143" },
		credit_debit_indicator: "CRDT",
		status: "BOOK",
		booking_date: "2026-10-30",
		value_date: "2026-10-30",
		remittance_information: ["SALARY OCTOBER 2026"],
	},
	{
		transaction_amount: { amount: "-14.90", currency: "EUR" },
		creditor: { name: "UBER EATS" },
		merchant_category_code: "5814",
		credit_debit_indicator: "DBIT",
		status: "PDNG",
		transaction_date: "2026-11-17",
		remittance_information: ["Uber Eats"],
	},
	{
		entry_reference: "rev-003",
		transaction_amount: { amount: "50.00", currency: "EUR" },
		credit_debit_indicator: "DBIT",
		status: "BOOK",
		booking_date: "2026-11-02",
		remittance_information: ["To pocket EUR Big project"],
	},
	{
		entry_reference: "rev-004",
		transaction_amount: { amount: "9.99", currency: "EUR" },
		credit_debit_indicator: "DBIT",
		status: "CNCL",
		booking_date: "2026-11-02",
		remittance_information: ["Spotify"],
	},
	// two identical lines without reference: distinct, reproducible ids
	{
		transaction_amount: { amount: "2.10", currency: "EUR" },
		credit_debit_indicator: "DBIT",
		status: "BOOK",
		booking_date: "2026-11-03",
		remittance_information: ["BUS TICKET"],
	},
	{
		transaction_amount: { amount: "2.10", currency: "EUR" },
		credit_debit_indicator: "DBIT",
		status: "BOOK",
		booking_date: "2026-11-03",
		remittance_information: ["BUS TICKET"],
	},
	{
		entry_reference: "rev-005",
		transaction_amount: { amount: "300.00", currency: "EUR" },
		creditor: { name: "ALEX MORGAN" },
		creditor_account: { iban: "FR76 1234 5678 9012 3456 7890 123" },
		credit_debit_indicator: "DBIT",
		status: "BOOK",
		booking_date: "2026-11-04",
		remittance_information: ["To my other bank"],
	},
];

describe("transaction mapping", () => {
	const ctx = {
		accountId: "eb_main",
		isOwnIban: (iban: string) =>
			iban.replace(/\s/g, "") === "FR7612345678901234567890123",
		pockets: true,
	};
	const mapped = mapTransactions(SAMPLE, ctx).lines;

	it("maps sign, cents, dates, counterparty, merchant, mcc and status", () => {
		const [card, salary, pending] = mapped;
		assert.equal(mapped.length, 7, "cancelled line dropped");
		assert.deepEqual(
			{ ...card },
			{
				id: card?.id,
				accountId: "eb_main",
				bookingDate: "2026-11-17",
				valueDate: "2026-11-17",
				amountCents: -2347,
				currency: "EUR",
				description: "Carrefour City",
				counterparty: "CARREFOUR CITY",
				merchant: "Carrefour City",
				mcc: "5411",
				status: "booked",
				internalTransfer: false,
			},
		);
		assert.equal(salary?.amountCents, 200_012);
		assert.equal(salary?.counterparty, "HARBOUR STUDIO LTD");
		assert.equal(salary?.description, "SALARY OCTOBER 2026");
		assert.equal(
			pending?.amountCents,
			-1490,
			"negative amount with DBIT stays negative once",
		);
		assert.equal(pending?.status, "pending");
		assert.equal(pending?.bookingDate, "2026-11-17");
	});

	it("flags pocket moves and transfers to own IBANs as internal", () => {
		assert.equal(mapped[3]?.internalTransfer, true);
		assert.equal(mapped[6]?.internalTransfer, true);
		assert.equal(mapped[1]?.internalTransfer, false);
	});

	it("reads pockets only at the bank that has them", () => {
		const [, , , other] = mapTransactions(SAMPLE, {
			...ctx,
			pockets: false,
		}).lines;
		assert.equal(other?.internalTransfer, false);
	});

	it("builds stable ids", () => {
		const again = mapTransactions(SAMPLE, ctx).lines;
		assert.deepEqual(
			again.map((t) => t.id),
			mapped.map((t) => t.id),
		);
		assert.equal(new Set(mapped.map((t) => t.id)).size, mapped.length);
		assert.notEqual(mapped[4]?.id, mapped[5]?.id);
		const otherAccount = mapTransactions(SAMPLE, {
			accountId: "eb_other",
		}).lines;
		assert.notEqual(otherAccount[0]?.id, mapped[0]?.id);
	});

	it("leaves out and counts a line without a day or an amount, and keeps nothing the bank sent", () => {
		const [first] = SAMPLE as [EbTransaction];
		const undated = { ...first, entry_reference: "no-day" };
		delete undated.booking_date;
		delete undated.value_date;
		delete undated.transaction_date;
		const { lines, unreadable } = mapTransactions(
			[
				undated,
				{ ...undated, booking_date: "soon" },
				{ ...first, transaction_amount: { amount: "?", currency: "EUR" } },
				...SAMPLE,
			],
			ctx,
		);
		assert.equal(unreadable, 3);
		assert.deepEqual(
			lines.map((t) => t.id),
			mapped.map((t) => t.id),
		);
		assert.ok(!JSON.stringify(lines).includes("7890"), "no IBAN");
	});
});

// ---------------------------------------------------------------- client with a fake fetch

interface Call {
	method: string;
	url: URL;
	headers: Record<string, string>;
	body: unknown;
}

function fakeFetch(
	handler: (c: Call) => {
		status?: number;
		body: unknown;
		headers?: Record<string, string>;
	},
) {
	const calls: Call[] = [];
	const fn = (async (input: string | URL | Request, init?: RequestInit) => {
		const c: Call = {
			method: init?.method ?? "GET",
			url: new URL(
				typeof input === "string"
					? input
					: input instanceof URL
						? input.href
						: input.url,
			),
			headers: (init?.headers ?? {}) as Record<string, string>,
			// oxlint-disable-next-line typescript/no-base-to-string -- the client under test only sends JSON text
			body: init?.body ? JSON.parse(String(init.body)) : undefined,
		};
		calls.push(c);
		const r = handler(c);
		return new Response(JSON.stringify(r.body), {
			status: r.status ?? 200,
			headers: { "content-type": "application/json", ...(r.headers ?? {}) },
		});
	}) as typeof fetch;
	return { fn, calls };
}

const SESSION: StoredSession = {
	sessionId: "sess-1",
	aspsp: { name: "Revolut", country: "FR" },
	validUntil: "2027-04-18T10:00:00.000Z",
	accounts: [
		{
			id: "eb_main",
			uid: "uid-main",
			name: "EUR",
			iban: "FR76 **** **** **** 0123",
			ibanHash: null,
			currency: "EUR",
			type: "current",
		},
	],
	createdAt: "2026-10-20T10:00:00.000Z",
	status: "active",
};

function client(
	fetchFn: typeof fetch,
	store = new MemorySessionStore({ ...SESSION }),
	sleeps: number[] = [],
) {
	return new EnableBankingClient({
		appId: APP_ID,
		privateKeyPem: privateKey,
		sessionStore: store,
		fetch: fetchFn,
		now: () => NOW,
		bankName: "revolut",
		bankCountry: "FR",
		language: "fr",
		sleep: async (ms) => {
			sleeps.push(ms);
		},
	});
}

const tx = (ref: string, day: string): EbTransaction => ({
	entry_reference: ref,
	transaction_amount: { amount: "1.00", currency: "EUR" },
	credit_debit_indicator: "DBIT",
	status: "BOOK",
	booking_date: day,
	remittance_information: ["X"],
});

describe("EnableBankingClient", () => {
	it("gives up on a hung request after the timeout, as a network error", async () => {
		let calls = 0;
		const hang = ((_input: string | URL | Request, init?: RequestInit) => {
			calls++;
			return new Promise<Response>((_resolve, reject) => {
				// AbortSignal.timeout does not hold the event loop open: this does, until the abort
				const keep = setTimeout(() => {}, 5_000);
				init?.signal?.addEventListener("abort", () => {
					clearTimeout(keep);
					reject(init.signal?.reason);
				});
			});
		}) as typeof fetch;
		const c = new EnableBankingClient({
			appId: APP_ID,
			privateKeyPem: privateKey,
			sessionStore: new MemorySessionStore({ ...SESSION }),
			fetch: hang,
			now: () => NOW,
			sleep: async () => {},
			maxRetries: 1,
			timeoutMs: 20,
		});
		await assert.rejects(
			c.getBalances("eb_main"),
			(err: unknown) => err instanceof BankError && err.code === "network",
		);
		assert.equal(calls, 2, "retried once");
	});

	it("follows continuation keys until the last page", async () => {
		const pages: Record<
			string,
			{ transactions: EbTransaction[]; continuation_key?: string | null }
		> = {
			"": {
				transactions: [tx("a", "2026-11-01"), tx("b", "2026-11-02")],
				continuation_key: "k1",
			},
			k1: { transactions: [], continuation_key: "k2" },
			k2: { transactions: [tx("c", "2026-11-03")], continuation_key: null },
		};
		const f = fakeFetch((c) => ({
			body: pages[c.url.searchParams.get("continuation_key") ?? ""],
		}));
		const out = await client(f.fn).getTransactions("eb_main", {
			from: "2026-11-01",
			to: "2026-12-31",
		});
		assert.equal(out.length, 3);
		assert.equal(f.calls.length, 3);
		for (const c of f.calls) {
			assert.equal(c.url.pathname, "/accounts/uid-main/transactions");
			assert.equal(c.url.searchParams.get("date_from"), "2026-11-01");
			assert.equal(
				c.url.searchParams.get("date_to"),
				"2026-11-17",
				"clamped to today",
			);
			assert.match(
				c.headers.Authorization ?? "",
				/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/,
			);
		}
		assert.equal(f.calls[2]?.url.searchParams.get("continuation_key"), "k2");
		assert.ok(out.every((t) => t.accountId === "eb_main"));
	});

	it("stops on a repeated continuation key", async () => {
		const f = fakeFetch(() => ({
			body: { transactions: [], continuation_key: "same" },
		}));
		await assert.rejects(
			client(f.fn).getTransactions("eb_main", {
				from: "2026-11-01",
				to: "2026-11-02",
			}),
			/continuation_key twice/,
		);
	});

	it("passes PSU headers when the user is present", async () => {
		const f = fakeFetch(() => ({ body: { balances: [] } }));
		await client(f.fn).getBalances("eb_main", {
			psu: { ipAddress: "203.0.113.7", userAgent: "A browser" },
		});
		assert.equal(f.calls[0]?.headers["Psu-Ip-Address"], "203.0.113.7");
		assert.equal(f.calls[0]?.headers["Psu-User-Agent"], "A browser");
	});

	it("retries aggregator 429s after Retry-After", async () => {
		let n = 0;
		const sleeps: number[] = [];
		const f = fakeFetch(() =>
			n++ === 0
				? {
						status: 429,
						body: { message: "Too many requests", code: 429 },
						headers: { "retry-after": "2" },
					}
				: {
						body: {
							balances: [
								{
									balance_amount: { amount: "10.00", currency: "EUR" },
									balance_type: "CLBD",
								},
							],
						},
					},
		);
		const b = await client(f.fn, undefined, sleeps).getBalances("eb_main");
		assert.equal(b[0]?.amountCents, 1000);
		assert.deepEqual(sleeps, [2000]);
	});

	it("does not retry the bank's daily limit", async () => {
		const f = fakeFetch(() => ({
			status: 429,
			body: {
				message: "ASPSP Rate limit exceeded",
				error: "ASPSP_RATE_LIMIT_EXCEEDED",
			},
			headers: { "retry-after": "3600" },
		}));
		await assert.rejects(
			client(f.fn).getBalances("eb_main"),
			(e: unknown) =>
				e instanceof BankError &&
				e.code === "rate_limited" &&
				e.retryAfterSeconds === 3600,
		);
		assert.equal(f.calls.length, 1);
	});

	it("turns an expired session into consent_expired and remembers it", async () => {
		const store = new MemorySessionStore({ ...SESSION });
		const f = fakeFetch(() => ({
			status: 401,
			body: { message: "Session is expired", error: "EXPIRED_SESSION" },
		}));
		const c = client(f.fn, store);
		await assert.rejects(
			c.getTransactions("eb_main", { from: "2026-11-01", to: "2026-11-02" }),
			(e: unknown) => e instanceof BankError && e.code === "consent_expired",
		);
		assert.equal((await c.consent()).status, "expired");
		await assert.rejects(
			c.listAccounts(),
			(e: unknown) => e instanceof BankError && e.code === "consent_expired",
		);
	});

	it("startAuth asks for the person's bank, as the list spells it, with a clamped validity", async () => {
		const f = fakeFetch((c) =>
			c.url.pathname === "/aspsps"
				? {
						body: {
							aspsps: [
								{
									name: "Revolut",
									country: "FR",
									maximum_consent_validity: 90 * 86_400,
								},
							],
						},
					}
				: {
						body: {
							url: "https://tilisy.enablebanking.com/auth/xyz",
							authorization_id: "auth-1",
						},
					},
		);
		const r = await client(f.fn, new MemorySessionStore()).startAuth({
			redirectUrl: "https://money.example/api/bank/callback",
			state: "st-1",
		});
		assert.equal(r.url, "https://tilisy.enablebanking.com/auth/xyz");
		const auth = f.calls.find((c) => c.url.pathname === "/auth");
		assert.equal(auth?.method, "POST");
		assert.deepEqual(auth?.body, {
			access: {
				valid_until: new Date(NOW.getTime() + 90 * 86_400_000).toISOString(),
			},
			aspsp: { name: "Revolut", country: "FR" },
			state: "st-1",
			redirect_url: "https://money.example/api/bank/callback",
			psu_type: "personal",
			language: "fr",
		});
	});

	it("a bank that is not in the list: the answer names those that look like it", async () => {
		const f = fakeFetch(() => ({
			body: {
				aspsps: ["Lloyds Bank", "Bank of Scotland", "Monzo"].map((name) => ({
					name,
					country: "GB",
				})),
			},
		}));
		const c = new EnableBankingClient({
			appId: APP_ID,
			privateKeyPem: privateKey,
			sessionStore: new MemorySessionStore(),
			fetch: f.fn,
			now: () => NOW,
			bankName: "Lloyds",
			bankCountry: "GB",
		});
		await assert.rejects(
			c.startAuth({ redirectUrl: "https://money.example", state: "s" }),
			(e: unknown) =>
				e instanceof BankError &&
				e.code === "config" &&
				/no bank called "Lloyds" in GB/.test(e.message) &&
				/Lloyds Bank/.test(e.message) &&
				!/Monzo/.test(e.message),
		);
	});

	it("completeAuth stores the session with stable account ids and closes the old one", async () => {
		const store = new MemorySessionStore({ ...SESSION });
		const f = fakeFetch((c) =>
			c.method === "DELETE"
				? { body: { message: "OK" } }
				: {
						body: {
							session_id: "sess-2",
							aspsp: { name: "Revolut", country: "FR" },
							psu_type: "personal",
							access: { valid_until: "2027-05-18T10:00:00Z" },
							accounts: [
								{
									uid: "uid-new",
									account_id: { iban: "FR7612345678901234567890123" },
									name: "EUR",
									currency: "EUR",
									cash_account_type: "CACC",
								},
							],
						},
					},
		);
		const consent = await client(f.fn, store).completeAuth({ code: "code-1" });
		assert.equal(consent.status, "active");
		const saved = await store.load();
		assert.equal(saved?.sessionId, "sess-2");
		assert.equal(saved?.accounts[0]?.uid, "uid-new");
		assert.match(saved?.accounts[0]?.id ?? "", /^eb_[0-9a-f]{16}$/);
		assert.equal(saved?.accounts[0]?.iban, "FR76 **** **** **** 0123");
		assert.deepEqual(f.calls[0]?.body, { code: "code-1" });
		assert.equal(f.calls[1]?.method, "DELETE");
		assert.equal(f.calls[1]?.url.pathname, "/sessions/sess-1");
	});

	it("a move between two connected accounts is internal whatever name the bank prints", async (t) => {
		const MAIN = "GB12 TEST 1111 1122 2222 22";
		const SAVINGS = "GB34TEST11111133333333";
		const move = (to: string, name: string) => ({
			...tx(`to-${name}`, "2026-11-18"),
			creditor: { name },
			creditor_account: { iban: to },
			remittance_information: ["Monthly transfer"],
		});
		const undated = { ...move(MAIN, "Jo Private"), booking_date: null };
		const store = new MemorySessionStore();
		const f = fakeFetch((c) =>
			c.url.pathname === "/sessions"
				? {
						body: {
							session_id: "s",
							aspsp: { name: "Example Bank", country: "GB" },
							access: { valid_until: "2027-05-18T10:00:00Z" },
							accounts: [MAIN, SAVINGS].map((iban, i) => ({
								uid: `uid-${i}`,
								account_id: { iban },
								// several currencies in one: the person's own is meant
								currency: "XXX",
							})),
						},
					}
				: {
						body: {
							transactions: [
								move("gb34 test 1111 1133 3333 33", "MR A MORGAN"),
								move("GB56TEST11111144444444", "Jo Private"),
								undated,
							],
						},
					},
		);
		const warned = t.mock.method(console, "warn", () => {});
		const c = client(f.fn, store);
		await c.completeAuth({ code: "c" });
		const saved = await store.load();
		assert.equal(saved?.accounts[0]?.currency, "EUR");
		assert.ok(!/11111133333333/.test(JSON.stringify(saved)), "no IBAN kept");
		const lines = await c.getTransactions(saved?.accounts[0]?.id as string, {
			from: "2026-11-01",
			to: "2026-11-17",
		});
		assert.deepEqual(
			lines.map((l) => [l.counterparty, l.internalTransfer]),
			[
				["MR A MORGAN", true],
				["Jo Private", false],
			],
		);
		assert.deepEqual(
			warned.mock.calls.map((call) => call.arguments),
			[["[bank] 1 of 3 lines left out: no day or no amount"]],
		);
	});

	it("reports consent states from the store", async () => {
		const f = fakeFetch(() => ({ body: {} }));
		assert.equal(
			(await client(f.fn, new MemorySessionStore()).consent()).status,
			"none",
		);
		const soon = new MemorySessionStore({
			...SESSION,
			validUntil: "2026-11-22T10:00:00Z",
		});
		assert.equal((await client(f.fn, soon).consent()).status, "expiring");
		assert.equal((await client(f.fn).consent()).status, "active");
	});
});

describe("PSD2 unattended budget", () => {
	const at = (h: number) =>
		new Date(NOW.getTime() - h * 3_600_000).toISOString();
	it("allows 4 per rolling 24 h", () => {
		assert.equal(canSyncNow([], NOW), true);
		assert.equal(canSyncNow([at(1), at(5), at(10)], NOW), true);
		assert.equal(canSyncNow([at(1), at(5), at(10), at(20)], NOW), false);
		assert.equal(
			canSyncNow([at(1), at(5), at(10), at(25)], NOW),
			true,
			"older than 24 h does not count",
		);
	});
	it("tells when the next sync opens", () => {
		const b = syncBudget([at(2), at(6), at(12), at(20)], NOW);
		assert.equal(b.remaining, 0);
		assert.equal(
			b.nextAllowedAt,
			new Date(NOW.getTime() + 4 * 3_600_000).toISOString(),
		);
	});
});
