// From the demo to the real bank, on PGlite in memory: the first Enable Banking connection purges the demo's
// rows before a long backfill and keeps what the person wrote, and with BANK_PROVIDER=enablebanking no
// demo row is ever written (first read, scheduled sync without a session, a simulated session left in the
// row).

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { after, describe, test } from "node:test";

import { addDays } from "@lifewright/app/dates";
import { backup } from "@lifewright/app/routes";
import { and, eq } from "drizzle-orm";

import { MOCK_ACCOUNT_IDS } from "#/bank/mock";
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
import { type Settings, shownFor } from "#/finance/contract";
import { engine as real } from "#/finance/engine";
import { server } from "#/server/app.server";

import { searchTransactions } from "../mcp/tools/month";
import { getOverview } from "../mcp/tools/overview";
import { getPlanAndRules } from "../mcp/tools/plan";
import { kitOf } from "../mcp/tools/present";
import { consentFor, simulateMockConsent } from "./bank.server";
import { createFinanceService } from "./core.server";
import { purgeDemoData } from "./demo.server";
import { completeBankConnection } from "./go-live.server";
import type { Me } from "./me";
import { adoptPay } from "./seed.server";
import { runSync } from "./sync.server";
import {
	alexBank,
	count,
	FakeEnableBanking,
	line,
	NO_ANSWERS,
	NOW,
	person,
	stubEngine,
	synced,
	TODAY,
} from "./test-kit";

// the demo is asked for, here as anywhere
process.env.BANK_PROVIDER ??= "mock";

after(server.closeDb);

const deps = { engine: stubEngine(), send: async () => 0 };

/** Months of demo data, and what the person wrote on top. */
async function seedDemo(owner: string): Promise<Me> {
	const me = await synced(owner, NOW, stubEngine());
	const { db } = me;
	await simulateMockConsent(me, NOW);
	const [mockTx] = await db
		.select({ id: finTransactions.id })
		.from(finTransactions)
		.where(
			and(
				eq(finTransactions.owner, owner),
				eq(finTransactions.status, "booked"),
			),
		)
		.limit(1);
	assert.ok(mockTx);
	await db.insert(finExpectedEvents).values({
		owner,
		id: "exp-mine",
		direction: "in",
		day: "2026-12-20",
		amountCents: 33_500,
		label: "Deposit back",
		matchedTxId: mockTx.id,
		setExceptional: true,
	});
	await db.insert(finPlanVersions).values({
		owner,
		id: "plan-mine",
		effectiveMonth: "2026-12",
		lines: [{ envelope: "groceries", amountCents: 24_000 }],
		savingsTargetCents: 30_000,
		debtTargetCents: 20_000,
		expectedNetCents: 215_000,
		reason: "December",
	});
	await db.insert(finManualEntries).values({
		owner,
		id: "man-mine",
		kind: "asset",
		day: "2026-11-01",
		amountCents: 9_000,
		label: "Cash at home",
	});
	await db
		.insert(finMerchantRules)
		.values({ owner, merchantKey: "green grocer", category: "GROCERIES" });
	await db.insert(finReviewAnswers).values({
		owner,
		month: "2026-10",
		envelope: "groceries",
		worthIt: "same",
	});
	await db.insert(finNudgeLog).values({
		owner,
		key: "R3:2026-11:50",
		dismissedAt: new Date(),
	});
	const [settings] = await db
		.select()
		.from(finSettings)
		.where(eq(finSettings.owner, owner));
	await db
		.update(finSettings)
		.set({ value: { ...(settings?.value as Settings), bufferCents: 12_345 } })
		.where(eq(finSettings.owner, owner));
	return me;
}

