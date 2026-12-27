// The data layer on PGlite in memory, with the demo bank at a fixed date and a stub engine (the real one is
// tested on its own): sync, seeding, isolation, writes, pagination, notifications.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { addDays } from "@lifewright/app/dates";
import type { Notify } from "@lifewright/app/server";
import { and, eq } from "drizzle-orm";

import { alexLife, generateMockData, MOCK_ACCOUNT_IDS } from "#/bank/mock";
import type { BankProvider } from "#/bank/provider";
import {
	finAccounts,
	finDailyBalances,
	finExpectedEvents,
	finGoals,
	finMerchantRules,
	finNudgeLog,
	finPlanVersions,
	finSettings,
	finTransactions,
} from "#/db/schema";
import type { Nudge } from "#/finance/contract";
import { engine as real } from "#/finance/engine";
import { server } from "#/server/app.server";

import { signState, verifyState } from "./bank-state.server";
import { bankStatus } from "./bank.server";
import { afterSync, createFinanceService, FinanceError } from "./core.server";
import type { Me } from "./me";
import {
	closeMonths,
	maybeMonthlyReview,
	maybeWeeklyCheckin,
	pushNudges,
} from "./notify.server";
import { loadSnapshot } from "./snapshot.server";
import { classify, runSync } from "./sync.server";
import {
	alex,
	alexBank,
	count,
	NOW,
	person,
	stubEngine,
	synced,
} from "./test-kit";

// the demo is asked for, here as anywhere
process.env.BANK_PROVIDER ??= "mock";

after(server.closeDb);
const getDb = server.getDb;

let alice: Me;
let bob: Me;

