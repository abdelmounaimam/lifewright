// Revolut's pockets derived by the sync on PGlite, from lines mapped by the real Enable Banking mapping: one
// account per pocket, balance from the moves, the same after a resync, the person's names, roles and choices
// kept, the role deciding how the moves count, the repairs of stored history, two owners apart, and none
// of it at another bank.

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import { type EbTransaction, mapTransactions } from "#/bank/enable-banking";
import { pocketAccountId } from "#/bank/pockets";
import type { BankProvider } from "#/bank/provider";
import {
	finAccounts,
	finGoals,
	finMerchantRules,
	finTransactions,
} from "#/db/schema";
import type { Engine } from "#/finance/contract";
import { server } from "#/server/app.server";

import { saveSession } from "./bank.server";
import { createFinanceService } from "./core.server";
import { FinanceError } from "./errors";
import type { Me } from "./me";
import { runSync } from "./sync.server";
import { person } from "./test-kit";

// the demo is asked for, here as anywhere
process.env.BANK_PROVIDER ??= "mock";

// the bank is a real one: its name says whether it has pockets
process.env.BANK_PROVIDER = "enablebanking";
after(server.closeDb);
const getDb = server.getDb;

const people = new Map<string, Me>();
/** `owner`, their account connected at `bank`. */
async function at(owner: string, bank = "Revolut"): Promise<Me> {
	const known = people.get(owner);
	if (known) return known;
	const me = await person(owner);
	people.set(owner, me);
	await saveSession(me, "enablebanking", {
		sessionId: `eb-${owner}`,
		aspsp: { name: bank, country: "GB" },
		validUntil: "2027-05-01T00:00:00Z",
		accounts: [],
		createdAt: "2026-11-01T00:00:00Z",
		status: "active",
	});
	return me;
}

const NOW = new Date("2026-12-14T10:00:00Z");
const MAIN = "eb_main_test";
const OWNER_NAME = "Alex Rowe";
const FIRST = pocketAccountId("11111111-2222-4333-8444-555555555555");
const SPENDING = pocketAccountId("66666666-7777-4888-9999-aaaaaaaaaaaa");

const eb = (
	ref: string,
	day: string,
	description: string,
	amount: string,
	side: "DBIT" | "CRDT",
	extra: Partial<EbTransaction> = {},
): EbTransaction => ({
	entry_reference: ref,
	transaction_amount: { amount, currency: "GBP" },
	credit_debit_indicator: side,
	status: "BOOK",
	booking_date: day,
	remittance_information: [description],
	...extra,
});

const BASE: EbTransaction[] = [
	eb(
		"pay",
		"2026-11-30",
		"Payment from HARBOUR STUDIO LTD: SALARY",
		"2150.00",
		"CRDT",
		{
			debtor: { name: "HARBOUR STUDIO LTD" },
		},
	),
	eb(
		"m1",
		"2026-12-03",
		"To GBP MB:11111111-2222-4333-8444-555555555555",
		"640.00",
		"DBIT",
	),
	eb(
		"m2",
		"2026-12-03",
		"To GBP MB:66666666-7777-4888-9999-aaaaaaaaaaaa",
		"315.00",
		"DBIT",
	),
];
/** money taken back from the second pocket to the main account */
const BACK = eb(
	"m3",
	"2026-12-09",
	"From GBP MB:66666666-7777-4888-9999-aaaaaaaaaaaa",
	"120.00",
	"CRDT",
);