describe("from the demo to the real bank", () => {
	test("the first real connection purges the demo rows, keeps their input, backfills 730 days", async () => {
		const owner = "alma";
		const me = await seedDemo(owner);
		assert.ok((await count(finTransactions, owner)) > 500);
		assert.ok((await count(finMonthCloses, owner)) >= 12);
		const goalsBefore = await count(finGoals, owner);
		const plansBefore = await count(finPlanVersions, owner);
		const expectedBefore = await count(finExpectedEvents, owner);

		const bank = new FakeEnableBanking(me);
		const r = await completeBankConnection(
			me,
			{ code: "real-code", now: () => NOW, provider: bank },
			deps,
		);
		assert.ok(r.ok, JSON.stringify(r));
		// an empty ledger after the purge: a first run, the long window, strategy longest
		assert.equal(r.firstRun, true);
		assert.equal(r.seeded, false);
		assert.ok(bank.ranges.length >= 2);
		for (const range of bank.ranges) {
			assert.equal(range.from, addDays(TODAY, -730));
			assert.equal(range.to, TODAY);
			assert.equal(range.strategy, "longest");
		}

		const { db } = me;
		// no mock row left
		const accounts = await db
			.select()
			.from(finAccounts)
			.where(eq(finAccounts.owner, owner));
		assert.deepEqual(accounts.map((a) => a.id).sort(), [
			"eb_main",
			"eb_savings",
		]);
		assert.ok(accounts.every((a) => a.provider === "enablebanking"));
		// roles inferred on the real accounts
		const role = Object.fromEntries(accounts.map((a) => [a.id, a.role]));
		assert.deepEqual(role, { eb_main: "main", eb_savings: "emergency" });
		const txs = await db
			.select({ id: finTransactions.id, account: finTransactions.accountId })
			.from(finTransactions)
			.where(eq(finTransactions.owner, owner));
		assert.equal(txs.length, 14);
		assert.ok(txs.every((t) => t.id.startsWith("eb-tx-")));
		const balanceAccounts = await db
			.selectDistinct({ id: finDailyBalances.accountId })
			.from(finDailyBalances)
			.where(eq(finDailyBalances.owner, owner));
		assert.deepEqual(balanceAccounts.map((b) => b.id).sort(), [
			"eb_main",
			"eb_savings",
		]);
		const runs = await db
			.select()
			.from(finSyncRuns)
			.where(eq(finSyncRuns.owner, owner));
		assert.deepEqual(
			runs.map((x) => [x.provider, x.mode, x.ok]),
			[["enablebanking", "backfill", true]],
		);
		// closed again from the real history only (it starts mid August: September and October)
		const closes = await db
			.select({ month: finMonthCloses.month })
			.from(finMonthCloses)
			.where(eq(finMonthCloses.owner, owner))
			.orderBy(finMonthCloses.month);
		assert.deepEqual(
			closes.map((c) => c.month),
			["2026-09", "2026-10"],
		);
		assert.equal(await count(finReviewAnswers, owner), 0);
		assert.equal(await count(finNudgeLog, owner), 0);
		const [session] = await db
			.select()
			.from(finBankSessions)
			.where(eq(finBankSessions.owner, owner));
		assert.equal(session?.provider, "enablebanking");

		// the plan's net worth starts again from what the real accounts hold
		const [start, ...more] = await db
			.select({ cents: finTrajectory.netWorthCents })
			.from(finTrajectory)
			.where(eq(finTrajectory.owner, owner));
		assert.equal(more.length, 0);
		assert.ok(start && start.cents !== -115_000);

		// kept: plan, settings, goals, manual entries, expected events, merchant rules
		assert.equal(await count(finPlanVersions, owner), plansBefore);
		assert.equal(await count(finGoals, owner), goalsBefore);
		assert.equal(await count(finExpectedEvents, owner), expectedBefore);
		assert.equal(await count(finManualEntries, owner), 1);
		assert.equal(await count(finMerchantRules, owner), 1);
		const [settings] = await db
			.select()
			.from(finSettings)
			.where(eq(finSettings.owner, owner));
		assert.ok(settings);
		assert.equal((settings.value as Settings).bufferCents, 12_345);
		const [mine] = await db
			.select()
			.from(finExpectedEvents)
			.where(
				and(
					eq(finExpectedEvents.owner, owner),
					eq(finExpectedEvents.id, "exp-mine"),
				),
			);
		assert.equal(mine?.matchedTxId, null);
		assert.equal(mine?.setExceptional, false);
		// goals: the mock pocket link is gone, the Savings pocket of the real bank funds the first level
		const goals = await db
			.select()
			.from(finGoals)
			.where(eq(finGoals.owner, owner));
		const link = Object.fromEntries(goals.map((g) => [g.id, g.accountId]));
		assert.equal(link["goal-emergency"], "eb_savings");
		assert.equal(link["goal-project"], null);
		assert.ok(
			goals.every(
				(g) =>
					!Object.values(MOCK_ACCOUNT_IDS).includes(
						g.accountId as (typeof MOCK_ACCOUNT_IDS)["main"],
					),
			),
		);

		// a reconnect later (consent renewed): no demo row, nothing purged, the real history stays
		assert.equal(await purgeDemoData(me), null);
		const again = await completeBankConnection(
			me,
			{
				code: "renewed",
				now: () => NOW,
				provider: new FakeEnableBanking(me),
			},
			deps,
		);
		assert.ok(again.ok);
		assert.equal(again.firstRun, false);
		assert.equal(await count(finTransactions, owner), 14);
		assert.equal(await count(finMonthCloses, owner), 2);
	});

	test("a plan made from the demo's pay waits for a pay on the real bank; a plan someone changed stays", async () => {
		const quiet = { ...deps, now: () => NOW };
		const plansOf = async (me: Me) =>
			(
				await me.db
					.select()
					.from(finPlanVersions)
					.where(eq(finPlanVersions.owner, me.owner))
					.orderBy(finPlanVersions.createdAt)
			).map((p) => [p.expectedNetCents, p.savingsTargetCents]);
		const connect = (me: Me) =>
			completeBankConnection(
				me,
				{ code: "c", now: () => NOW, provider: new FakeEnableBanking(me) },
				deps,
			);
		const untouched = await person("una", NO_ANSWERS);
		await createFinanceService(untouched, quiet)
			.today()
			.catch(() => {});
		const [demo] = await plansOf(untouched);
		assert.ok(demo?.[0], "the demo runs on a pay");
		assert.ok((await connect(untouched)).ok);
		assert.deepEqual(await plansOf(untouched), [[0, 0]]);

		const changed = await person("uma", NO_ANSWERS);
		const svc = createFinanceService(changed, quiet);
		await svc.updatePlan({
			fromMonth: "2026-11",
			savingsTargetCents: 11_100,
			reason: "Mine",
		});
		const before = await plansOf(changed);
		assert.ok((await connect(changed)).ok);
		assert.deepEqual((await plansOf(changed)).at(-1), before.at(-1));
	});

	test("a goal someone edited survives the first connection, one nobody touched starts again", async () => {
		const quiet = { ...deps, now: () => NOW };
		const start = async (owner: string) => {
			const me = await person(owner, NO_ANSWERS);
			const svc = createFinanceService(me, quiet);
			await svc.settings();
			const ids = (await svc.snapshot()).goals.map((g) => g.id);
			return { me, svc, ids };
		};
		const goalsAfter = async (me: Me) => {
			const provider = new FakeEnableBanking(me);
			const o = { code: "c", now: () => NOW, provider };
			assert.ok((await completeBankConnection(me, o, deps)).ok);
			return me.db.select().from(finGoals).where(eq(finGoals.owner, me.owner));
		};
		const plain = await start("ines");
		assert.ok(plain.ids.length > 0, "the demo starts with goals");
		const left = await goalsAfter(plain.me);
		const gone = plain.ids.filter((id) => !left.some((g) => g.id === id));
		assert.ok(gone.length > 0, "a goal made from the demo's pay goes");

		const { me, svc } = await start("iris");
		const id = gone[0] as string;
		const goal = (await svc.snapshot()).goals.find((g) => g.id === id);
		assert.ok(goal);
		// the same amount: only what it is called, and why
		await svc.setGoal({ ...goal, name: "Rainy days", note: "For the roof" });
		const kept = (await goalsAfter(me)).find((g) => g.id === id);
		assert.equal(kept?.name, "Rainy days");
		assert.equal(kept?.note, "For the roof");
		assert.equal(kept?.targetCents, goal.targetCents);
	});

	test("real lines without the keys of the bank (another computer): never the demo, the app says what is missing", async () => {
		const me = await person("moved");
		const provider = new FakeEnableBanking(me);
		const o = { code: "c", now: () => NOW, provider };
		assert.ok((await completeBankConnection(me, o, deps)).ok);
		// no BANK_PROVIDER nor key in this environment, as on a computer that only has the backup
		const later = new Date(NOW.getTime() + 3_600_000);
		const r = await runSync(me, { mode: "attended", now: later });
		assert.equal(!r.ok && r.code, "config");
		assert.match((!r.ok && r.message) || "", /keys of your bank link/);
		const accounts = await me.db
			.select({ provider: finAccounts.provider })
			.from(finAccounts)
			.where(eq(finAccounts.owner, me.owner));
		assert.deepEqual(
			accounts.map((a) => a.provider),
			["enablebanking", "enablebanking"],
		);
		assert.equal(await count(finTransactions, me.owner), 14);
		const svc = createFinanceService(me, { ...deps, now: () => later });
		assert.equal((await svc.snapshot()).provider, "enablebanking");
		assert.equal(await count(finTransactions, me.owner), 14);
	});

	test("connecting again removes what the demo made, and keeps what they wrote about their own months", async () => {
		const me = await person("mixed");
		const connect = () =>
			completeBankConnection(
				me,
				{ code: "c", now: () => NOW, provider: new FakeEnableBanking(me) },
				deps,
			);
		assert.ok((await connect()).ok);
		const { db, owner } = me;
		const closes = await count(finMonthCloses, owner);
		assert.ok(closes > 0);
		// demo lines beside the real ones, as an older version of the app could leave
		assert.ok(
			(
				await runSync(me, {
					mode: "attended",
					now: NOW,
					provider: alexBank(NOW),
				})
			).ok,
		);
		const after = new Date(NOW.getTime() + 86_400_000);
		const before = new Date(NOW.getTime() - 86_400_000);
		await db.insert(finReviewAnswers).values([
			{
				owner,
				month: "2026-10",
				envelope: "groceries",
				worthIt: "more",
				answeredAt: after,
			},
			{
				owner,
				month: "2026-08",
				envelope: "groceries",
				worthIt: "less",
				answeredAt: before,
			},
		]);
		await db.insert(finNudgeLog).values([
			{ owner, key: "mine", firstSeenAt: after, dismissedAt: after },
			{ owner, key: "demo", firstSeenAt: before },
		]);
		const start = await db
			.select()
			.from(finTrajectory)
			.where(eq(finTrajectory.owner, owner));

		assert.ok((await connect()).ok);
		assert.equal(await count(finTransactions, owner), 14);
		assert.equal(await count(finAccounts, owner), 2);
		assert.equal(await count(finMonthCloses, owner), closes);
		const answers = await db
			.select({ month: finReviewAnswers.month })
			.from(finReviewAnswers)
			.where(eq(finReviewAnswers.owner, owner));
		assert.deepEqual(answers, [{ month: "2026-10" }]);
		const nudges = await db
			.select({ key: finNudgeLog.key })
			.from(finNudgeLog)
			.where(eq(finNudgeLog.owner, owner));
		assert.deepEqual(nudges, [{ key: "mine" }]);
		assert.deepEqual(
			await db
				.select()
				.from(finTrajectory)
				.where(eq(finTrajectory.owner, owner)),
			start,
		);
	});

	test("a backup holds the lines, and nothing that opens the bank", async () => {
		const me = await person("saver");
		const provider = new FakeEnableBanking(me);
		const o = { code: "c", now: () => NOW, provider };
		assert.ok((await completeBankConnection(me, o, deps)).ok);
		process.env.BACKUP_TOKEN = "t".repeat(40);
		try {
			const res = await backup.GET({
				request: new Request("http://localhost/api/backup", {
					headers: { authorization: `Bearer ${process.env.BACKUP_TOKEN}` },
				}),
			});
			assert.equal(res.status, 200);
			const said = await res.text();
			assert.ok(said.includes("GREEN GROCER"));
			assert.ok(!said.includes("eb-saver"), "the id of the session");
			assert.ok(!said.includes("fin_bank_sessions"));
		} finally {
			delete process.env.BACKUP_TOKEN;
		}
	});

	test("a refused authorisation purges nothing", async () => {
		const owner = "refused";
		const me = await seedDemo(owner);
		const before = await count(finTransactions, owner);
		await assert.rejects(
			completeBankConnection(
				me,
				{
					code: "x",
					now: () => NOW,
					provider: new FakeEnableBanking(me, { failAuth: true }),
				},
				deps,
			),
			/bad code/,
		);
		assert.equal(await count(finTransactions, owner), before);
		assert.ok((await count(finMonthCloses, owner)) >= 12);
	});
});

