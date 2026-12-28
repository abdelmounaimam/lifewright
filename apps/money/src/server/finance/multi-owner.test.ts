// Two people on one server: alice, whose copy it is, and bob, on PGlite in memory, with the real engine and
// the demo bank: seeding, every read and write, the bank sessions and the first real connection, the
// background pass and what it sends, and the tools of the connector. Nothing one does may be read, shown,
// changed or sent to the other. (Whose device a notification goes to, and whose token a call carries: the
// frame's tests.)

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Notify } from "@lifewright/app/server";
import { connectTools } from "@lifewright/app/testing";
import { and, eq } from "drizzle-orm";

import type { StoredSession } from "#/bank/provider";
import {
	finAccounts,
	finBankSessions,
	finDailyBalances,
	finExpectedEvents,
	finGoals,
	finManualEntries,
	finMerchantRules,
	finMonthCloses,
	finNudgeLog,
	finPlanVersions,
	finReviewAnswers,
	finSettings,
	finSyncRuns,
	finTrajectory,
	finTransactions,
} from "#/db/schema";
import { engine } from "#/finance/engine";
import { server } from "#/server/app.server";

import {
	consentFor,
	dbSessionStore,
	loadSession,
	markConsentExpired,
	providerEnvFor,
	saveSession,
	simulateMockConsent,
} from "./bank.server";
import { createFinanceService } from "./core.server";
import { completeBankConnection } from "./go-live.server";
import type { Me } from "./me";
import { tick } from "./scheduler.server";
import { loadSnapshot } from "./snapshot.server";
import {
	count,
	FakeEnableBanking,
	NO_ANSWERS,
	NOW,
	person,
	synced,
	TODAY,
} from "./test-kit";

// the demo is asked for, here as anywhere
process.env.BANK_PROVIDER ??= "mock";

const A = "alice";
const B = "bob";
// Sunday 22 November 2026, 19:30 in London: the weekly check-in window
const SUNDAY_EVENING = new Date("2026-11-22T19:30:00Z");

const people: Record<string, Me> = {};
const me = (owner: string) => people[owner] as Me;
const sent: { owner: string; kind: string; tag: string }[] = [];
const send: Notify = async (owner, kind, p) => {
	sent.push({ owner, kind, tag: p.tag });
	return 1;
};
const svc = (owner: string) =>
	createFinanceService(me(owner), {
		engine,
		// the snapshot cache on: a cached snapshot of one owner must never answer the other
		cacheMs: 60_000,
		now: () => NOW,
		send,
	});

/** Every table's row count for one owner. */
async function census(owner: string) {
	const out: Record<string, number> = {};
	for (const [name, t] of Object.entries({
		finAccounts,
		finTransactions,
		finDailyBalances,
		finMonthCloses,
		finReviewAnswers,
		finNudgeLog,
		finPlanVersions,
		finManualEntries,
		finMerchantRules,
		finTrajectory,
		finGoals,
		finExpectedEvents,
		finSyncRuns,
		finSettings,
		finBankSessions,
	}))
		out[name] = await count(t, owner);
	return out;
}

before(async () => {
	people[A] = { ...(await synced(A, NOW, engine)), isCopyOwner: true };
	people[B] = {
		...(await person(B, { ...NO_ANSWERS, monthlyPay: 1_700 })),
		isCopyOwner: false,
	};
});
after(server.closeDb);