/** An Enable Banking like provider: one main account (Revolut lists no Pocket), the lines given. */
function provider(raw: EbTransaction[]): BankProvider {
	const txs = mapTransactions(raw, {
		accountId: MAIN,
		ownerNames: [OWNER_NAME],
	}).lines;
	return {
		id: "enablebanking",
		listAccounts: async () => [
			{
				id: MAIN,
				provider: "enablebanking",
				name: OWNER_NAME,
				iban: "GB00 **** **** **** 0001",
				currency: "GBP",
				type: "current",
			},
		],
		getBalances: async () => [
			{
				accountId: MAIN,
				amountCents: 41_270,
				currency: "GBP",
				asOf: "2026-12-14",
				kind: "booked",
			},
		],
		getTransactions: async () => txs,
		consent: async () => ({
			status: "active",
			validUntil: "2027-05-01T00:00:00Z",
			aspsp: { name: "Revolut", country: "GB" },
		}),
		startAuth: async () => ({ url: "https://example.test" }),
		completeAuth: async () => ({
			status: "active",
			validUntil: null,
			aspsp: null,
		}),
	};
}

const sync = async (owner: string, raw: EbTransaction[]) => {
	const r = await runSync(await at(owner), {
		mode: "attended",
		psu: { ipAddress: "127.0.0.1" },
		now: NOW,
		provider: provider(raw),
	});
	assert.ok(r.ok, JSON.stringify(r));
};

const accounts = async (owner: string) => {
	const db = await getDb();
	return db.select().from(finAccounts).where(eq(finAccounts.owner, owner));
};
const line = async (owner: string, description: string) => {
	const db = await getDb();
	const rows = await db
		.select()
		.from(finTransactions)
		.where(
			and(
				eq(finTransactions.owner, owner),
				eq(finTransactions.description, description),
			),
		);
	assert.equal(rows.length, 1, description);
	return rows[0] as (typeof rows)[number];
};

const service = (owner: string) =>
	createFinanceService(people.get(owner) as Me, {
		engine: {} as Engine,
		cacheMs: 0,
		now: () => NOW,
	});