describe("finance data layer", () => {
	before(async () => {
		alice = await alex("alice");
		bob = await alex("bob");
	});

	test("the first sync of a person who answered makes their plan and imports the whole demo history", async () => {
		const nina = await person("nina");
		const data = generateMockData("money", NOW, alexLife());
		const r = await runSync(nina, {
			mode: "unattended",
			now: NOW,
			provider: alexBank(NOW),
		});
		assert.ok(r.ok, JSON.stringify(r));
		assert.equal(r.firstRun, true);
		assert.equal(r.seeded, true);
		assert.equal(r.added, data.transactions.length);
		assert.equal(
			await count(finTransactions, "nina"),
			data.transactions.length,
		);

		const { db } = nina;
		const accounts = await db
			.select()
			.from(finAccounts)
			.where(eq(finAccounts.owner, "nina"));
		assert.deepEqual(Object.fromEntries(accounts.map((a) => [a.id, a.role])), {
			[MOCK_ACCOUNT_IDS.main]: "main",
			[MOCK_ACCOUNT_IDS.savings]: "emergency",
			[MOCK_ACCOUNT_IDS.project]: "project",
		});
		// balances: today's booked balance, and walking back gives the bank's opening balance
		const main = accounts.find((a) => a.id === MOCK_ACCOUNT_IDS.main);
		const booked = data.balances.find(
			(b) => b.accountId === MOCK_ACCOUNT_IDS.main && b.kind === "booked",
		);
		assert.equal(main?.balanceCents, booked?.amountCents);
		const balances = await db
			.select()
			.from(finDailyBalances)
			.where(
				and(
					eq(finDailyBalances.owner, "nina"),
					eq(finDailyBalances.accountId, MOCK_ACCOUNT_IDS.main),
				),
			)
			.orderBy(finDailyBalances.day);
		assert.equal(balances.at(-1)?.day, "2026-11-17");
		assert.equal(balances.at(-1)?.amountCents, booked?.amountCents);
		assert.equal(balances[0]?.amountCents, data.opening[MOCK_ACCOUNT_IDS.main]);

		// what their answers make (src/finance/defaults.ts), the goals linked to the pocket that funds them
		assert.equal(await count(finSettings, "nina"), 1);
		assert.equal(await count(finPlanVersions, "nina"), 2);
		const goals = await db
			.select()
			.from(finGoals)
			.where(eq(finGoals.owner, "nina"))
			.orderBy(finGoals.priority);
		assert.deepEqual(
			goals.map((g) => [g.id, g.accountId]),
			[
				["goal-emergency", MOCK_ACCOUNT_IDS.savings],
				["goal-loan", null],
				["goal-safety-fund", MOCK_ACCOUNT_IDS.savings],
			],
		);
	});

	test("the pays are flagged on the first sync, and the goals someone made find their pockets", async () => {
		const r = await runSync(alice, {
			mode: "unattended",
			now: NOW,
			provider: alexBank(NOW),
		});
		assert.ok(r.ok, JSON.stringify(r));
		assert.equal(r.seeded, false, "Alex's plan was there already");
		const goals = await alice.db
			.select()
			.from(finGoals)
			.where(eq(finGoals.owner, "alice"));
		const pocketOf = Object.fromEntries(goals.map((g) => [g.id, g.accountId]));
		assert.equal(pocketOf["goal-emergency"], MOCK_ACCOUNT_IDS.savings);
		assert.equal(pocketOf["goal-project"], MOCK_ACCOUNT_IDS.project);
		const pays = await alice.db
			.select()
			.from(finTransactions)
			.where(
				and(
					eq(finTransactions.owner, "alice"),
					eq(finTransactions.isSalary, true),
				),
			);
		assert.ok(pays.length >= 10, `pays: ${pays.length}`);
		assert.ok(
			pays.every(
				(s) => s.amountCents >= 90_000 && !/loan|refund/i.test(s.description),
			),
		);
	});

	test("a second sync the same day changes nothing", async () => {
		const before = await count(finTransactions, "alice");
		const r = await runSync(alice, {
			mode: "unattended",
			now: NOW,
			provider: alexBank(NOW),
		});
		assert.ok(r.ok);
		assert.equal(r.added, 0);
		assert.equal(r.updated, 0);
		assert.equal(r.firstRun, false);
		assert.equal(await count(finTransactions, "alice"), before);
	});

	test("pending lines of the window are replaced", async () => {
		const db = await getDb();
		const next = new Date(NOW.getTime() + 86_400_000);
		const data = generateMockData("money", next, alexLife());
		const r = await runSync(alice, {
			mode: "unattended",
			now: next,
			provider: alexBank(next),
		});
		assert.ok(r.ok);
		assert.equal(
			await count(finTransactions, "alice"),
			data.transactions.length,
		);
		const pending = await db
			.select({ id: finTransactions.id })
			.from(finTransactions)
			.where(
				and(
					eq(finTransactions.owner, "alice"),
					eq(finTransactions.status, "pending"),
				),
			);
		assert.deepEqual(
			pending.map((p) => p.id).sort(),
			data.transactions
				.filter((t) => t.status === "pending")
				.map((t) => t.id)
				.sort(),
		);
		// a pending line the bank drops is deleted
		const gone = pending[0]?.id;
		assert.ok(gone, "the mock has pending lines");
		const base = alexBank(next);
		const dropping: BankProvider = {
			...Object.fromEntries(
				(
					[
						"listAccounts",
						"getBalances",
						"consent",
						"startAuth",
						"completeAuth",
					] as const
				).map((k) => [k, (base[k] as (...a: unknown[]) => unknown).bind(base)]),
			),
			id: "mock",
			getTransactions: async (id, range) =>
				(await base.getTransactions(id, range)).filter((t) => t.id !== gone),
		} as BankProvider;
		assert.ok(
			(
				await runSync(alice, {
					mode: "unattended",
					now: next,
					provider: dropping,
				})
			).ok,
		);
		const [still] = await db
			.select()
			.from(finTransactions)
			.where(
				and(eq(finTransactions.owner, "alice"), eq(finTransactions.id, gone)),
			);
		assert.equal(still, undefined);
	});

	test("owners never see each other's rows", async () => {
		assert.ok(
			(
				await runSync(bob, {
					mode: "unattended",
					now: NOW,
					provider: alexBank(NOW),
				})
			).ok,
		);
		const mine = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		const theirs = createFinanceService(bob, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		const carol = createFinanceService(await person("carol"), {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
			autoSync: false,
		});
		const page = await theirs.transactions({ limit: 50 });
		const id = page.items.find((t) => t.status === "booked")?.id as string;
		// the demo gives everyone the same ids: alice's note stays alice's
		await mine.setNote({ txId: id, note: "mine" });
		const bobRow = (await theirs.snapshot()).transactions.find(
			(t) => t.id === id,
		);
		assert.equal(bobRow?.note, null);
		// carol has nothing: no rows, and alice's ids are not found for her
		assert.equal((await carol.transactions({})).totalCount, 0);
		await assert.rejects(carol.setNote({ txId: id, note: "x" }), FinanceError);
		const s = await carol.snapshot();
		assert.equal(s.transactions.length, 0);
		assert.equal(s.accounts.length, 0);
		assert.ok(
			s.plans.length > 0,
			"a screen opened before any sync still gets the defaults",
		);
	});

	test("categorize always: a rule, the merchant's history follows, their own choices stay", async () => {
		const svc = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		const db = await getDb();
		const uber = await svc.transactions({ q: "uber eats", limit: 200 });
		assert.ok(uber.totalCount >= 3, `uber eats lines: ${uber.totalCount}`);
		const [first, second] = uber.items as [
			(typeof uber.items)[0],
			(typeof uber.items)[0],
		];
		await svc.categorize({ txId: second.id, category: "GIFTS", always: false });
		const row = await svc.categorize({
			txId: first.id,
			category: "LEISURE",
			always: true,
		});
		assert.equal(row.category, "LEISURE");
		assert.equal(row.userCategorized, true);
		assert.equal(row.envelope, "going_out");
		const [rule] = await db
			.select()
			.from(finMerchantRules)
			.where(
				and(
					eq(finMerchantRules.owner, "alice"),
					eq(finMerchantRules.merchantKey, "uber eats"),
				),
			);
		assert.equal(rule?.category, "LEISURE");
		const after = await svc.transactions({ q: "uber eats", limit: 200 });
		for (const t of after.items)
			assert.equal(t.category, t.id === second.id ? "GIFTS" : "LEISURE", t.id);
		// a new sync keeps the rule
		assert.ok(
			(
				await runSync(alice, {
					mode: "unattended",
					now: NOW,
					provider: alexBank(NOW),
				})
			).ok,
		);
		const again = await svc.transactions({
			q: "uber eats",
			category: "EATING_OUT",
		});
		assert.equal(again.totalCount, 0);
		// bob is untouched
		const theirs = createFinanceService(bob, {
			engine: stubEngine(),
			cacheMs: 0,
		});
		assert.ok(
			(await theirs.transactions({ q: "uber eats", category: "EATING_OUT" }))
				.totalCount >= 3,
		);
	});

	test("updatePlan adds a version, moveBudget a one-off version and the way back", async () => {
		const svc = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		const before = await svc.plans();
		const v = await svc.updatePlan({
			fromMonth: "2027-02",
			lines: [{ envelope: "going_out", amountCents: 23_000 }],
			reason: "Eating out at 230",
		});
		const after = await svc.plans();
		assert.equal(after.length, before.length + 1);
		assert.equal(v.effectiveMonth, "2027-02");
		assert.equal(v.reason, "Eating out at 230");
		assert.equal(
			v.lines.find((l) => l.envelope === "going_out")?.amountCents,
			23_000,
		);
		const prev = before.filter((p) => p.effectiveMonth <= "2027-02").at(-1);
		assert.equal(
			v.lines.find((l) => l.envelope === "groceries")?.amountCents,
			prev?.lines.find((l) => l.envelope === "groceries")?.amountCents,
		);
		assert.equal(
			after.filter((p) => p.effectiveMonth === "2027-02").at(-1)?.id,
			v.id,
		);

		// a move is for the current budget month only (November here): a later month is refused
		const versions = (await svc.plans()).length;
		await assert.rejects(
			svc.moveBudget({
				month: "2027-03",
				from: "personal",
				to: "going_out",
				amountCents: 3_000,
			}),
			(e: unknown) =>
				e instanceof FinanceError &&
				/current budget month only \(November 2026\)/.test(e.message),
		);
		assert.equal((await svc.plans()).length, versions, "nothing written");

		// in March 2027 (its current month), the cap is what Personal has left
		const march = createFinanceService(alice, {
			engine: stubEngine({
				month: () =>
					({
						envelopes: [
							{
								envelope: "personal",
								availableCents: 8_000,
								spentCents: 0,
								leftCents: 8_000,
							},
						],
					}) as never,
			}),
			cacheMs: 0,
			now: () => new Date("2027-03-10T10:00:00Z"),
		});
		await assert.rejects(
			march.moveBudget({
				month: "2027-03",
				from: "personal",
				to: "going_out",
				amountCents: 99_999_999,
			}),
			FinanceError,
		);
		const moved = await march.moveBudget({
			month: "2027-03",
			from: "personal",
			to: "going_out",
			amountCents: 3_000,
		});
		assert.equal(moved.effectiveMonth, "2027-03");
		assert.equal(
			moved.lines.find((l) => l.envelope === "going_out")?.amountCents,
			26_000,
		);
		// the next version (the plan after the loan, 2027-10) starts months later: April goes back to the plan anyway
		const plans = await march.plans();
		const back = plans.find((p) => p.effectiveMonth === "2027-04");
		assert.ok(back?.reason.startsWith("Back to the plan"));
		assert.equal(
			back?.lines.find((l) => l.envelope === "going_out")?.amountCents,
			23_000,
		);
		// a second move the same month: April's way back exists already, nothing more
		await march.moveBudget({
			month: "2027-03",
			from: "personal",
			to: "going_out",
			amountCents: 500,
		});
		assert.equal(
			(await march.plans()).filter((p) => p.effectiveMonth === "2027-04")
				.length,
			1,
		);
	});

	test("a move writes kind move and move_revert; a change from that month carries into the way back", async () => {
		// 10 Mar 2027: no version starts in April, so the move writes the way back
		const MAR = new Date("2027-03-10T10:00:00Z");
		const envelopes = [
			{
				envelope: "personal",
				label: "Personal & shopping",
				availableCents: 8_000,
				spentCents: 0,
				leftCents: 8_000,
			},
		];
		const svc = createFinanceService(await alex("ivan"), {
			engine: stubEngine({ month: () => ({ envelopes }) as never }),
			cacheMs: 0,
			now: () => MAR,
		});
		const amount = (
			p: { lines: { envelope: string; amountCents: number }[] } | undefined,
			env: string,
		) => p?.lines.find((l) => l.envelope === env)?.amountCents;
		const inForce = async (month: string) =>
			(await svc.plans())
				.filter((p) => p.effectiveMonth <= month)
				.sort(
					(a, b) =>
						a.effectiveMonth.localeCompare(b.effectiveMonth) ||
						a.createdAt.localeCompare(b.createdAt),
				)
				.at(-1);
		const plan = await inForce("2027-03");
		const goingOut = amount(plan, "going_out") ?? 0;
		const personal = amount(plan, "personal") ?? 0;
		// £50 from Personal to Eating out this month, then Eating out changed "from this month"
		const moved = await svc.moveBudget({
			month: "2027-03",
			from: "personal",
			to: "going_out",
			amountCents: 5_000,
		});
		assert.equal(moved.kind, "move");
		const back = (await svc.plans()).find(
			(p) => p.effectiveMonth === "2027-04",
		);
		assert.equal(back?.kind, "move_revert");
		assert.equal(amount(back, "going_out"), goingOut);
		const changed = await svc.updatePlan({
			fromMonth: "2027-03",
			lines: [{ envelope: "going_out", amountCents: goingOut + 6_000 }],
			reason: "Eating out up from this month",
		});
		assert.equal(changed.kind, "plan");
		// this month: the new value with the £50 moved in on top (a change never cancels the month's move),
		// the move out of Personal kept; next month: the new value, not the old
		assert.equal(
			amount(await inForce("2027-03"), "going_out"),
			goingOut + 6_000 + 5_000,
		);
		assert.equal(
			amount(await inForce("2027-03"), "personal"),
			personal - 5_000,
		);
		assert.equal(
			amount(await inForce("2027-04"), "going_out"),
			goingOut + 6_000,
		);
		assert.equal(amount(await inForce("2027-04"), "personal"), personal);
		// a second change from the same month, on the moved-out envelope: the way back follows it too, and the
		// £50 moved out this month stay moved out: £95 asked, £45 this month, £95 in April
		await svc.updatePlan({
			fromMonth: "2027-03",
			lines: [{ envelope: "personal", amountCents: 9_500 }],
			reason: "More for shopping",
		});
		assert.equal(amount(await inForce("2027-03"), "personal"), 4_500);
		assert.equal(amount(await inForce("2027-04"), "personal"), 9_500);
		assert.equal(
			amount(await inForce("2027-04"), "going_out"),
			goingOut + 6_000,
		);
		// a plan change whose reason starts with "Moved " stays a plan change
		const flat = await svc.updatePlan({
			fromMonth: "2027-05",
			lines: [{ envelope: "housing", amountCents: 90_000 }],
			reason: "Moved to a new flat, rent is higher",
		});
		assert.equal(flat.kind, "plan");
		assert.equal(
			(await svc.plans()).find((p) => p.id === flat.id)?.kind,
			"plan",
		);
	});

	test("moveBudget this month refuses more than the donor has left", async () => {
		const envelopes = [
			{
				envelope: "unexpected",
				label: "Unexpected & health",
				availableCents: 6_000,
				spentCents: 1_369,
				leftCents: 4_631,
			},
		];
		// safe to spend above zero: Unexpected may pay for another envelope
		const svc = createFinanceService(alice, {
			engine: stubEngine({
				month: () => ({ envelopes }) as never,
				today: () => ({ safeToSpend: { periodCents: 1_000 } }) as never,
			}),
			cacheMs: 0,
			now: () => NOW,
		});
		const month = NOW.toISOString().slice(0, 7);
		await assert.rejects(
			svc.moveBudget({
				month,
				from: "unexpected",
				to: "going_out",
				amountCents: 6_000,
			}),
			(e: unknown) =>
				e instanceof FinanceError &&
				/^Unexpected & health has £46\.31 left this month: move £46\.31 at most\.$/.test(
					e.message,
				),
		);
		const ok = await svc.moveBudget({
			month,
			from: "unexpected",
			to: "going_out",
			amountCents: 4_631,
		});
		assert.equal(ok.effectiveMonth, month);
	});

	test("moveBudget from a provision goes down to its pot, not its plan line", async () => {
		// 17 Nov: Family, travel & gifts plans £110 but its pot holds £304.10 with what was left before
		const envelopes = [
			{
				envelope: "family_travel",
				label: "Family, travel & gifts",
				availableCents: 36_200,
				spentCents: 5_790,
				leftCents: 30_410,
			},
		];
		const svc = createFinanceService(alice, {
			engine: stubEngine({
				month: () => ({ envelopes }) as never,
				today: () => ({ safeToSpend: { periodCents: 1_000 } }) as never,
			}),
			cacheMs: 0,
			now: () => NOW,
		});
		const month = NOW.toISOString().slice(0, 7);
		const plan = (await svc.plans())
			.filter((p) => p.effectiveMonth <= month)
			.at(-1);
		const line = (id: string, p = plan) =>
			p?.lines.find((l) => l.envelope === id)?.amountCents ?? 0;
		assert.ok(line("family_travel") < 15_000, String(line("family_travel")));
		// (the family pot never pays for an everyday envelope: Unexpected here)
		const moved = await svc.moveBudget({
			month,
			from: "family_travel",
			to: "unexpected",
			amountCents: 15_000,
		});
		assert.equal(line("family_travel", moved), line("family_travel") - 15_000);
		assert.equal(line("unexpected", moved), line("unexpected") + 15_000);
		await assert.rejects(
			svc.moveBudget({
				month,
				from: "family_travel",
				to: "unexpected",
				amountCents: 30_411,
			}),
			(e: unknown) =>
				e instanceof FinanceError &&
				/^Family, travel & gifts has £304 left this month/.test(e.message) &&
				!/family_travel/.test(e.message),
		);
		// a later month takes no move: said, never capped by its plan line
		await assert.rejects(
			svc.moveBudget({
				month: "2027-05",
				from: "giving",
				to: "personal",
				amountCents: 99_999,
			}),
			(e: unknown) =>
				e instanceof FinanceError &&
				/^A move applies to the current budget month only \(November 2026\): for May 2027, change the plan instead\.$/.test(
					e.message,
				),
		);
	});

	test("updatePlan from a month reaches the later versions that had the old value", async () => {
		const svc = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		const amount = (
			p: { lines: { envelope: string; amountCents: number }[] } | undefined,
			env: string,
		) => p?.lines.find((l) => l.envelope === env)?.amountCents;
		const before = await svc.plans();
		const at = (plans: typeof before, id: string) =>
			plans.find((p) => p.id === id);
		const feb = before.filter((p) => p.effectiveMonth === "2027-02").at(-1);
		assert.equal(amount(feb, "going_out"), 23_000, "February set its own");
		await svc.updatePlan({
			fromMonth: "2026-12",
			lines: [
				{ envelope: "going_out", amountCents: 21_000 },
				{ envelope: "personal", amountCents: 6_000 },
			],
			savingsTargetCents: 25_000,
			reason: "Less shopping from December",
		});
		const after = await svc.plans();
		const raise = at(after, "plan-raise");
		const after10 = at(after, "plan-after-loan");
		// the raise and the end of the loan still had December's amounts: they follow
		assert.equal(amount(raise, "going_out"), 21_000);
		assert.equal(amount(raise, "personal"), 6_000);
		assert.equal(amount(after10, "personal"), 6_000);
		// what a later version changed on purpose stays: February's £230, the raise's own savings target
		assert.equal(amount(at(after, feb?.id ?? ""), "going_out"), 23_000);
		assert.equal(amount(at(after, feb?.id ?? ""), "personal"), 6_000);
		assert.equal(
			raise?.savingsTargetCents,
			at(before, "plan-raise")?.savingsTargetCents,
		);
		// the other envelopes and the past are untouched
		assert.equal(
			amount(raise, "groceries"),
			amount(at(before, "plan-raise"), "groceries"),
		);
		assert.deepEqual(at(after, "plan-books"), at(before, "plan-books"));
	});

	test("an attended sync is refused within 2 minutes of the last one", async () => {
		let t = new Date("2026-11-17T10:00:00Z");
		const svc = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => t,
		});
		const psu = { attended: { ipAddress: "203.0.113.7" } };
		await svc.syncNow(psu);
		t = new Date(t.getTime() + 60_000);
		await assert.rejects(
			svc.syncNow(psu),
			(e: unknown) =>
				e instanceof FinanceError &&
				e.code === "rate_limited" &&
				/Try again in 60 seconds/.test(e.message),
		);
		// unattended runs (the scheduler) are not held back by it
		await svc.syncNow();
		t = new Date(t.getTime() + 61_000);
		await svc.syncNow(psu);
	});

	test("transactions: cursor pagination, total count and signed sum", async () => {
		const svc = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
		});
		const all = await svc.transactions({ limit: 200 });
		const total = all.totalCount;
		assert.equal(total, await count(finTransactions, "alice"));
		const seen = new Set<string>();
		let sum = 0;
		let cursor: string | undefined;
		let prevKey = "9999";
		for (let i = 0; i < 100; i++) {
			const page = await svc.transactions({ limit: 50, cursor });
			assert.equal(page.totalCount, total);
			assert.equal(page.sumCents, all.sumCents);
			for (const t of page.items) {
				assert.ok(!seen.has(t.id));
				seen.add(t.id);
				sum += t.amountCents;
				const key = `${t.bookingDate}|${t.id}`;
				assert.ok(key < prevKey, "newest first");
				prevKey = key;
			}
			if (!page.nextCursor) break;
			cursor = page.nextCursor;
		}
		assert.equal(seen.size, total);
		assert.equal(sum, all.sumCents);
		assert.equal(
			(await svc
				.transactions({ limit: 500 } as never)
				.catch((e) => e)) instanceof Error,
			true,
		);
		const groceries = await svc.transactions({
			envelope: "groceries",
			from: "2026-01-01",
			to: "2026-06-30",
			limit: 200,
		});
		assert.ok(groceries.totalCount > 0);
		assert.ok(
			groceries.items.every(
				(t) =>
					t.category === "GROCERIES" &&
					t.bookingDate >= "2026-01-01" &&
					t.bookingDate <= "2026-06-30",
			),
		);
		assert.ok(groceries.sumCents < 0);
		const big = await svc.transactions({ minCents: 50_000 });
		assert.ok(big.items.every((t) => Math.abs(t.amountCents) >= 50_000));
	});

	test("loadSnapshot has the contract's shape", async () => {
		const s = await loadSnapshot(alice, { now: NOW });
		assert.equal(s.owner, "alice");
		assert.equal(s.today, "2026-11-17");
		assert.equal(s.provider, "mock");
		assert.equal(s.consent.status, "active");
		assert.ok(s.lastSyncAt);
		assert.equal(s.accounts.length, 3);
		assert.ok(s.transactions.length > 500);
		for (let i = 1; i < s.transactions.length; i++)
			assert.ok(
				(s.transactions[i - 1]?.bookingDate ?? "") >=
					(s.transactions[i]?.bookingDate ?? ""),
			);
		const t = s.transactions[0];
		assert.ok(t && "envelope" in t && "confidence" in t && !("raw" in t));
		assert.ok(s.dailyBalances.length > 400);
		for (let i = 1; i < s.plans.length; i++)
			assert.ok(
				(s.plans[i - 1]?.effectiveMonth ?? "") <=
					(s.plans[i]?.effectiveMonth ?? ""),
			);
		assert.ok(s.settings.payday.employerHints.length > 0);
		assert.ok(s.goals.length > 0);
		assert.ok(s.trajectory.length > 0);
		assert.ok(
			Array.isArray(s.expected) &&
				Array.isArray(s.manual) &&
				Array.isArray(s.closedMonths),
		);
		assert.ok(Array.isArray(s.reviewAnswers) && Array.isArray(s.nudgeLog));
		JSON.stringify(s);
	});

	const nudge = (key: string, push: boolean): Nudge => ({
		key,
		rule: key.split(":")[0] as string,
		status: push ? "alert" : "watch",
		title: key,
		message: "m",
		actions: [{ label: "Open", href: "/month" }],
		push,
		win: false,
	});

	test("the shortfall card is sent once a month, whatever the size of the gap", async () => {
		const sent: string[] = [];
		const send: Notify = async (_o, _kind, p) => {
			sent.push(p.tag);
			return 1;
		};
		const rita = await person("rita");
		const s = await loadSnapshot(rita, { now: NOW });
		const says = (key: string) =>
			pushNudges(rita, s, {
				engine: stubEngine({ nudges: () => [nudge(key, true)] }),
				send,
			});
		assert.deepEqual(await says("R3:2026-11:150"), ["R3:2026-11:150"]);
		// the gap moved to another band: the card comes back on Today, but nothing is sent again this month
		assert.deepEqual(await says("R3:2026-11:200"), []);
		assert.deepEqual(await says("R3:2026-12:100"), ["R3:2026-12:100"]);
		assert.deepEqual(sent, ["R3:2026-11:150", "R3:2026-12:100"]);
	});

	test("an urgent nudge is sent once, as an alert that waits for the phone; the others are only recorded", async () => {
		const sent: unknown[] = [];
		const send: Notify = async (owner, kind, p, opts) => {
			sent.push([owner, kind, p.tag, p.url, opts?.urgent]);
			return 1;
		};
		const s = await loadSnapshot(alice, { now: NOW });
		const engine = stubEngine({
			nudges: () => [
				nudge("R3:2026-11", true),
				nudge("C2:groceries:2026-11", false),
			],
		});
		assert.deepEqual(await pushNudges(alice, s, { engine, send }), [
			"R3:2026-11",
		]);
		assert.deepEqual(await pushNudges(alice, s, { engine, send }), []);
		assert.deepEqual(sent, [["alice", "alerts", "R3:2026-11", "/month", true]]);
		assert.equal(await count(finNudgeLog, "alice"), 2);
		// a dismissed nudge is never sent
		const svc = createFinanceService(alice, { engine, cacheMs: 0 });
		await svc.dismissNudge("E3:2026-11");
		assert.deepEqual(
			await pushNudges(alice, s, {
				engine: stubEngine({ nudges: () => [nudge("E3:2026-11", true)] }),
				send,
			}),
			[],
		);
	});

	test("what reached no device is tried again", async () => {
		const s = await loadSnapshot(alice, { now: NOW });
		const engine = stubEngine({ nudges: () => [nudge("F5:x", true)] });
		const nobody: Notify = async () => 0;
		const phone: Notify = async () => 1;
		assert.deepEqual(await pushNudges(alice, s, { engine, send: nobody }), []);
		assert.deepEqual(await pushNudges(alice, s, { engine, send: phone }), [
			"F5:x",
		]);
		assert.deepEqual(await pushNudges(alice, s, { engine, send: phone }), []);
	});

	test("the check-in on Sunday evening where the person is, the review when a month is over, each once", async () => {
		const sent: string[][] = [];
		let devices = 0;
		const send: Notify = async (owner, kind, p) => {
			sent.push([owner, kind, p.tag, p.body]);
			return devices;
		};
		const deps = { engine: stubEngine(), send };
		// Sunday 22/11/2026, 19:30 in London
		const sunday = new Date("2026-11-22T19:30:00Z");
		const s = await loadSnapshot(alice, { now: sunday });
		assert.equal(await maybeWeeklyCheckin(alice, s, deps, sunday), false);
		devices = 1;
		assert.equal(await maybeWeeklyCheckin(alice, s, deps, sunday), true);
		assert.equal(await maybeWeeklyCheckin(alice, s, deps, sunday), false);
		assert.equal(sent.length, 2, "again after a pass that reached nobody");
		assert.deepEqual(sent.at(-1), [
			"alice",
			"weekly_checkin",
			"weekly:2026-11-22",
			"£26 a day this week · 2 to sort.",
		]);
		// the same moment is Sunday 11:30 further west, and Monday morning far east
		for (const timeZone of ["America/Los_Angeles", "Pacific/Auckland"])
			assert.equal(
				await maybeWeeklyCheckin({ ...bob, timeZone }, s, deps, sunday),
				false,
				timeZone,
			);
		// the 2nd is the day after the first day of the stub's month
		const review = await loadSnapshot(bob, {
			now: new Date("2026-12-02T10:00:00Z"),
		});
		assert.equal(await maybeMonthlyReview(bob, review, deps), true);
		assert.equal(await maybeMonthlyReview(bob, review, deps), false);
		assert.deepEqual(sent.at(-1), [
			"bob",
			"monthly_review",
			"review:2026-11",
			"Review of 2026-11",
		]);
	});

	test("finished months are closed once, oldest first", async () => {
		const engine = stubEngine();
		const s = await loadSnapshot(bob, { now: NOW });
		const closed = await closeMonths(bob, s, { engine });
		assert.ok(closed.length >= 12, `closed ${closed.length}`);
		assert.equal(closed.at(-1), "2026-10");
		assert.deepEqual(closed, [...closed].sort());
		const s2 = await loadSnapshot(bob, { now: NOW });
		assert.deepEqual(await closeMonths(bob, s2, { engine }), []);
	});

	test("syncNow through the service runs the after-sync steps", async () => {
		const sent: string[] = [];
		const svc = createFinanceService(await person("dave"), {
			engine: stubEngine({
				nudges: () => [nudge("F5:x", true)],
			}),
			send: async (_o, _kind, p) => {
				sent.push(p.tag);
				return 1;
			},
			cacheMs: 0,
			now: () => NOW,
		});
		const r = await svc.syncNow();
		assert.ok(r.added > 500);
		assert.deepEqual(sent, ["F5:x"]);
		assert.ok((await svc.snapshot()).closedMonths.length >= 12);
	});

	test("writes are validated and owner scoped", async () => {
		const svc = createFinanceService(alice, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOW,
		});
		await assert.rejects(
			svc.categorize({ txId: "x", category: "NOPE" as never, always: false }),
		);
		await assert.rejects(svc.updatePlan({ fromMonth: "2027-13", reason: "x" }));
		const m = await svc.recordManual({
			kind: "debt_repayment",
			day: "2026-11-18",
			amountCents: 20_000,
			label: "Cash to Sam",
			envelope: null,
			note: null,
		});
		assert.ok(m.id);
		await assert.rejects(
			createFinanceService(bob, { engine: stubEngine() }).deleteManual(m.id),
			FinanceError,
		);
		await svc.deleteManual(m.id);
		const g = await svc.setGoal({
			name: "Coffee machine",
			targetCents: 8_000,
			kind: "purchase",
			targetDay: "2027-02-28",
		});
		const g2 = await svc.setGoal({
			id: g.id,
			name: "Coffee machine",
			targetCents: 9_000,
			kind: "purchase",
		});
		assert.equal(g2.targetCents, 9_000);
		assert.equal(g2.targetDay, "2027-02-28");
		await svc.archiveGoal(g.id);
		const rent = (await svc.transactions({ q: "Northside", limit: 1 }))
			.items[0];
		assert.ok(rent);
		const e = await svc.addExpected({
			direction: "out",
			day: rent.bookingDate,
			amountCents: -rent.amountCents,
			label: "Rent",
			exceptional: false,
		});
		assert.equal(e.matchedTxId, null, "a recurring charge is no one-off");
		await svc.deleteExpected(e.id);
		const acc = await svc.setAccountRole({
			accountId: MOCK_ACCOUNT_IDS.project,
			role: "travel",
		});
		assert.equal(acc.role, "travel");
		const settings = await svc.updateSettings({
			bufferCents: 15_000,
			payday: { minSalaryCents: 95_000 },
		});
		assert.equal(settings.bufferCents, 15_000);
		assert.equal(settings.payday.minSalaryCents, 95_000);
		assert.equal(settings.payday.rule, "last_business_day");
		// a month's own meal vouchers: kept beside the monthly amount, null takes it away again
		const vouchers = await svc.updateSettings({
			mealVouchersByMonth: { "2026-12": 13_000, "2027-01": 0 },
		});
		assert.deepEqual(vouchers.mealVouchersByMonth, {
			"2026-12": 13_000,
			"2027-01": 0,
		});
		assert.equal(
			vouchers.mealVouchersMonthlyCents,
			settings.mealVouchersMonthlyCents,
		);
		assert.equal(vouchers.bufferCents, 15_000);
		const back = await svc.updateSettings({
			mealVouchersByMonth: { "2027-01": null },
		});
		assert.deepEqual(back.mealVouchersByMonth, { "2026-12": 13_000 });
		const none = await svc.updateSettings({
			mealVouchersByMonth: { "2026-12": null },
		});
		assert.equal(none.mealVouchersByMonth, undefined);
		for (const bad of [
			{ "2026-13": 1_000 } as Record<string, number>,
			{ "2026-12": -100 },
			{ "2026-12": 12.5 },
			{ december: 1_000 },
		])
			await assert.rejects(
				svc.updateSettings({ mealVouchersByMonth: bad }),
				JSON.stringify(bad),
			);
		await svc.answerReview({
			month: "2026-11",
			envelope: "going_out",
			worthIt: "less",
		});
		await svc.answerReview({
			month: "2026-11",
			envelope: "going_out",
			worthIt: "same",
		});
		const snap = await svc.snapshot();
		assert.deepEqual(snap.reviewAnswers, [
			{ month: "2026-11", envelope: "going_out", worthIt: "same" },
		]);
		const debt = await svc.transactions({ category: "DEBT" });
		const tx = (await svc.transactions({ category: "FAMILY", limit: 1 }))
			.items[0];
		if (tx && tx.amountCents < 0) {
			const marked = await svc.markDebtRepayment({
				txId: tx.id,
				isDebtRepayment: true,
			});
			assert.equal(marked.category, "DEBT");
			assert.equal(marked.isDebtRepayment, true);
			assert.equal(
				(await svc.transactions({ category: "DEBT" })).totalCount,
				debt.totalCount + 1,
			);
		}
	});

	test("an expected one-off never takes a subscription nor a later line, and deleting it undoes its match", async () => {
		const NOV20 = new Date("2026-11-20T10:00:00Z");
		const frank = await synced("frank", NOV20, stubEngine());
		const svc = createFinanceService(frank, {
			engine: stubEngine(),
			cacheMs: 0,
			now: () => NOV20,
		});
		const line = async (merchant: string) => {
			const t = (
				await svc.transactions({
					q: merchant,
					from: "2026-11-11",
					to: "2026-11-20",
				})
			).items.find((x) => x.merchant === merchant);
			assert.ok(t, merchant);
			return t;
		};
		const music = await line("Spotify");
		assert.equal(music.amountCents, -1_199);
		// expected on the 27th: never a line of the days before
		const gift = await svc.addExpected({
			direction: "out",
			day: "2026-11-27",
			amountCents: 4_500,
			label: "Gift",
			exceptional: true,
		});
		assert.equal(gift.matchedTxId, null);
		// on the subscription's own day and price: still never its line
		const soft = await svc.addExpected({
			direction: "out",
			day: "2026-11-12",
			amountCents: 1_199,
			label: "Music",
			exceptional: true,
		});
		assert.notEqual(soft.matchedTxId, music.id);
		assert.equal((await line("Spotify")).exceptional, false);
		await svc.deleteExpected(soft.id);
		// a later sync does not match the 27/11 one either
		await runSync(frank, {
			mode: "unattended",
			now: NOV20,
			provider: alexBank(NOV20),
		});
		const db = await getDb();
		const [stored] = await db
			.select()
			.from(finExpectedEvents)
			.where(
				and(
					eq(finExpectedEvents.owner, "frank"),
					eq(finExpectedEvents.id, gift.id),
				),
			);
		assert.equal(stored?.matchedTxId, null);
		// a real match: £33 of trainers on the 13th, the Parade Shoes line of £32.50
		const shop = await line("Parade Shoes");
		const shoes = await svc.addExpected({
			direction: "out",
			day: "2026-11-13",
			amountCents: 3_300,
			label: "Trainers",
			exceptional: true,
		});
		assert.equal(shoes.matchedTxId, shop.id);
		assert.equal((await line("Parade Shoes")).exceptional, true);
		// deleted (a wrong match, a cancelled item): the line is a regular one again
		await svc.deleteExpected(shoes.id);
		assert.equal((await line("Parade Shoes")).exceptional, false);
		// a line someone marked exceptional stays so after the event is deleted
		const again = await svc.addExpected({
			direction: "out",
			day: "2026-11-13",
			amountCents: 3_300,
			label: "Trainers",
			exceptional: true,
		});
		assert.equal(again.matchedTxId, shop.id);
		await svc.setExceptional({ txId: shop.id, exceptional: true });
		await svc.deleteExpected(again.id);
		assert.equal((await line("Parade Shoes")).exceptional, true);
	});

	const classifySettings = (over: object = {}) =>
		({
			payday: {
				rule: "last_business_day",
				minSalaryCents: 100_000,
				employerHints: ["HARBOUR STUDIO"],
			},
			loan: { name: "Sam", matchers: ["Sam", "Sammy"] },
			rules: { interestFree: true, zakat: true },
			...over,
		}) as never;

	test("classify: a pay by the employer's name, never a profit share; the loan by its matchers", () => {
		const settings = classifySettings();
		const from = (description: string, amountCents: number) =>
			classify(
				{
					internalTransfer: false,
					description,
					amountCents,
					merchant: "Harbour Studio",
					counterparty: "HARBOUR STUDIO",
				},
				{},
				settings,
			);
		assert.equal(
			from("Payment from HARBOUR STUDIO: SALARY 12/2026", 215_000).isSalary,
			true,
		);
		assert.equal(
			from("Payment from HARBOUR STUDIO: PROFIT SHARE", 145_000).isSalary,
			false,
		);
		const sam = classify(
			{
				internalTransfer: false,
				description: "To Sam W",
				amountCents: -7_500,
				merchant: "Sam W",
				counterparty: "Sam W",
			},
			{},
			settings,
		);
		assert.equal(sam.isDebtRepayment, true);
		assert.equal(sam.category, "DEBT");
	});

	test("classify: a repayment of the loan is an outgoing transfer naming the lender as a word, never a card payment", () => {
		const settings = classifySettings();
		const line = (
			description: string,
			merchant: string,
			mcc?: string,
			counterparty: string | null = null,
		) =>
			classify(
				{
					internalTransfer: false,
					description,
					amountCents: -2_500,
					merchant,
					counterparty,
					mcc,
				},
				{},
				settings,
			);
		for (const [desc, merchant, mcc] of [
			["SAM AND SONS CAFE", "Sam And Sons Cafe", "5812"],
			["AMAZON SAM TONER", "Amazon", "5732"],
			["CARD SAMMY BURGER", "Sammy Burger", "5814"],
			["To Samira: dinner", "Samira", undefined],
		] as const) {
			const c = line(desc, merchant, mcc);
			assert.equal(c.isDebtRepayment, false, desc);
			assert.notEqual(c.category, "DEBT", desc);
		}
		// a loan that is not the one followed is a debt, not a repayment of it
		const bank = line("Loan repayment QUICK CREDIT", "Quick Credit");
		assert.equal(bank.category, "DEBT");
		assert.equal(bank.isDebtRepayment, false);
		const back = line("To Sammy: thanks!", "Sammy", undefined, "Sammy");
		assert.equal(back.isDebtRepayment, true);
		assert.equal(back.category, "DEBT");
	});

	test("classify: what the lender sends is the loan, never a pay; zakat is a gift for who does not follow it", () => {
		const line = (description: string, amountCents: number, over?: object) =>
			classify(
				{
					internalTransfer: false,
					description,
					amountCents,
					merchant: description,
					counterparty: null,
				},
				{},
				classifySettings(over),
			);
		const lent = line("Payment from Sam", 150_000);
		assert.equal(lent.category, "DEBT");
		assert.equal(lent.isSalary, false);
		assert.equal(lent.isDebtRepayment, false);
		const gift = "To City Mosque: zakat";
		assert.equal(line(gift, -4_000).category, "ZAKAT");
		assert.equal(
			line(gift, -4_000, { rules: { interestFree: false, zakat: false } })
				.category,
			"DONATIONS",
		);
	});

	test("bank state: signed, bound to the owner, expires", () => {
		const s = signState("alice", 1_000);
		assert.equal(verifyState(s, 2_000), "alice");
		assert.equal(verifyState(s, 1_000 + 31 * 60_000), null);
		assert.equal(verifyState(`${s.split(".")[0]}.forged`, 2_000), null);
		assert.equal(verifyState("garbage", 2_000), null);
		assert.equal(addDays("2026-12-31", 1), "2027-01-01");
	});
});