describe("money in other currencies", () => {
	/** A second current account, in dollars, listed first and with a line of its own. */
	class WithDollars extends FakeEnableBanking {
		override async listAccounts() {
			const own = await super.listAccounts();
			const [first] = own;
			assert.ok(first);
			return [
				{ ...first, id: "eb_usd", name: "Dollars", currency: "USD" },
				...own,
			];
		}
		override async getBalances(id: string) {
			const balances = await super.getBalances(id);
			return id === "eb_usd"
				? balances.map((b) => ({ ...b, amountCents: 40_000, currency: "USD" }))
				: balances;
		}
		override async getTransactions(
			id: string,
			range: Parameters<FakeEnableBanking["getTransactions"]>[1],
		) {
			if (id !== "eb_usd") return super.getTransactions(id, range);
			return [
				line({
					id: "usd-in",
					accountId: "eb_usd",
					bookingDate: "2026-11-12",
					amountCents: 7_000,
					currency: "USD",
					merchant: "Refund Desk",
				}),
			];
		}
	}
	const lines = [
		line({
			id: "gbp",
			bookingDate: "2026-11-10",
			amountCents: -1_500,
			merchant: "Green Grocer",
			mcc: "5411",
		}),
		line({
			id: "yen",
			bookingDate: "2026-11-11",
			amountCents: -3_000,
			currency: "JPY",
			merchant: "Green Grocer",
			mcc: "5411",
		}),
	];

	test("are in no figure, and said wherever one is shown", async () => {
		const me = await person("tess", NO_ANSWERS);
		const provider = new WithDollars(me, { lines });
		const o = { code: "c", now: () => NOW, provider };
		assert.ok((await completeBankConnection(me, o, deps)).ok);
		const svc = createFinanceService(me, {
			...deps,
			engine: real,
			now: () => NOW,
		});

		const s = await svc.snapshot();
		assert.deepEqual(
			Object.fromEntries(s.accounts.map((a) => [a.id, a.role])),
			{ eb_main: "main", eb_savings: "emergency" },
			"the main account is one in their own currency",
		);
		assert.deepEqual(
			s.transactions.map((t) => t.id),
			["gbp"],
		);
		assert.ok(s.dailyBalances.every((b) => b.accountId !== "eb_usd"));

		const month = await svc.month();
		assert.equal(month.flow.outCents, 1_500);
		assert.equal(month.flow.inCents, 0);
		const said =
			"In other currencies, not counted here: JP¥3,000 out, US$70.00 in and US$400.00 on an account.";
		assert.equal(month.leftOut, said);
		assert.equal((await svc.today()).leftOut, said);
		assert.equal((await svc.month("2026-10")).leftOut, null);

		const all = await svc.transactions({ q: "green" });
		assert.equal(all.totalCount, 2);
		assert.equal(all.sumCents, -1_500);
		assert.deepEqual(all.otherSums, [{ currency: "JPY", cents: -3_000 }]);
		// ¥3,000 is no £30
		const thirty = await svc.transactions({ minCents: 3_000, maxCents: 3_000 });
		assert.equal(thirty.totalCount, 0);

		await assert.rejects(
			svc.setAccountRole({ accountId: "eb_usd", role: "main" }),
			/in your own currency/,
		);

		const kit = kitOf({
			svc,
			shown: shownFor(s.settings),
			app: "Money",
			today: TODAY,
			style: s.style,
		});
		type Answer = { content: { text: string }[] };
		const ask = async (tool: unknown, args: object) =>
			(
				(await (tool as { run: (a: object) => Promise<Answer> }).run(
					args,
				)) as Answer
			).content.map((x) => x.text);
		const [overview] = await ask(getOverview(kit), {});
		assert.ok(overview?.includes(said), overview);
		const [found, json] = await ask(searchTransactions(kit), { text: "green" });
		assert.match(found ?? "", /net total \u2212£15 \(money out\)/);
		assert.match(found ?? "", /not in that total: \u2212JP¥3,000\./);
		assert.match(json ?? "", /"amount": ?-3000,\s*"currency": ?"JPY"/);
		const [, rules] = await ask(getPlanAndRules(kit), {});
		assert.match(rules ?? "", /"balance": ?400,\s*"currency": ?"USD"/);
	});
});