describe("Revolut Pockets derived from the main account", () => {
	test("first sync: one pocket per uuid, balance from the moves, role not set, moves neither savings nor spending", async () => {
		await sync("pk-alice", BASE);
		const accs = await accounts("pk-alice");
		const m = accs.find((a) => a.id === FIRST);
		const d = accs.find((a) => a.id === SPENDING);
		assert.ok(m && d);
		assert.equal(accs.length, 3);
		assert.equal(m.balanceCents, 64_000);
		assert.equal(d.balanceCents, 31_500);
		assert.equal(m.type, "pocket");
		assert.equal(m.role, "other");
		assert.equal(m.name, "Pocket GBP 1111");
		assert.equal(m.iban, null);
		const t = await line(
			"pk-alice",
			"To GBP MB:11111111-2222-4333-8444-555555555555",
		);
		assert.equal(t.category, "TRANSFER");
		assert.equal(t.internalTransfer, true);
		assert.equal(t.merchant, "Pocket");
	});

	test("manual choices survive, a resync never duplicates, the balance follows the moves back", async () => {
		const svc = service("pk-alice");
		const m1 = await line(
			"pk-alice",
			"To GBP MB:11111111-2222-4333-8444-555555555555",
		);
		const m2 = await line(
			"pk-alice",
			"To GBP MB:66666666-7777-4888-9999-aaaaaaaaaaaa",
		);
		await svc.categorize({ txId: m1.id, category: "SAVINGS", always: false });
		await svc.categorize({ txId: m2.id, category: "TRANSFER", always: false });
		await sync("pk-alice", [...BASE, BACK]);
		await sync("pk-alice", [...BASE, BACK]);
		const accs = await accounts("pk-alice");
		assert.equal(accs.length, 3, "no duplicate pocket");
		assert.equal(
			accs.find((a) => a.id === SPENDING)?.balanceCents,
			31_500 - 12_000,
		);
		const again = await line("pk-alice", m1.description);
		assert.equal(again.category, "SAVINGS");
		assert.equal(again.userCategorized, true);
		assert.equal((await line("pk-alice", m2.description)).category, "TRANSFER");
	});

	test("emergency role and a name: the first level goal finds the pocket, the name and role survive resyncs", async () => {
		const svc = service("pk-alice");
		await svc.setAccountRole({
			accountId: FIRST,
			role: "emergency",
			name: "Emergency fund",
		});
		await svc.setAccountRole({
			accountId: SPENDING,
			role: "spending",
			name: "December bills",
		});
		await sync("pk-alice", [...BASE, BACK]);
		const accs = await accounts("pk-alice");
		const m = accs.find((a) => a.id === FIRST);
		const d = accs.find((a) => a.id === SPENDING);
		assert.equal(m?.name, "Emergency fund");
		assert.equal(m?.role, "emergency");
		assert.equal(d?.name, "December bills");
		assert.equal(d?.role, "spending");
		const db = await getDb();
		const [goal] = await db
			.select()
			.from(finGoals)
			.where(
				and(eq(finGoals.owner, "pk-alice"), eq(finGoals.id, "goal-emergency")),
			);
		assert.equal(goal?.accountId, FIRST);
		// the move back from the spending pocket is a transfer, never income or savings
		const back = await line(
			"pk-alice",
			"From GBP MB:66666666-7777-4888-9999-aaaaaaaaaaaa",
		);
		assert.equal(back.category, "TRANSFER");
		assert.equal(back.internalTransfer, true);
	});

	test("the role decides how a move nobody filed counts: savings role -> SAVINGS, spending -> TRANSFER", async () => {
		await sync("pk-carol", BASE);
		const svc = service("pk-carol");
		const desc = "To GBP MB:11111111-2222-4333-8444-555555555555";
		await svc.setAccountRole({ accountId: FIRST, role: "project" });
		assert.equal((await line("pk-carol", desc)).category, "SAVINGS");
		await svc.setAccountRole({ accountId: FIRST, role: "spending" });
		assert.equal((await line("pk-carol", desc)).category, "TRANSFER");
	});

	test("the bank names its own accounts: only a derived pocket is renamed, and never made the main account", async () => {
		const svc = service("pk-alice");
		await assert.rejects(
			svc.setAccountRole({ accountId: MAIN, role: "main", name: "Mine" }),
			(e) => e instanceof FinanceError && e.code === "invalid",
		);
		await assert.rejects(
			svc.setAccountRole({ accountId: FIRST, role: "main" }),
			(e) => e instanceof FinanceError && e.code === "invalid",
		);
	});

	test("stored history is repaired: a card refund is no transfer, a line filed Family by their rule is not internal", async () => {
		const db = await getDb();
		const stale = {
			owner: "pk-alice",
			accountId: MAIN,
			bookingDate: "2026-09-05",
			valueDate: "2026-09-05",
			currency: "GBP",
			status: "booked" as const,
			internalTransfer: true,
			confidence: 0.99,
		};
		// as another mapping stored them, outside any sync window
		await db.insert(finTransactions).values([
			{
				...stale,
				id: "old-refund",
				amountCents: 3_490,
				description: "Refund from apple.com/bill",
				counterparty: "ALEX ROWE",
				merchant: "Apple Services",
				merchantKey: "apple services",
				category: "TRANSFER",
			},
			{
				...stale,
				id: "old-sent",
				amountCents: -2_000,
				description: "Sent from Revolut To Alex Rowe",
				counterparty: OWNER_NAME,
				merchant: "Sent From Revolut To Alex Rowe",
				merchantKey: "sent from revolut to alex rowe",
				category: "FAMILY",
				confidence: 1,
			},
		]);
		await db.insert(finMerchantRules).values({
			owner: "pk-alice",
			merchantKey: "sent from revolut to alex rowe",
			category: "FAMILY",
		});
		await sync("pk-alice", [...BASE, BACK]);
		const refund = await line("pk-alice", "Refund from apple.com/bill");
		assert.equal(refund.internalTransfer, false);
		assert.equal(refund.category, "SUBSCRIPTIONS");
		const sent = await line("pk-alice", "Sent from Revolut To Alex Rowe");
		assert.equal(sent.category, "FAMILY");
		assert.equal(sent.internalTransfer, false);
	});

	test("two owners: the same Pocket ids, each owner's own rows, names and roles", async () => {
		await sync("pk-bob", BASE);
		const bob = await accounts("pk-bob");
		assert.equal(bob.find((a) => a.id === FIRST)?.role, "other");
		assert.equal(bob.find((a) => a.id === FIRST)?.name, "Pocket GBP 1111");
		await service("pk-bob").setAccountRole({
			accountId: FIRST,
			role: "travel",
			name: "Trips",
		});
		const alice = await accounts("pk-alice");
		assert.equal(alice.find((a) => a.id === FIRST)?.name, "Emergency fund");
		assert.equal(alice.find((a) => a.id === FIRST)?.role, "emergency");
		assert.equal(
			(await line("pk-alice", "To GBP MB:11111111-2222-4333-8444-555555555555"))
				.category,
			"SAVINGS",
		);
	});
});