describe("with the real engine", () => {
	test("every read of the service answers on the synced mock data", async () => {
		const sent: string[] = [];
		const send: Notify = async (_o, _kind, p) => {
			sent.push(p.tag);
			return 1;
		};
		const erin = await synced("erin", NOW, real, send);
		const svc = createFinanceService(erin, {
			engine: real,
			cacheMs: 0,
			now: () => NOW,
			send,
		});
		const today = await svc.today();
		assert.ok(
			today.month && today.nextPayday >= "2026-11-17",
			JSON.stringify(today.month),
		);
		assert.equal(today.isDemo, true);
		assert.ok(today.nudges.length <= 3);
		const month = await svc.month();
		assert.ok(month.envelopes.length > 0);
		await svc.month("2026-10");
		await svc.goals();
		await svc.recurring();
		await svc.review();
		await svc.weekly();
		await svc.canIAfford({ amountCents: 9_000, envelope: "personal" });
		const snap = await svc.snapshot();
		assert.ok(
			snap.closedMonths.length >= 10,
			`closed ${snap.closedMonths.length}`,
		);
		// each urgent nudge is sent once
		assert.ok(sent.length > 0);
		await afterSync(erin, { engine: real, send, now: () => NOW });
		assert.equal(new Set(sent).size, sent.length);
	});

	test("the moves the app suggests are the moves the server takes", async () => {
		// 10 Nov, safe to spend above zero: £150 from Family, travel & gifts (planned £110, its pot holds
		// more) to Unexpected. Never to Personal, an everyday envelope, and nothing from the pot once the
		// month is short
		const NOV10 = new Date("2026-11-10T10:00:00Z");
		const nov = createFinanceService(await synced("fay", NOV10, real), {
			engine: real,
			cacheMs: 0,
			now: () => NOV10,
			send: async () => 1,
		});
		const month = (await nov.today()).month;
		const pot = (await nov.month()).envelopes.find(
			(e) => e.envelope === "family_travel",
		);
		const potLeft = pot?.leftCents ?? 0;
		assert.ok(pot && pot.planCents < 15_000 && potLeft >= 15_000);
		await assert.rejects(
			nov.moveBudget({
				month,
				from: "family_travel",
				to: "personal",
				amountCents: 15_000,
			}),
			(e: unknown) =>
				e instanceof FinanceError &&
				/^The Family, travel & gifts pot never pays for Personal & shopping/.test(
					e.message,
				),
		);
		await nov.moveBudget({
			month,
			from: "family_travel",
			to: "unexpected",
			amountCents: 15_000,
		});
		const after = (await nov.month()).envelopes.find(
			(e) => e.envelope === "family_travel",
		);
		assert.equal(after?.leftCents, potLeft - 15_000);
		// after that move out, raising the provision's line (£110 to £130, under the £150 moved) is never
		// refused; the month keeps the move on top
		await nov.updatePlan({
			fromMonth: month,
			lines: [{ envelope: "family_travel", amountCents: 13_000 }],
			reason: "more for gifts",
		});
		const raised = (await nov.month()).envelopes.find(
			(e) => e.envelope === "family_travel",
		);
		assert.equal(raised?.leftCents, potLeft - 15_000 + 2_000);
		// 17 Nov, the month is short: Unexpected pays for nothing else
		const short = createFinanceService(await synced("fred", NOW, real), {
			engine: real,
			cacheMs: 0,
			now: () => NOW,
			send: async () => 1,
		});
		assert.ok((await short.today()).safeToSpend.periodCents < 0);
		await assert.rejects(
			short.moveBudget({
				month,
				from: "unexpected",
				to: "personal",
				amountCents: 1_000,
			}),
			(e: unknown) =>
				e instanceof FinanceError &&
				/^The month is short: until payday, Unexpected & health's money goes to closing the gap/.test(
					e.message,
				),
		);
		// no card offers the family pot for an everyday envelope, even at the end of a hard December
		const DEC = new Date("2026-12-25T10:00:00Z");
		const dec = createFinanceService(await synced("gina", DEC, real), {
			engine: real,
			cacheMs: 0,
			now: () => DEC,
			send: async () => 1,
		});
		const s = await dec.snapshot();
		const moves = real
			.nudges(s)
			.flatMap((n) => n.actions)
			.map((x) => x.mutation)
			.filter((m) => m?.type === "move_budget");
		assert.ok(
			!moves.some(
				(m) => m?.type === "move_budget" && m.from === "family_travel",
			),
			JSON.stringify(moves),
		);
		for (const e of (await dec.month()).envelopes)
			if (["groceries", "going_out", "personal"].includes(e.envelope))
				assert.notEqual(e.coverFrom, "family_travel", e.envelope);
	});

	test("two moves at once cannot both pass the cap, and past months are refused", async () => {
		const NOV10 = new Date("2026-11-10T10:00:00Z");
		// 10 Nov: not short, so the family pot may give (to Unexpected, never to an everyday envelope)
		const svc = createFinanceService(await synced("hana", NOV10, real), {
			engine: real,
			cacheMs: 0,
			now: () => NOV10,
			send: async () => 1,
		});
		const month = (await svc.today()).month;
		const pot = (await svc.month()).envelopes.find(
			(e) => e.envelope === "family_travel",
		);
		const left = pot?.leftCents ?? 0;
		// two moves of 60% of the pot each: together above what it has left
		const amountCents = Math.ceil(left * 0.6);
		const both = await Promise.allSettled(
			[0, 1].map(() =>
				svc.moveBudget({
					month,
					from: "family_travel",
					to: "unexpected",
					amountCents,
				}),
			),
		);
		assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
		const refused = both.find((r) => r.status === "rejected");
		assert.ok(
			refused?.status === "rejected" &&
				refused.reason instanceof FinanceError &&
				/left this month: move .* at most/.test(refused.reason.message),
		);
		const after = (await svc.month()).envelopes.find(
			(e) => e.envelope === "family_travel",
		);
		assert.equal(after?.leftCents, left - amountCents);
		assert.equal(after?.movedCents, -amountCents);
		// a past month keeps its plan, on the server too (not only in the MCP tool)
		const past = /2026-10 is past and keeps the plan it had/;
		await assert.rejects(
			svc.moveBudget({
				month: "2026-10",
				from: "personal",
				to: "going_out",
				amountCents: 100,
			}),
			(e: unknown) => e instanceof FinanceError && past.test(e.message),
		);
		await assert.rejects(
			svc.updatePlan({
				fromMonth: "2026-10",
				lines: [{ envelope: "going_out", amountCents: 10_000 }],
				reason: "back in time",
			}),
			(e: unknown) => e instanceof FinanceError && past.test(e.message),
		);
	});
});