describe("BANK_PROVIDER=enablebanking never writes mock data", () => {
	const saved = { ...process.env };
	const env = (vars: Record<string, string>) =>
		Object.assign(process.env, vars);
	after(() => {
		for (const k of Object.keys(process.env))
			if (!(k in saved)) delete process.env[k];
		Object.assign(process.env, saved);
	});

	test("first read, scheduled sync without a session, a demo session left in the row", async () => {
		env({
			BANK_PROVIDER: "enablebanking",
			ENABLE_BANKING_APP_ID: "test-app",
			// never used to call the bank: every sync here stops on the missing session first
			ENABLE_BANKING_PRIVATE_KEY: generateKeyPairSync("rsa", {
				modulusLength: 2048,
				privateKeyEncoding: { type: "pkcs8", format: "pem" },
				publicKeyEncoding: { type: "spki", format: "pem" },
			}).privateKey,
		});
		// the first read of a brand new owner syncs nothing (the demo would sync the mock here)
		const newcomer = await person("newcomer");
		const svc = createFinanceService(newcomer, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		const s = await svc.snapshot();
		assert.equal(s.accounts.length, 0);
		assert.equal(s.transactions.length, 0);
		assert.equal(await count(finSyncRuns, "newcomer"), 0);

		// a scheduled sync with no bank session: refused, nothing written
		const r = await runSync(newcomer, { mode: "unattended", now: NOW });
		assert.equal(r.ok, false);
		assert.equal(!r.ok && r.code, "consent_expired");
		assert.equal(await count(finAccounts, "newcomer"), 0);
		assert.equal(await count(finTransactions, "newcomer"), 0);

		// the demo's simulated consent is no real consent: not "connected", no empty successful sync
		await simulateMockConsent(newcomer, NOW);
		assert.equal(
			(await consentFor(newcomer, { now: () => NOW })).status,
			"none",
		);
		const again = await runSync(newcomer, {
			mode: "attended",
			now: new Date(NOW.getTime() + 60_000),
		});
		assert.equal(again.ok, false);
		assert.equal(!again.ok && again.code, "consent_expired");
		assert.equal(await count(finAccounts, "newcomer"), 0);
		assert.equal(await count(finTransactions, "newcomer"), 0);
	});

	test("a pay nobody gave is read from the bank: the plan starts from it, once, and an answer wins", async () => {
		const salary = (cents: number) =>
			["2026-09-15", "2026-10-15", "2026-11-13"].map((day) =>
				line({
					id: `pay-${day}`,
					bookingDate: day,
					amountCents: cents,
					description: "SALARY LANTERN BOOKS LTD",
					counterparty: "Lantern Books Ltd",
				}),
			);
		const connect = async (me: Me, cents: number) => {
			const provider = new FakeEnableBanking(me, { lines: salary(cents) });
			const quiet = { ...deps, now: () => NOW, cacheMs: 0 };
			// they opened the app before they connected their bank
			await createFinanceService(me, quiet).snapshot();
			const o = { code: "c", now: () => NOW, provider };
			assert.ok((await completeBankConnection(me, o, deps)).ok);
			const s = await createFinanceService(me, quiet).snapshot();
			return { s, plan: s.plans[0] };
		};

		const silent = await person("silent", NO_ANSWERS);
		const { s, plan } = await connect(silent, 180_000);
		assert.equal(plan?.expectedNetCents, 180_000);
		const lines = (plan?.lines ?? []).reduce((t, l) => t + l.amountCents, 0);
		assert.equal(lines + (plan?.savingsTargetCents ?? 0), 180_000);
		assert.equal(s.settings.payday.rule, 15);
		assert.equal(s.goals.length, 2);
		assert.ok(s.settings.emergencyLevels.length > 0);
		assert.equal(
			await adoptPay(silent, TODAY),
			false,
			"a plan that has a pay is never started again",
		);

		const told = await person("told", { ...NO_ANSWERS, monthlyPay: 2_500 });
		assert.equal(
			(await connect(told, 180_000)).plan?.expectedNetCents,
			250_000,
		);
	});
});
