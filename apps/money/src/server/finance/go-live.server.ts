// From the demo to the real bank. The first Enable Banking connection of an owner who still holds rows
// that came from the mock provider purges every demo derived row, in one transaction, before the long
// backfill: real data never mixes with the demo, and the first real sync starts from an empty ledger, so
// it is a first run (730 days, strategy "longest") even if the backfill fails and a later sync retries.
//
// Purged (computed from the mock history, or naming mock ids):
//   fin_accounts (provider mock), and the transactions and daily balances of every account that is not
//   a real one; mock sync runs, a simulated session left over.
//   what was made before the first real sync: month closes, review answers, nudge log, the starting
//   trajectory, drawn from the demo's balances (the first real sync draws it again). Later ones are about
//   the person's own months: they stay.
//   the demo's pay, when the person never gave theirs: a plan nobody touched is waiting for a pay again.
// Kept (the person's own input, no mock id inside): plan versions, settings, goals (their pocket link to a
// mock account is cleared and found again by role on the real accounts), manual entries, expected events (a
// match to a purged line is undone), merchant rules, fin_jobs, leases.

import { dayIn } from "@lifewright/app/dates";
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	lt,
	ne,
	notInArray,
	sql,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { BankProvider } from "#/bank/provider";
import type { PsuContext } from "#/bank/types";
import {
	finAccounts,
	finBankSessions,
	finDailyBalances,
	finExpectedEvents,
	finGoals,
	finMonthCloses,
	finNudgeLog,
	finReviewAnswers,
	finSyncRuns,
	finTrajectory,
	finTransactions,
} from "#/db/schema";

import { providerFor } from "./bank.server";
import { afterSync, invalidateSnapshot } from "./core.server";
import { inTx, type Me } from "./me";
import type { NotifyDeps } from "./notify.server";
import { forgetDemoPay } from "./seed.server";
import { runSync, type SyncResult } from "./sync.server";

export type DemoPurge = {
	accounts: number;
	transactions: number;
	dailyBalances: number;
	monthCloses: number;
	reviewAnswers: number;
	nudges: number;
	syncRuns: number;
	expectedUnmatched: number;
	goalsUnlinked: number;
};

/** True when the owner holds rows that came from the mock provider (accounts or sync runs). */
export async function hasDemoData({
	db,
	owner,
}: Pick<Me, "db" | "owner">): Promise<boolean> {
	const [acc] = await db
		.select({ id: finAccounts.id })
		.from(finAccounts)
		.where(and(eq(finAccounts.owner, owner), eq(finAccounts.provider, "mock")))
		.limit(1);
	if (acc) return true;
	const [run] = await db
		.select({ id: finSyncRuns.id })
		.from(finSyncRuns)
		.where(and(eq(finSyncRuns.owner, owner), eq(finSyncRuns.provider, "mock")))
		.limit(1);
	return Boolean(run);
}

/**
 * Deletes every demo derived row of the owner in one transaction; null when there was none (an owner
 * already on the real bank, or a reconnect: nothing is touched). Holds the owner's advisory lock, the
 * one the expected one-off matching takes, so no match lands on a line being deleted.
 */