test("the bank callback logs only what concerns someone, sanitised", async () => {
	const { Route } =
		(await import("#/routes/api/bank/callback.ts")) as unknown as {
			Route: {
				options: {
					server: {
						handlers: Record<
							string,
							(c: { request: Request }) => Promise<Response>
						>;
					};
				};
			};
		};
	const GET = Route.options.server.handlers.GET;
	assert.ok(GET);
	const warned: string[] = [];
	const warn = console.warn;
	console.warn = (...args: unknown[]) => {
		warned.push(args.join(" "));
	};
	try {
		const bare = await GET({
			request: new Request("http://localhost/api/bank/callback?code=x"),
		});
		assert.equal(bare.status, 302);
		assert.equal(bare.headers.get("location"), "/settings?bank=error");
		await GET({ request: new Request("http://localhost/api/bank/callback") });
		assert.deepEqual(warned, []);
		// an anonymous state that is not ours is noise too
		await GET({
			request: new Request(
				"http://localhost/api/bank/callback?code=x&state=forged",
			),
		});
		assert.deepEqual(warned, []);
		// a state of ours with a bank error: one line, the error trimmed to printable ASCII
		const error = `access_denied\n[fake] line ${"x".repeat(200)}`;
		await GET({
			request: new Request(
				`http://localhost/api/bank/callback?state=${encodeURIComponent(signState("alice"))}&error=${encodeURIComponent(error)}`,
			),
		});
		const lines = warned as string[];
		assert.equal(lines.length, 1);
		const line = lines[0] ?? "";
		assert.match(
			line,
			/callback refused: bank error "access_denied\[fake\] line x+"$/,
		);
		assert.ok(!line.includes("\n"));
		assert.ok(line.length < 140);
	} finally {
		console.warn = warn;
	}
});

