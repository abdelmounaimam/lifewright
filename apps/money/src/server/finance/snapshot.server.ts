// loadSnapshot(me): every row of one person, shaped as the contract Snapshot the engine reads.

import { dayIn } from "@lifewright/app/dates";
import { asc, desc, eq } from "drizzle-orm";

import {
	finAccounts,
	finDailyBalances,
	finExpectedEvents,
	finGoals,
	finManualEntries,
	finMonthCloses,
	finNudgeLog,
	finPlanVersions,
	finReviewAnswers,
	finSettings,
	finTrajectory,
	finTransactions,
} from "#/db/schema";
import type {
	MonthClose,
	ReviewAnswer,
	Settings,
	Snapshot,
} from "#/finance/contract";

import { consentFor, providerKindFor } from "./bank.server";
import { leaveDemo } from "./demo.server";
import { type Me, styleOf } from "./me";
import {
	sortPlans,
	toAccountRow,
	toExpected,
	toGoal,
	toManual,
	toPlan,
	toTxRow,
} from "./rows";
import { ensureSeeded } from "./seed.server";
import { lastOkSyncAt } from "./sync.server";
import { linesOfOldEntries } from "./written.server";

export type LoadOptions = { now?: Date };

export async function loadSettings({
	db,
	owner,
}: Pick<Me, "db" | "owner">): Promise<Settings> {
	const [row] = await db
		.select({ value: finSettings.value })
		.from(finSettings)
		.where(eq(finSettings.owner, owner));
	if (!row) throw new Error(`No settings for ${owner}`);
	return row.value as Settings;
}

/** The rows in this currency, and the others. */
function split<T extends { currency: string }>(rows: T[], currency: string) {
	const own: T[] = [];
	const other: T[] = [];
	for (const r of rows) (r.currency === currency ? own : other).push(r);
	return [own, other] as const;
}

export async function loadSnapshot(
	me: Me,
	opts: LoadOptions = {},
): Promise<Snapshot> {
	const { db, owner } = me;
	const now = opts.now ?? new Date();
	const today = dayIn(me.timeZone, now);
	// a screen opened before the first sync still gets the defaults
	await ensureSeeded(me, today);
	await leaveDemo(me, now);
	await linesOfOldEntries(me);

	const [
		accounts,
		transactions,
		dailyBalances,
		plans,
		settings,
		goals,
		manual,
		expected,
		closes,
		answers,
		nudges,
		trajectory,
		lastSync,
		consent,
		provider,
	] = await Promise.all([
		db
			.select()
			.from(finAccounts)
			.where(eq(finAccounts.owner, owner))
			.orderBy(asc(finAccounts.createdAt), asc(finAccounts.id)),
		db
			.select()
			.from(finTransactions)
			.where(eq(finTransactions.owner, owner))
			.orderBy(desc(finTransactions.bookingDate), desc(finTransactions.id)),
		db
			.select()
			.from(finDailyBalances)
			.where(eq(finDailyBalances.owner, owner))
			.orderBy(asc(finDailyBalances.day)),
		db.select().from(finPlanVersions).where(eq(finPlanVersions.owner, owner)),
		loadSettings(me),
		db
			.select()
			.from(finGoals)
			.where(eq(finGoals.owner, owner))
			.orderBy(asc(finGoals.priority), asc(finGoals.createdAt)),
		db
			.select()
			.from(finManualEntries)
			.where(eq(finManualEntries.owner, owner))
			.orderBy(desc(finManualEntries.day)),
		db
			.select()
			.from(finExpectedEvents)
			.where(eq(finExpectedEvents.owner, owner))
			.orderBy(asc(finExpectedEvents.day)),
		db
			.select()
			.from(finMonthCloses)
			.where(eq(finMonthCloses.owner, owner))
			.orderBy(asc(finMonthCloses.month)),
		db.select().from(finReviewAnswers).where(eq(finReviewAnswers.owner, owner)),
		db.select().from(finNudgeLog).where(eq(finNudgeLog.owner, owner)),
		db
			.select()
			.from(finTrajectory)
			.where(eq(finTrajectory.owner, owner))
			.orderBy(asc(finTrajectory.month)),
		lastOkSyncAt(me),
		consentFor(me, { now: () => now }),
		providerKindFor(me),
	]);

	const { currency } = me.subject;
	const [ownAccounts, otherAccounts] = split(
		accounts.map(toAccountRow),
		currency,
	);
	const [ownLines, otherLines] = split(transactions.map(toTxRow), currency);
	const other = new Set(otherAccounts.map((a) => a.id));
	return {
		owner,
		now: now.toISOString(),
		today,
		style: styleOf(me),
		country: me.subject.country,
		weekStartsOn: me.subject.weekStartsOn,
		// a bank that is only planned shows nothing yet: until its accounts are here, what they told and wrote
		provider:
			provider === "enablebanking" && !accounts.length ? "none" : provider,
		consent,
		lastSyncAt: lastSync?.toISOString() ?? null,
		accounts: ownAccounts,
		transactions: ownLines,
		foreign: { accounts: otherAccounts, transactions: otherLines },
		dailyBalances: dailyBalances
			.filter((b) => !other.has(b.accountId))
			.map((b) => ({
				accountId: b.accountId,
				day: b.day,
				amountCents: b.amountCents,
			})),
		plans: sortPlans(plans.map(toPlan)),
		settings,
		goals: goals.map(toGoal),
		manual: manual.map(toManual),
		expected: expected.map(toExpected),
		closedMonths: closes.map((c) => c.data as MonthClose),
		reviewAnswers: answers.map((a): ReviewAnswer => ({
			month: a.month,
			envelope: a.envelope as ReviewAnswer["envelope"],
			worthIt: a.worthIt,
		})),
		nudgeLog: nudges.map((n) => ({
			key: n.key,
			firstSeenAt: n.firstSeenAt.toISOString(),
			pushedAt: n.pushedAt?.toISOString() ?? null,
			dismissedAt: n.dismissedAt?.toISOString() ?? null,
		})),
		trajectory: trajectory.map((t) => ({
			month: t.month,
			netWorthCents: t.netWorthCents,
		})),
	};
}