export async function purgeDemoData(
	me: Me,
	now: Date = new Date(),
): Promise<DemoPurge | null> {
	const { owner } = me;
	const purged = await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		const q = my.db;
		await q.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
		if (!(await hasDemoData(my))) return null;

		const real = (
			await q
				.select({ id: finAccounts.id })
				.from(finAccounts)
				.where(
					and(eq(finAccounts.owner, owner), ne(finAccounts.provider, "mock")),
				)
		).map((a) => a.id);
		const mock = (
			await q
				.select({ id: finAccounts.id })
				.from(finAccounts)
				.where(
					and(eq(finAccounts.owner, owner), eq(finAccounts.provider, "mock")),
				)
		).map((a) => a.id);
		// lines and balances of any account that is not a real one: the mock accounts, and strays whose
		// account row is gone (a real account's history is never touched)
		const notReal = (col: PgColumn) =>
			real.length ? notInArray(col, real) : sql`true`;

		const transactions = await q
			.delete(finTransactions)
			.where(
				and(
					eq(finTransactions.owner, owner),
					notReal(finTransactions.accountId),
				),
			)
			.returning({ id: finTransactions.id });
		// rebuilt from the bank's balance walking back through the lines: demo lines, demo balances
		const dailyBalances = await q
			.delete(finDailyBalances)
			.where(
				and(
					eq(finDailyBalances.owner, owner),
					notReal(finDailyBalances.accountId),
				),
			)
			.returning({ day: finDailyBalances.day });
		// the roles live on these rows (settings hold no account id): the real accounts get theirs
		// inferred on creation by the sync
		const accounts = await q
			.delete(finAccounts)
			.where(
				and(eq(finAccounts.owner, owner), eq(finAccounts.provider, "mock")),
			)
			.returning({ id: finAccounts.id });
		const [firstReal] = await q
			.select({ at: finSyncRuns.startedAt })
			.from(finSyncRuns)
			.where(
				and(
					eq(finSyncRuns.owner, owner),
					ne(finSyncRuns.provider, "mock"),
					eq(finSyncRuns.ok, true),
				),
			)
			.orderBy(asc(finSyncRuns.startedAt))
			.limit(1);
		/** made while there was only the demo */
		const ofTheDemo = (madeAt: PgColumn) =>
			firstReal ? lt(madeAt, firstReal.at) : sql`true`;
		// a month close is a frozen summary of the demo months (income, spent, net worth): closed again
		// from the real history by the after sync step
		const monthCloses = await q
			.delete(finMonthCloses)
			.where(
				and(
					eq(finMonthCloses.owner, owner),
					ofTheDemo(finMonthCloses.closedAt),
				),
			)
			.returning({ month: finMonthCloses.month });
		// "worth it" answers judged the demo spending of a demo month: they would bias the real review
		const reviewAnswers = await q
			.delete(finReviewAnswers)
			.where(
				and(
					eq(finReviewAnswers.owner, owner),
					ofTheDemo(finReviewAnswers.answeredAt),
				),
			)
			.returning({ month: finReviewAnswers.month });
		// nudge keys come from demo events (a month, a gap band): a key pushed or dismissed on the demo
		// that comes back on the real data would stay silent
		const nudges = await q
			.delete(finNudgeLog)
			.where(
				and(eq(finNudgeLog.owner, owner), ofTheDemo(finNudgeLog.firstSeenAt)),
			)
			.returning({ key: finNudgeLog.key });
		// demo runs: they would count in the PSD2 budget of unattended syncs and in the freshness
		const syncRuns = await q
			.delete(finSyncRuns)
			.where(
				and(eq(finSyncRuns.owner, owner), eq(finSyncRuns.provider, "mock")),
			)
			.returning({ id: finSyncRuns.id });
		// the simulated consent of the demo, if the real authorisation has not replaced it yet
		await q
			.delete(finBankSessions)
			.where(
				and(
					eq(finBankSessions.owner, owner),
					eq(finBankSessions.provider, "mock"),
				),
			);
		// the starting trajectory was drawn from the demo's balances
		if (!firstReal)
			await q.delete(finTrajectory).where(eq(finTrajectory.owner, owner));
		// their expected one-offs stay; a match to a purged line is undone, so a real line can match them.
		// set_exceptional went with the line it marked.
		const expectedUnmatched = await q
			.update(finExpectedEvents)
			.set({ matchedTxId: null, setExceptional: false })
			.where(
				and(
					eq(finExpectedEvents.owner, owner),
					isNotNull(finExpectedEvents.matchedTxId),
					sql`${finExpectedEvents.matchedTxId} NOT IN (SELECT ${finTransactions.id} FROM ${finTransactions} WHERE ${finTransactions.owner} = ${owner})`,
				),
			)
			.returning({ id: finExpectedEvents.id });
		// their goals stay; a link to a mock pocket is cleared, and linkGoalsToPockets (in the sync) links
		// the goal to the real pocket of the same role
		const goalsUnlinked = mock.length
			? await q
					.update(finGoals)
					.set({ accountId: null })
					.where(
						and(eq(finGoals.owner, owner), inArray(finGoals.accountId, mock)),
					)
					.returning({ id: finGoals.id })
			: [];
		// kept as they are: fin_plan_versions, fin_settings, fin_manual_entries and fin_merchant_rules (their
		// own input, no mock id inside); fin_jobs (pushes really delivered to their devices); fin_leases
		// (coordination only). Only a plan still made of the demo's pay goes back to waiting for one.
		await forgetDemoPay(my, dayIn(me.timeZone, now));
		return {
			accounts: accounts.length,
			transactions: transactions.length,
			dailyBalances: dailyBalances.length,
			monthCloses: monthCloses.length,
			reviewAnswers: reviewAnswers.length,
			nudges: nudges.length,
			syncRuns: syncRuns.length,
			expectedUnmatched: expectedUnmatched.length,
			goalsUnlinked: goalsUnlinked.length,
		};
	});
	invalidateSnapshot(owner);
	return purged;
}

export type ConnectOptions = {
	code: string;
	psu?: PsuContext;
	now?: () => Date;
	/** tests: a ready provider */
	provider?: BankProvider;
};

/**
 * The bank callback's work once the state is checked: the session from the code, the demo purge when
 * this is a real bank and demo rows remain, then the long backfill and the after sync steps.
 */
export async function completeBankConnection(
	me: Me,
	opts: ConnectOptions,
	deps: NotifyDeps,
): Promise<SyncResult> {
	const { owner } = me;
	const now = opts.now ?? (() => new Date());
	const provider = opts.provider ?? (await providerFor(me, { now }));
	await provider.completeAuth({ code: opts.code, psu: opts.psu });
	if (provider.id !== "mock") {
		const purged = await purgeDemoData(me, now());
		if (purged)
			console.log(
				`[bank] ${owner}: demo data purged ${JSON.stringify(purged)}`,
			);
	}
	const r = await runSync(me, {
		mode: "backfill",
		psu: opts.psu,
		now: now(),
		provider,
	});
	invalidateSnapshot(owner);
	if (r.ok) await afterSync(me, { ...deps, now });
	return r;
}