test("the bank callback takes only the person who started it, signed in on this browser", async () => {
	const { Route } =
		(await import("#/routes/api/bank/callback.ts")) as unknown as {
			Route: {
				options: {
					server: {
						handlers: Record<
							string,
							(c: { request: Request }) => Promise<Response>
						>;
					};
				};
			};
		};
	const codes = process.env.ACCESS_CODES;
	process.env.ACCESS_CODES = "zoe:zoe-code-0000001,yan:yan-code-0000001";
	const warn = console.warn;
	const warned: string[] = [];
	console.warn = (...args: unknown[]) => {
		warned.push(args.join(" "));
	};
	const back = async (who: string | null) => {
		const cookie = who
			? server.access.issue(`${who}-code-0000001`)?.cookie.split(";")[0]
			: null;
		assert.ok(who === null || cookie);
		const state = encodeURIComponent(signState("zoe"));
		const res = await Route.options.server.handlers.GET?.({
			request: new Request(
				`http://localhost/api/bank/callback?code=x&state=${state}`,
				{ headers: cookie ? { cookie } : {} },
			),
		});
		return res?.headers.get("location");
	};
	try {
		assert.equal(await back(null), "/settings?bank=error");
		const status = await bankStatus(await server.as("zoe"));
		assert.match(status.lastError?.message ?? "", /not signed in here/);
		assert.equal(await back("yan"), "/settings?bank=error");
		assert.match(warned[0] ?? "", /nobody signed in$/);
		assert.match(warned[1] ?? "", /another person's state$/);
		assert.equal(await count(finTransactions, "zoe"), 0);
		// the demo bank stands in for the real one here
		assert.equal(await back("zoe"), "/settings?bank=connected");
	} finally {
		if (codes === undefined) delete process.env.ACCESS_CODES;
		else process.env.ACCESS_CODES = codes;
		console.warn = warn;
	}
});