// "To GBP Rent" is no family spending, "To GBP" on a credit no income
describe("Pocket moves the bank prints without a uuid", () => {
	const RENT = "pocket-name-gbp-rent";
	const LINES = [
		...BASE,
		eb("r1", "2026-12-07", "To GBP Rent", "480.00", "DBIT"),
		eb("r2", "2026-12-09", "To GBP", "95.00", "CRDT"),
	];
	const balance = async (owner: string, id: string) =>
		(await accounts(owner)).find((a) => a.id === id)?.balanceCents;

	test("a named pocket is created once, a return is neither income nor in any balance until they say", async () => {
		await sync("ps-alice", LINES);
		await sync("ps-alice", LINES);
		const accs = await accounts("ps-alice");
		assert.equal(accs.length, 4);
		const rent = accs.find((a) => a.id === RENT);
		assert.equal(rent?.name, "Rent");
		assert.equal(rent?.role, "other");
		assert.equal(rent?.balanceCents, 48_000);
		assert.equal(await balance("ps-alice", SPENDING), 31_500);
		for (const d of ["To GBP Rent", "To GBP"]) {
			const t = await line("ps-alice", d);
			assert.equal(t.category, "TRANSFER", d);
			assert.equal(t.internalTransfer, true, d);
			assert.equal(t.merchant, "Pocket", d);
			assert.equal(t.isSalary, false, d);
		}
	});

	test("lines stored under another reading are repaired, their own filing is kept", async () => {
		const db = await getDb();
		const stale = async (d: string, set: Record<string, unknown>) =>
			db
				.update(finTransactions)
				.set({ internalTransfer: false, ...set })
				.where(
					and(
						eq(finTransactions.owner, "ps-alice"),
						eq(finTransactions.description, d),
					),
				);
		await stale("To GBP Rent", { category: "FAMILY", merchant: "Eur Rent" });
		await stale("To GBP", { category: "INCOME", confidence: 0.4 });
		// neither line is in this sync's window
		await sync("ps-alice", BASE);
		assert.equal((await line("ps-alice", "To GBP Rent")).category, "TRANSFER");
		assert.equal((await line("ps-alice", "To GBP")).category, "TRANSFER");
	});

	test("they say which pocket a return left: its balance goes down, a resync keeps it, and it can be taken back", async () => {
		const svc = service("ps-alice");
		const back = await line("ps-alice", "To GBP");
		// filed by hand before: the pocket's role takes over
		await svc.categorize({
			txId: back.id,
			category: "TRANSFER",
			always: false,
		});
		const r = await svc.setPocket({ txId: back.id, pocketId: SPENDING });
		assert.equal(r.pocketId, SPENDING);
		assert.equal(await balance("ps-alice", SPENDING), 31_500 - 9_500);
		await sync("ps-alice", LINES);
		assert.equal(await balance("ps-alice", SPENDING), 31_500 - 9_500);
		await svc.setAccountRole({ accountId: SPENDING, role: "travel" });
		assert.equal((await line("ps-alice", "To GBP")).category, "SAVINGS");
		await svc.setPocket({ txId: back.id, pocketId: null });
		assert.equal(await balance("ps-alice", SPENDING), 31_500);
		assert.equal((await line("ps-alice", "To GBP")).category, "TRANSFER");
	});

	test("only a move with no pocket takes one, and only one of their derived pockets", async () => {
		const svc = service("ps-alice");
		const back = await line("ps-alice", "To GBP");
		const rent = await line("ps-alice", "To GBP Rent");
		const refused = (code: string) => (e: unknown) =>
			e instanceof FinanceError && e.code === code;
		await assert.rejects(
			svc.setPocket({ txId: rent.id, pocketId: SPENDING }),
			refused("invalid"),
		);
		for (const pocketId of [MAIN, "pocket-name-gbp-nope"])
			await assert.rejects(
				svc.setPocket({ txId: back.id, pocketId }),
				refused("not_found"),
			);
	});

	test("a uuid pocket they name Rent takes over the lines, and the pocket made from the name goes", async () => {
		const svc = service("ps-alice");
		const back = await line("ps-alice", "To GBP");
		await svc.setPocket({ txId: back.id, pocketId: RENT });
		assert.equal(await balance("ps-alice", RENT), 48_000 - 9_500);
		const row = await svc.setAccountRole({
			accountId: FIRST,
			role: "other",
			name: "Rent",
		});
		assert.equal(row.balanceCents, 64_000 + 48_000 - 9_500);
		assert.equal(await balance("ps-alice", RENT), undefined);
		await sync("ps-alice", LINES);
		assert.equal((await accounts("ps-alice")).length, 3, "it stays merged");
	});

	test("money that came in never creates a pocket from its words", async () => {
		await sync("ps-eve", [
			...BASE,
			eb("x1", "2026-12-07", "From GBP Free money", "5.00", "CRDT"),
		]);
		assert.equal((await accounts("ps-eve")).length, 3);
	});

	test("two owners: neither a line nor a pocket of the other", async () => {
		await sync("ps-bob", BASE);
		await sync("ps-carl", LINES);
		const alices = await line("ps-alice", "To GBP");
		await assert.rejects(
			service("ps-bob").setPocket({ txId: alices.id, pocketId: SPENDING }),
			(e) => e instanceof FinanceError && e.code === "not_found",
		);
		// ps-bob has no Rent pocket; ps-carl's and ps-alice's do not count
		await sync("ps-bob", [...BASE, LINES[4] as EbTransaction]);
		const bobs = await line("ps-bob", "To GBP");
		await assert.rejects(
			service("ps-bob").setPocket({ txId: bobs.id, pocketId: RENT }),
			(e) => e instanceof FinanceError && e.code === "not_found",
		);
		const before = await line("ps-alice", "To GBP");
		await service("ps-bob").setPocket({ txId: bobs.id, pocketId: SPENDING });
		assert.equal(await balance("ps-bob", SPENDING), 31_500 - 9_500);
		assert.equal(await balance("ps-carl", SPENDING), 31_500);
		assert.equal((await line("ps-alice", "To GBP")).pocketId, before.pocketId);
	});
});

test("another bank has no pockets: the same words stay lines like any other", async () => {
	await at("ps-other", "Example Bank");
	await sync("ps-other", [
		...BASE,
		eb("r1", "2026-12-07", "To GBP Rent", "480.00", "DBIT"),
	]);
	assert.deepEqual(
		(await accounts("ps-other")).map((a) => a.id),
		[MAIN],
	);
	const t = await line("ps-other", "To GBP Rent");
	assert.equal(t.internalTransfer, false);
	assert.notEqual(t.category, "TRANSFER");
});