describe("two owners on one server", () => {
	test("each person starts from their own answers: nothing of the other's plan reaches them", async () => {
		assert.ok((await svc(B).syncNow()).added > 500);

		const a = await svc(A).settings();
		const b = await svc(B).settings();
		assert.equal(a.loan.initialCents, 240_000);
		assert.ok(a.payday.employerHints.includes("HARBOUR STUDIO"));
		// bob said what comes in each month and nothing else: no loan, no employer, no rule, no one-off of alice's
		assert.equal(b.loan.initialCents, 0);
		assert.deepEqual(b.loan.matchers, []);
		assert.deepEqual(b.payday.employerHints, []);
		assert.deepEqual(b.rules, { interestFree: false, zakat: false });
		assert.equal(await count(finExpectedEvents, B), 0);
		assert.equal(await count(finPlanVersions, B), 1);
		assert.equal((await svc(B).plans())[0]?.expectedNetCents, 170_000);
		assert.deepEqual(
			(await svc(B).snapshot()).goals.map((g) => g.kind),
			["emergency", "emergency"],
		);
		// their own demo (separate rows), and every screen answers on it
		assert.ok((await count(finTransactions, B)) > 500);
		const s = svc(B);
		await s.today();
		await s.month();
		await s.goals();
		await s.recurring();
		await s.review();
		await s.weekly();
		await s.canIAfford({ amountCents: 9_000, envelope: "personal" });
	});

	test("a write of one owner never shows in the other's reads, on the same transaction ids", async () => {
		// the demo gives everyone the same ids
		const theirs = (await svc(B).transactions({ limit: 200 })).items;
		const tx = (await svc(A).transactions({ limit: 200 })).items.find(
			(t) =>
				t.status === "booked" &&
				t.category === "GROCERIES" &&
				theirs.some((o) => o.id === t.id),
		);
		assert.ok(tx, "a line both have");
		const bobTx = theirs.find((t) => t.id === tx.id);
		// bob's snapshot is cached now
		const bobBefore = await svc(B).today();
		const bobSettings = await svc(B).settings();
		const bobPlans = await svc(B).plans();
		const bobAccounts = await svc(B).accounts();

		await svc(A).categorize({
			txId: tx.id,
			category: "EATING_OUT",
			always: true,
		});
		await svc(A).setNote({ txId: tx.id, note: "alice's note" });
		await svc(A).setExceptional({ txId: tx.id, exceptional: true });
		const manual = await svc(A).recordManual({
			kind: "expense",
			day: TODAY,
			amountCents: 4_200,
			label: "alice cash",
			envelope: null,
			note: null,
		});
		const goal = await svc(A).setGoal({
			kind: "purchase",
			name: "Alice bike",
			targetCents: 50_000,
		});
		await svc(A).addExpected({
			direction: "in",
			day: "2026-12-15",
			amountCents: 10_000,
			label: "alice bonus",
			exceptional: true,
		});
		await svc(A).updatePlan({
			fromMonth: "2026-12",
			savingsTargetCents: 12_345,
			reason: "alice saves more",
		});
		await svc(A).updateSettings({
			bufferCents: 55_555,
			loan: { matchers: ["Alice Lender"] },
		});
		await svc(A).answerReview({
			month: "2026-10",
			envelope: "groceries",
			worthIt: "less",
		});
		const pocket = bobAccounts.find((x) => x.role !== "main");
		if (pocket)
			await svc(A).setAccountRole({ accountId: pocket.id, role: "other" });

		const { db } = me(A);
		const [bobRow] = await db
			.select()
			.from(finTransactions)
			.where(and(eq(finTransactions.owner, B), eq(finTransactions.id, tx.id)));
		assert.equal(bobRow?.note, null);
		assert.equal(bobRow?.category, bobTx?.category);
		assert.equal(bobRow?.exceptional, false);
		assert.equal(bobRow?.userCategorized, false);
		assert.equal(await count(finMerchantRules, B), 0);
		const written = (o: string) => svc(o).transactions({ q: "alice cash" });
		assert.equal((await written(B)).totalCount, 0);
		assert.equal(await count(finGoals, B), 2);
		assert.equal(await count(finExpectedEvents, B), 0);
		assert.equal(await count(finReviewAnswers, B), 0);
		assert.deepEqual(await svc(B).plans(), bobPlans);
		assert.deepEqual(await svc(B).settings(), bobSettings);
		assert.deepEqual(await svc(B).accounts(), bobAccounts);
		// a fresh read (no cache) says the same as before alice's writes
		const fresh = createFinanceService(me(B), {
			engine,
			cacheMs: 0,
			now: () => NOW,
		});
		assert.deepEqual((await fresh.today()).safeToSpend, bobBefore.safeToSpend);
		const bobLine = (await fresh.transactions({ limit: 200 })).items.find(
			(t) => t.id === tx.id,
		);
		assert.equal(bobLine?.note ?? null, null);

		// alice's own reads see all of it
		const aliceLine = (await svc(A).transactions({ limit: 200 })).items.find(
			(t) => t.id === tx.id,
		);
		assert.equal(aliceLine?.note, "alice's note");
		assert.equal((await svc(A).settings()).bufferCents, 55_555);

		// ids of alice's rows mean nothing on bob's side
		await assert.rejects(svc(B).deleteManual(manual.id), /not found/i);
		await assert.rejects(svc(B).archiveGoal(goal.id), /not found/i);
		assert.equal((await written(A)).totalCount, 1);
		const [still] = await db
			.select({ archived: finGoals.archived })
			.from(finGoals)
			.where(and(eq(finGoals.owner, A), eq(finGoals.id, goal.id)));
		assert.equal(still?.archived, false);
		// the same goal id sent by bob is another goal, bob's own: alice's stays as it was
		await svc(B).setGoal({
			id: goal.id,
			kind: "purchase",
			name: "Bob's",
			targetCents: 1,
		});
		const [aliceGoal] = await db
			.select({ name: finGoals.name })
			.from(finGoals)
			.where(and(eq(finGoals.owner, A), eq(finGoals.id, goal.id)));
		assert.equal(aliceGoal?.name, "Alice bike");
		await svc(B).archiveGoal(goal.id);
	});

	test("bank sessions: one per owner, a reconnect, an expiry or a clear touches no one else", async () => {
		await simulateMockConsent(me(A), NOW);
		await simulateMockConsent(me(B), NOW);
		const aSession = await loadSession(me(A), "mock");
		assert.equal(aSession?.sessionId, `mock-${A}`);
		assert.equal((await loadSession(me(B), "mock"))?.sessionId, `mock-${B}`);

		await markConsentExpired(me(A));
		assert.equal(
			(await consentFor(me(A), { now: () => NOW })).status,
			"expired",
		);
		assert.equal(
			(await consentFor(me(B), { now: () => NOW })).status,
			"active",
		);

		await dbSessionStore(me(B), "mock").clear();
		assert.equal(await loadSession(me(B)), null);
		assert.equal((await loadSession(me(A)))?.sessionId, `mock-${A}`);

		// an Enable Banking session of alice is no session of bob's
		const eb: StoredSession = {
			sessionId: "eb-alice",
			aspsp: { name: "Example Bank", country: "GB" },
			validUntil: new Date(NOW.getTime() + 90 * 86_400_000).toISOString(),
			accounts: [],
			createdAt: NOW.toISOString(),
			status: "active",
		};
		await saveSession(me(A), "enablebanking", eb);
		assert.equal(await dbSessionStore(me(B)).load(), null);
		assert.equal((await dbSessionStore(me(A)).load())?.sessionId, "eb-alice");
		// back to the demo for the next test
		await simulateMockConsent(me(A), NOW);
		await simulateMockConsent(me(B), NOW);
	});

	test("BANK_OWNER_NAMES, the names of whose copy this is, reach only their provider", () => {
		const env = { BANK_PROVIDER: "enablebanking", BANK_OWNER_NAMES: "Alice A" };
		assert.equal(providerEnvFor(me(A), env).BANK_OWNER_NAMES, "Alice A");
		assert.equal(providerEnvFor(me(B), env).BANK_OWNER_NAMES, undefined);
	});

	test("alice going live purges her demo rows only: bob's demo, session and input stay whole", async () => {
		// bob's own input on top of the demo
		await svc(B).recordManual({
			kind: "income",
			day: TODAY,
			amountCents: 1_000,
			label: "bob cash",
			envelope: null,
			note: null,
		});
		await svc(B).answerReview({
			month: "2026-10",
			envelope: "going_out",
			worthIt: "more",
		});
		const bobBefore = await census(B);
		const bobSession = await loadSession(me(B));
		assert.ok(bobBefore.finTransactions > 500);

		const r = await completeBankConnection(
			me(A),
			{
				code: "the-code",
				now: () => NOW,
				provider: new FakeEnableBanking(me(A)),
			},
			{ engine, send },
		);
		assert.equal(r.ok, true);

		const { db } = me(A);
		const aliceMock = await db
			.select({ id: finAccounts.id })
			.from(finAccounts)
			.where(and(eq(finAccounts.owner, A), eq(finAccounts.provider, "mock")));
		assert.equal(aliceMock.length, 0, "alice's demo accounts are gone");
		assert.equal((await loadSession(me(A)))?.sessionId, "eb-alice");

		assert.deepEqual(await census(B), bobBefore);
		assert.deepEqual(await loadSession(me(B)), bobSession);
		const bobMock = await db
			.select({ id: finAccounts.id })
			.from(finAccounts)
			.where(and(eq(finAccounts.owner, B), eq(finAccounts.provider, "mock")));
		assert.ok(bobMock.length > 0, "bob is still on the demo");
		const bobLines = await db
			.select({ id: finTransactions.id })
			.from(finTransactions)
			.where(
				and(eq(finTransactions.owner, B), eq(finTransactions.id, "eb-tx-0")),
			);
		assert.equal(bobLines.length, 0, "alice's real lines never land on bob");
	});

	test("the background pass works for each person on their own data, and sends to that person only", async () => {
		const pass = (notify: Notify, now: Date) =>
			tick({
				engine,
				notify,
				now: () => now,
				owners: () => [A, B],
				as: async (owner) => me(owner),
			});
		const weekly = () =>
			sent.filter((s) => s.kind === "weekly_checkin").map((s) => s.owner);
		// bob has no device that wants the check-in: alice's never goes there
		sent.length = 0;
		const report = await pass(
			async (owner, kind, p) => (owner === B ? 0 : send(owner, kind, p)),
			SUNDAY_EVENING,
		);
		assert.deepEqual(Object.keys(report).sort(), [A, B]);
		assert.deepEqual(weekly(), [A]);
		assert.ok(sent.every((s) => s.owner === A));

		// ten minutes later there is one: bob's own check-in, and alice is not told twice
		sent.length = 0;
		await pass(send, new Date(SUNDAY_EVENING.getTime() + 10 * 60_000));
		assert.deepEqual(weekly(), [B]);
		// the text came from bob's snapshot: alice's settings are never read for it
		const read = async (owner: string) =>
			(await loadSnapshot(me(owner), { now: SUNDAY_EVENING })).settings;
		assert.equal((await read(A)).bufferCents, 55_555);
		assert.notEqual((await read(B)).bufferCents, 55_555);
	});

	test("the tools read and write the lines of the person whose connection it is", async () => {
		const shared = {
			accountId: "eb_main",
			bookingDate: TODAY,
			valueDate: TODAY,
			amountCents: -1_830,
			currency: "GBP",
			status: "booked" as const,
			internalTransfer: false,
			category: "GROCERIES",
			confidence: 1,
			merchant: "Tea House",
			merchantKey: "tea house",
			counterparty: null,
			id: "both",
		};
		for (const [owner, description] of [
			[A, "CARD TEA HOUSE OF ALICE"],
			[B, "CARD TEA HOUSE OF BOB"],
		] as const)
			await me(owner)
				.db.insert(finTransactions)
				.values({ ...shared, owner, description });
		const alice = await connectTools(server, A);
		const bob = await connectTools(server, B);
		try {
			for (const [assistant, note] of [
				[bob, "bob by voice"],
				[alice, "alice by voice"],
			] as const) {
				const r = await assistant.call("categorize", {
					transaction_id: "both",
					note,
				});
				assert.equal(r.error, false, r.out.join());
			}
			const notes = await me(A)
				.db.select({ owner: finTransactions.owner, note: finTransactions.note })
				.from(finTransactions)
				.where(eq(finTransactions.id, "both"))
				.orderBy(finTransactions.owner);
			assert.deepEqual(notes, [
				{ owner: A, note: "alice by voice" },
				{ owner: B, note: "bob by voice" },
			]);
			const sees = async (assistant: typeof alice) =>
				(
					await assistant.call("search_transactions", { text: "Tea House" })
				).out.join();
			assert.match(await sees(alice), /OF ALICE/);
			assert.doesNotMatch(await sees(alice), /OF BOB|bob by voice/);
			assert.match(await sees(bob), /OF BOB/);
			assert.doesNotMatch(await sees(bob), /OF ALICE|alice by voice/);
		} finally {
			await alice.close();
			await bob.close();
		}
	});
});
