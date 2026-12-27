// The FinanceService implementation, with the engine passed in (service.server.ts binds the real one;
// tests pass a stub). Reads load a snapshot (cached a few seconds per owner) and ask the engine; writes
// are validated with zod, scoped to the owner, and drop the cached snapshot.

import { isDeepStrictEqual } from "node:util";

import { dayIn } from "@lifewright/app/dates";
import type { Notify } from "@lifewright/app/server";
import {
	and,
	desc,
	eq,
	gte,
	ilike,
	inArray,
	lte,
	ne,
	or,
	sql,
} from "drizzle-orm";

import { categorize, isInternalCategory } from "#/bank/categorize";
import { merchantKey } from "#/bank/merchant";
import { isDerivedPocket, isPocketMove, takesPocket } from "#/bank/pockets";
import type { PsuContext } from "#/bank/types";
import { isWritten } from "#/bank/written";
import {
	finAccounts,
	finExpectedEvents,
	finGoals,
	finManualEntries,
	finMerchantRules,
	finNudgeLog,
	finReviewAnswers,
	finSettings,
	finSyncRuns,
	finTransactions,
} from "#/db/schema";
import type {
	AccountRow,
	Engine,
	FinanceService,
	Settings,
	Snapshot,
	TransactionPage,
	TxRow,
} from "#/finance/contract";
import { minSalaryOf } from "#/finance/defaults";
import { matchesLoan } from "#/finance/engine/ledger";

import { sayBalance } from "./balance.server";
import { bankMessage, providerKind, providerKindFor } from "./bank.server";
import { FinanceError } from "./errors";
import { inTx, type Me } from "./me";
import { closeMonths, type NotifyDeps, pushNudges } from "./notify.server";
import { type PlanWriter, writeMove, writePlan } from "./plan-writes.server";
import { syncPockets } from "./pockets.server";
import { toAccountRow, toExpected, toGoal, toManual, toTxRow } from "./rows";
import {
	linkGoalsToPockets,
	planOfLiving,
	startFromPay,
	toldHome,
} from "./seed.server";
import { loadSettings, loadSnapshot } from "./snapshot.server";
import {
	lastRun,
	learnedOf,
	matchExpected,
	overridesOf,
	reflag,
	runSync,
	type SyncMode,
} from "./sync.server";
import { categoriesOf, deepMerge, newId, REVIEW_CONFIDENCE } from "./util";
import * as v from "./validate";
import {
	editLine,
	importLines,
	removeLines,
	writeLine,
} from "./written.server";

export { FinanceError };

export type ServiceDeps = {
	engine: Engine;
	/** how a person is told something (the frame's notify); left out, nothing is sent */
	send?: Notify;
	now?: () => Date;
	/** snapshot cache lifetime, ms (0: none) */
	cacheMs?: number;
	/** demo data: sync a brand new owner on first read (default true; tests turn it off) */
	autoSync?: boolean;
	/** shortest time between two attended syncs ("Sync now"), ms */
	attendedEveryMs?: number;
};

const ATTENDED_EVERY_MS = 2 * 60_000;

const quiet: Notify = async () => 0;

// ---------------------------------------------------------------- snapshot cache

const G = globalThis as typeof globalThis & {
	__moneySnapshots?: Map<string, { at: number; p: Promise<Snapshot> }>;
};
G.__moneySnapshots ??= new Map();
const cache = G.__moneySnapshots;

/** Drop the cached snapshot of an owner (after any write or sync). */
export function invalidateSnapshot(owner: string) {
	cache.delete(owner);
}

function cachedSnapshot(me: Me, now: Date, ttl: number) {
	const { owner } = me;
	const hit = cache.get(owner);
	if (ttl > 0 && hit && Date.now() - hit.at < ttl) return hit.p;
	const p = loadSnapshot(me, { now });
	p.catch(() => cache.delete(owner));
	if (ttl > 0) cache.set(owner, { at: Date.now(), p });
	return p;
}

/** Demo data: a brand new owner gets the mock synced on first read instead of an empty app until the
 * scheduler's first tick. Real banks wait for the consent flow: with BANK_PROVIDER=enablebanking (any
 * spelling providerKind accepts) this never runs, so no mock row is ever written. Once per owner per
 * process. */
const firstSyncChecked = new Map<string, Promise<void>>();
function firstSync(me: Me, run: () => Promise<void>): Promise<void> {
	if (providerKind() !== "mock") return Promise.resolve();
	const { owner } = me;
	const hit = firstSyncChecked.get(owner);
	if (hit) return hit;
	const p = (async () => {
		if (!(await lastRun(me))) await run();
	})().catch(() => {
		firstSyncChecked.delete(owner);
	});
	firstSyncChecked.set(owner, p);
	return p;
}

// ---------------------------------------------------------------- helpers

async function txRow({ db, owner }: Pick<Me, "db" | "owner">, id: string) {
	const [row] = await db
		.select()
		.from(finTransactions)
		.where(and(eq(finTransactions.owner, owner), eq(finTransactions.id, id)));
	if (!row) throw new FinanceError("not_found", "Transaction not found.");
	return row;
}

/** The key of a line without a merchant: a rule on it would sort lines that have nothing in common. */
const NO_RULE_KEYS = new Set(["", merchantKey("Unknown")]);

function encodeCursor(day: string, id: string) {
	return Buffer.from(JSON.stringify([day, id])).toString("base64url");
}
function decodeCursor(c: string): [string, string] | null {
	try {
		const x = JSON.parse(Buffer.from(c, "base64url").toString());
		if (
			Array.isArray(x) &&
			typeof x[0] === "string" &&
			typeof x[1] === "string"
		)
			return [x[0], x[1]];
	} catch {}
	return null;
}

/** After a sync: close finished months and push urgent nudges. Never throws. */
export async function afterSync(
	me: Me,
	deps: NotifyDeps & { now?: () => Date },
) {
	const { owner } = me;
	try {
		invalidateSnapshot(owner);
		const now = deps.now?.() ?? new Date();
		let s = await loadSnapshot(me, { now });
		const closed = await closeMonths(me, s, deps);
		if (closed.length) s = await loadSnapshot(me, { now });
		await pushNudges(me, s, deps);
	} catch (err) {
		console.error(`[finance] ${owner}: after sync`, err);
	} finally {
		invalidateSnapshot(owner);
	}
}

// ---------------------------------------------------------------- the service

export function createFinanceService(
	me: Me,
	deps: ServiceDeps,
): FinanceService & {
	syncAs(mode: SyncMode, psu?: PsuContext): ReturnType<typeof runSync>;
} {
	const { engine } = deps;
	const { db, owner } = me;
	const now = () => deps.now?.() ?? new Date();
	const ttl = deps.cacheMs ?? 5000;
	const send = deps.send ?? quiet;
	const snap = async () => {
		if (deps.autoSync !== false)
			await firstSync(me, async () => {
				const r = await runSync(me, { mode: "unattended", now: now() });
				invalidateSnapshot(owner);
				if (r.ok) await afterSync(me, { engine, send, now });
			});
		return cachedSnapshot(me, now(), ttl);
	};
	const done = <T>(x: T) => {
		invalidateSnapshot(owner);
		return x;
	};
	const writer: PlanWriter = { me, engine, now };

	const service: FinanceService & {
		syncAs(mode: SyncMode, psu?: PsuContext): ReturnType<typeof runSync>;
	} = {
		snapshot: () => snap(),

		// ---- reads
		today: async () => engine.today(await snap()),
		month: async (month) =>
			engine.month(await snap(), month ? v.month.parse(month) : undefined),
		goals: async () => engine.goals(await snap()),
		recurring: async () => engine.recurring(await snap()),
		review: async (month) =>
			engine.review(await snap(), month ? v.month.parse(month) : undefined),
		weekly: async () => engine.weekly(await snap()),
		async canIAfford(raw) {
			const q = v.affordQuery.parse(raw);
			const s = await snap();
			// no bank and no balance told: a verdict would be invented
			if (engine.today(s).needsBalance)
				throw new FinanceError(
					"invalid",
					"What is on your account is not known here yet, so nothing can tell what you can afford. Say on Today what is there right now.",
				);
			return engine.canIAfford(s, q);
		},
		settings: async () => (await snap()).settings,
		plans: async () => (await snap()).plans,
		accounts: async () => {
			const s = await snap();
			return [...s.accounts, ...s.foreign.accounts];
		},

		async transactions(raw): Promise<TransactionPage> {
			const q = v.transactionQuery.parse(raw ?? {});
			const t = finTransactions;
			const conds = [eq(t.owner, owner)];
			if (q.q) {
				const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
				const any = or(
					ilike(t.merchant, like),
					ilike(t.description, like),
					ilike(t.counterparty, like),
					ilike(t.note, like),
				);
				if (any) conds.push(any);
			}
			if (q.envelope) conds.push(inArray(t.category, categoriesOf(q.envelope)));
			if (q.category) conds.push(eq(t.category, q.category));
			if (q.accountId) conds.push(eq(t.accountId, q.accountId));
			if (q.from) conds.push(gte(t.bookingDate, q.from));
			if (q.to) conds.push(lte(t.bookingDate, q.to));
			// an amount asked for, and a line to sort, are about the person's own currency
			if (q.minCents !== undefined || q.maxCents !== undefined || q.toReview)
				conds.push(eq(t.currency, me.subject.currency));
			if (q.minCents !== undefined)
				conds.push(sql`abs(${t.amountCents}) >= ${q.minCents}`);
			if (q.maxCents !== undefined)
				conds.push(sql`abs(${t.amountCents}) <= ${q.maxCents}`);
			if (q.toReview)
				conds.push(
					sql`${t.userCategorized} = false AND (${t.category} = 'OTHER' OR ${t.confidence} < ${REVIEW_CONFIDENCE})`,
				);
			const where = and(...conds);
			const sums = await db
				.select({
					currency: t.currency,
					n: sql<number>`count(*)::int`,
					cents: sql<number>`coalesce(sum(${t.amountCents}), 0)::float8`,
				})
				.from(t)
				.where(where)
				.groupBy(t.currency)
				.orderBy(t.currency);
			const own = sums.find((x) => x.currency === me.subject.currency);
			const limit = q.limit ?? 50;
			const cursor = q.cursor ? decodeCursor(q.cursor) : null;
			const rows = await db
				.select()
				.from(t)
				.where(
					cursor
						? and(
								where,
								sql`(${t.bookingDate}, ${t.id}) < (${cursor[0]}, ${cursor[1]})`,
							)
						: where,
				)
				.orderBy(desc(t.bookingDate), desc(t.id))
				.limit(limit + 1);
			const page = rows.slice(0, limit);
			const last = page.at(-1);
			return {
				items: page.map(toTxRow),
				totalCount: sums.reduce((n, x) => n + Number(x.n), 0),
				sumCents: Number(own?.cents ?? 0),
				otherSums: sums
					.filter((x) => x !== own)
					.map((x) => ({ currency: x.currency, cents: Number(x.cents) })),
				nextCursor:
					rows.length > limit && last
						? encodeCursor(last.bookingDate, last.id)
						: null,
			};
		},

		// ---- writes on transactions
		async categorize(raw): Promise<TxRow> {
			const input = v.categorizeInput.parse(raw);
			const row = await txRow(me, input.txId);
			const debt = input.category === "DEBT" && row.amountCents < 0;
			const leavingDebt = row.isDebtRepayment && input.category !== "DEBT";
			await db
				.update(finTransactions)
				.set({
					category: input.category,
					confidence: 1,
					userCategorized: true,
					// their category says whether the line is a move between their accounts (internalAfterDecision)
					internalTransfer: isInternalCategory(input.category),
					...(debt || leavingDebt
						? { isDebtRepayment: debt, debtUserSet: true }
						: {}),
					updatedAt: new Date(),
				})
				.where(
					and(eq(finTransactions.owner, owner), eq(finTransactions.id, row.id)),
				);
			const key = row.merchantKey || merchantKey(row.merchant);
			// a Pocket move is never a rule: every Pocket shares its merchant, and its role decides the rest
			const pocketMove = row.internalTransfer && isPocketMove(row);
			if (input.always && !pocketMove && !NO_RULE_KEYS.has(key)) {
				await db
					.insert(finMerchantRules)
					.values({ owner, merchantKey: key, category: input.category })
					.onConflictDoUpdate({
						target: [finMerchantRules.owner, finMerchantRules.merchantKey],
						set: {
							category: input.category,
							source: "person",
							createdAt: new Date(),
						},
					});
				// the past lines of that merchant they never touched follow the rule
				await db
					.update(finTransactions)
					.set({
						category: input.category,
						confidence: 1,
						internalTransfer: isInternalCategory(input.category),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(finTransactions.owner, owner),
							eq(finTransactions.merchantKey, key),
							eq(finTransactions.userCategorized, false),
							ne(finTransactions.id, row.id),
						),
					);
			}
			return done(toTxRow(await txRow(me, row.id)));
		},

		async setNote(raw) {
			const input = v.setNoteInput.parse(raw);
			await txRow(me, input.txId);
			await db
				.update(finTransactions)
				.set({ note: input.note || null, updatedAt: new Date() })
				.where(
					and(
						eq(finTransactions.owner, owner),
						eq(finTransactions.id, input.txId),
					),
				);
			return done(toTxRow(await txRow(me, input.txId)));
		},

		async setPocket(raw) {
			const input = v.setPocketInput.parse(raw);
			const now = new Date();
			await db.transaction(async (t) => {
				const my = inTx(me, t);
				const q = my.db;
				const row = await txRow(my, input.txId);
				if (!takesPocket(row) || isDerivedPocket({ id: row.accountId }))
					throw new FinanceError(
						"invalid",
						"Only a move with a pocket the bank does not identify takes one.",
					);
				if (input.pocketId !== null) {
					const [pocket] = await q
						.select({ id: finAccounts.id })
						.from(finAccounts)
						.where(
							and(
								eq(finAccounts.owner, owner),
								eq(finAccounts.id, input.pocketId),
							),
						);
					if (!pocket || !isDerivedPocket(pocket))
						throw new FinanceError("not_found", "Pocket not found.");
				}
				await q
					.update(finTransactions)
					.set({
						pocketId: input.pocketId,
						// from now on the pocket's role says what the move counts as (pocketMoveCategory)
						userCategorized: false,
						updatedAt: now,
					})
					.where(
						and(
							eq(finTransactions.owner, owner),
							eq(finTransactions.id, row.id),
						),
					);
				await syncPockets(my, dayIn(me.timeZone, now));
			});
			return done(toTxRow(await txRow(me, input.txId)));
		},

		async sayPay(raw) {
			const input = v.sayPayInput.parse(raw);
			const row = await txRow(me, input.txId);
			if (row.amountCents <= 0)
				throw new FinanceError("invalid", "A pay is money that comes in.");
			const key = row.merchantKey || merchantKey(row.merchant);
			if (NO_RULE_KEYS.has(key)) {
				if (input.isPay)
					throw new FinanceError(
						"invalid",
						"This line does not say who sent it. Write the word pay in it, and it counts as one.",
					);
				return service.setExceptional({ txId: row.id, exceptional: true });
			}
			if (row.category !== "INCOME")
				await db
					.update(finTransactions)
					.set({
						category: "INCOME",
						confidence: 1,
						userCategorized: true,
						internalTransfer: false,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(finTransactions.owner, owner),
							eq(finTransactions.id, row.id),
						),
					);
			const { payday } = await loadSettings(me);
			const pays = payday.employerHints.filter((h) => merchantKey(h) !== key);
			const others = (payday.notPay ?? []).filter((x) => x !== key);
			await service.updateSettings({
				payday: input.isPay
					? { employerHints: [...pays, row.merchant], notPay: others }
					: { employerHints: pays, notPay: [...others, key] },
			});
			return toTxRow(await txRow(me, row.id));
		},

		async setExceptional(raw) {
			const input = v.setExceptionalInput.parse(raw);
			await txRow(me, input.txId);
			await db
				.update(finTransactions)
				.set({ exceptional: input.exceptional, updatedAt: new Date() })
				.where(
					and(
						eq(finTransactions.owner, owner),
						eq(finTransactions.id, input.txId),
					),
				);
			// their own choice now: deleting the expected one-off it matched no longer changes it
			await db
				.update(finExpectedEvents)
				.set({ setExceptional: false })
				.where(
					and(
						eq(finExpectedEvents.owner, owner),
						eq(finExpectedEvents.matchedTxId, input.txId),
					),
				);
			return done(toTxRow(await txRow(me, input.txId)));
		},

		async markDebtRepayment(raw) {
			const input = v.markDebtInput.parse(raw);
			const row = await txRow(me, input.txId);
			let category = row.category;
			let confidence = row.confidence;
			let userCategorized = row.userCategorized;
			if (input.isDebtRepayment) {
				category = "DEBT";
				confidence = 1;
				userCategorized = true;
			} else if (row.category === "DEBT") {
				// not the loan after all: back to what the rules say, and to the review queue if unsure
				const c = categorize(
					{ ...row, mcc: row.mcc ?? undefined },
					await overridesOf(me),
					await learnedOf(me),
				);
				category = c.category === "DEBT" ? "OTHER" : c.category;
				confidence = c.category === "DEBT" ? 0 : c.confidence;
				userCategorized = false;
			}
			await db
				.update(finTransactions)
				.set({
					isDebtRepayment: input.isDebtRepayment,
					debtUserSet: true,
					category,
					confidence,
					userCategorized,
					updatedAt: new Date(),
				})
				.where(
					and(eq(finTransactions.owner, owner), eq(finTransactions.id, row.id)),
				);
			// a file says the lender its own way: said once, it is known from then on
			if (input.isDebtRepayment && isWritten(row)) {
				const { loan } = await loadSettings(me);
				if (!matchesLoan({ ...row, mcc: undefined }, { loan }))
					await service.updateSettings({
						loan: {
							matchers: [...loan.matchers, row.merchant.slice(0, 80)].slice(
								-20,
							),
						},
					});
			}
			return done(toTxRow(await txRow(me, row.id)));
		},

		// ---- plan (plan-writes.server.ts)
		async updatePlan(raw) {
			const { livingCents, ...input } = v.updatePlanInput.parse(raw);
			await snap(); // seeds when needed
			const today = dayIn(me.timeZone, now());
			const first = await db.transaction((t) =>
				startFromPay(
					inTx(me, t),
					{
						payCents: input.expectedNetCents,
						livingCents,
						lines: input.lines,
					},
					today,
				),
			);
			await toldHome(me, input.lines);
			if (!first)
				return done(
					await writePlan(writer, {
						...input,
						...(livingCents &&
							(await planOfLiving(me, livingCents, today, input.lines))),
					}),
				);
			done(null);
			const s = await snap();
			return engine.planFor(s, engine.monthOf(s, s.today).month);
		},
		moveBudget: async (raw) => done(await writeMove(writer, raw)),

		// ---- manual entries, goals, expected events
		async recordManual(raw) {
			const { category, fromCash, ...input } = v.manualInput.parse(raw);
			const { kind } = input;
			if (kind === "income" || kind === "expense") {
				await snap(); // seeds when needed: the line is sorted by their settings
				return done(
					await writeLine(me, { ...input, kind, category, fromCash }, now()),
				);
			}
			const [row] = await db
				.insert(finManualEntries)
				.values({ owner, id: newId("man"), ...input })
				.returning();
			return done(toManual(row as typeof finManualEntries.$inferSelect));
		},

		async deleteManual(id) {
			const gone = await db
				.delete(finManualEntries)
				.where(
					and(eq(finManualEntries.owner, owner), eq(finManualEntries.id, id)),
				)
				.returning({ id: finManualEntries.id });
			// an income or an expense is a line
			if (!gone.length) await removeLines(me, [id], now());
			done(null);
		},

		async editLine(raw) {
			const input = v.editLineInput.parse(raw);
			await editLine(me, input, now());
			return done(toTxRow(await txRow(me, input.txId)));
		},

		async removeLines(raw) {
			const { ids } = v.removeLinesInput.parse(raw);
			return done(await removeLines(me, ids, now()));
		},

		async importLines(raw) {
			const input = v.importInput.parse(raw);
			await snap(); // seeds when needed: the lines are sorted by their settings
			return done(await importLines(me, input, now()));
		},

		async sayBalance(raw) {
			const input = v.sayBalanceInput.parse(raw);
			await snap(); // seeds when needed
			return done(await sayBalance(me, input, now()));
		},

		async setGoal(raw) {
			const input = v.goalInput.parse(raw);
			const existing = input.id
				? (
						await db
							.select()
							.from(finGoals)
							.where(and(eq(finGoals.owner, owner), eq(finGoals.id, input.id)))
					)[0]
				: undefined;
			if (input.accountId) {
				const [acc] = await db
					.select({ id: finAccounts.id })
					.from(finAccounts)
					.where(
						and(
							eq(finAccounts.owner, owner),
							eq(finAccounts.id, input.accountId),
							eq(finAccounts.currency, me.subject.currency),
						),
					);
				if (!acc) throw new FinanceError("invalid", "Unknown account.");
			}
			const fields = {
				kind: input.kind,
				name: input.name,
				targetCents: input.targetCents,
				...(input.targetDay !== undefined
					? { targetDay: input.targetDay }
					: {}),
				...(input.accountId !== undefined
					? { accountId: input.accountId }
					: {}),
				...(input.manualCents !== undefined
					? { manualCents: input.manualCents }
					: {}),
				...(input.activeFrom !== undefined
					? { activeFrom: input.activeFrom }
					: {}),
				...(input.priority !== undefined ? { priority: input.priority } : {}),
				...(input.note !== undefined ? { note: input.note } : {}),
				...(input.archived !== undefined ? { archived: input.archived } : {}),
			};
			let row: typeof finGoals.$inferSelect | undefined;
			if (existing)
				[row] = await db
					.update(finGoals)
					.set({ ...fields, updatedAt: new Date() })
					.where(and(eq(finGoals.owner, owner), eq(finGoals.id, existing.id)))
					.returning();
			else {
				const [{ n } = { n: 0 }] = await db
					.select({ n: sql<number>`count(*)::int` })
					.from(finGoals)
					.where(eq(finGoals.owner, owner));
				[row] = await db
					.insert(finGoals)
					.values({
						owner,
						id: input.id ?? newId("goal"),
						priority: Number(n) + 1,
						...fields,
					})
					.returning();
			}
			return done(toGoal(row as typeof finGoals.$inferSelect));
		},

		async archiveGoal(id) {
			const rows = await db
				.update(finGoals)
				.set({ archived: true, updatedAt: new Date() })
				.where(and(eq(finGoals.owner, owner), eq(finGoals.id, id)))
				.returning({ id: finGoals.id });
			if (!rows.length) throw new FinanceError("not_found", "Goal not found.");
			done(null);
		},

		async addExpected(raw) {
			const input = v.expectedInput.parse(raw);
			const id = newId("exp");
			await db.insert(finExpectedEvents).values({ owner, id, ...input });
			await matchExpected(me, now());
			const [row] = await db
				.select()
				.from(finExpectedEvents)
				.where(
					and(eq(finExpectedEvents.owner, owner), eq(finExpectedEvents.id, id)),
				);
			return done(toExpected(row as typeof finExpectedEvents.$inferSelect));
		},

		async deleteExpected(id) {
			await db.transaction(async (t) => {
				const my = inTx(me, t);
				const q = my.db;
				const [gone] = await q
					.delete(finExpectedEvents)
					.where(
						and(
							eq(finExpectedEvents.owner, owner),
							eq(finExpectedEvents.id, id),
						),
					)
					.returning({
						matchedTxId: finExpectedEvents.matchedTxId,
						setExceptional: finExpectedEvents.setExceptional,
					});
				if (!gone) throw new FinanceError("not_found", "Event not found.");
				// its match marked the line exceptional: the line is a regular one again
				if (gone.setExceptional && gone.matchedTxId)
					await q
						.update(finTransactions)
						.set({ exceptional: false, updatedAt: new Date() })
						.where(
							and(
								eq(finTransactions.owner, owner),
								eq(finTransactions.id, gone.matchedTxId),
							),
						);
			});
			done(null);
		},

		async setAccountRole(raw): Promise<AccountRow> {
			const input = v.accountRoleInput.parse(raw);
			const now = new Date();
			const row = await db.transaction(async (t) => {
				const my = inTx(me, t);
				const q = my.db;
				const [current] = await q
					.select({ id: finAccounts.id, currency: finAccounts.currency })
					.from(finAccounts)
					.where(
						and(
							eq(finAccounts.owner, owner),
							eq(finAccounts.id, input.accountId),
						),
					);
				if (!current) throw new FinanceError("not_found", "Account not found.");
				// the bank names its accounts (every sync writes it back): only a pocket derived from the
				// main account's lines takes the name the person gives
				const derived = isDerivedPocket(current);
				if (input.name !== undefined && !derived)
					throw new FinanceError(
						"invalid",
						"Only a pocket found in the main account's lines can be renamed: the bank names the others.",
					);
				if (derived && input.role === "main")
					throw new FinanceError(
						"invalid",
						"A pocket cannot be the main account: the pay lands on the bank account.",
					);
				if (input.role === "main" && current.currency !== me.subject.currency)
					throw new FinanceError(
						"invalid",
						"The main account is one in your own currency.",
					);
				if (input.role === "main")
					await q
						.update(finAccounts)
						.set({ role: "other", updatedAt: now })
						.where(
							and(
								eq(finAccounts.owner, owner),
								eq(finAccounts.role, "main"),
								ne(finAccounts.id, input.accountId),
							),
						);
				const [updated] = await q
					.update(finAccounts)
					.set({
						role: input.role,
						...(input.name !== undefined ? { name: input.name } : {}),
						updatedAt: now,
					})
					.where(
						and(
							eq(finAccounts.owner, owner),
							eq(finAccounts.id, input.accountId),
						),
					)
					.returning();
				if (!updated) throw new FinanceError("not_found", "Account not found.");
				// a goal is in their currency: an account in another one funds none
				if (updated.currency === me.subject.currency)
					await linkGoalsToPockets(my, [
						{ id: updated.id, role: updated.role },
					]);
				// the main account's moves with this pocket count by its new role
				await syncPockets(my, dayIn(me.timeZone, now));
				// a new name can bring it moves (and a balance) another pocket held until now
				const [fresh] = await q
					.select()
					.from(finAccounts)
					.where(
						and(eq(finAccounts.owner, owner), eq(finAccounts.id, updated.id)),
					);
				return fresh ?? updated;
			});
			return done(toAccountRow(row));
		},

		async updateSettings(raw) {
			const patch = v.settingsPatch.parse(raw ?? {});
			// a day of the month is a pay that comes once a month, unless they say how it comes
			if (patch.payday?.rule !== undefined) patch.payday.rhythm ??= null;
			await snap(); // seeds when needed
			const next = await db.transaction(async (t) => {
				const my = inTx(me, t);
				const q = my.db;
				const current = await loadSettings(my);
				const next = v.settingsSchema.parse(
					deepMerge(current, patch),
				) as Settings;
				// a pay every two weeks is half of one a month: what tells it from a refund follows
				const { minSalaryCents, rhythm } = next.payday;
				if (
					minSalaryCents === current.payday.minSalaryCents &&
					!isDeepStrictEqual(rhythm ?? null, current.payday.rhythm ?? null)
				) {
					const s = await loadSnapshot(my, { now: now() });
					next.payday.minSalaryCents = minSalaryOf(
						engine.planFor(s, engine.monthOf(s, s.today).month)
							.expectedNetCents || null,
						rhythm,
						me.subject.currency,
					);
				}
				await q
					.update(finSettings)
					.set({ value: next, updatedAt: new Date() })
					.where(eq(finSettings.owner, owner));
				// the flags follow the new settings in the same transaction: never half reflagged
				if (patch.payday || patch.loan || patch.rules)
					await reflag(my, dayIn(me.timeZone, now()));
				return next;
			});
			return done(next);
		},

		async answerReview(raw) {
			const input = v.reviewAnswerInput.parse(raw);
			await db
				.insert(finReviewAnswers)
				.values({ owner, ...input })
				.onConflictDoUpdate({
					target: [
						finReviewAnswers.owner,
						finReviewAnswers.month,
						finReviewAnswers.envelope,
					],
					set: { worthIt: input.worthIt, answeredAt: new Date() },
				});
			done(null);
		},

		async dismissNudge(key) {
			const k = v.keyInput.parse({ key }).key;
			await db
				.insert(finNudgeLog)
				.values({ owner, key: k, dismissedAt: new Date() })
				.onConflictDoUpdate({
					target: [finNudgeLog.owner, finNudgeLog.key],
					set: { dismissedAt: new Date() },
				});
			done(null);
		},

		async syncNow(opts) {
			if ((await providerKindFor(me)) === "none")
				throw new FinanceError("bank", bankMessage("none"));
			if (opts?.attended) {
				// a button press is an attended access the bank does not count, but not a free loop
				const every = deps.attendedEveryMs ?? ATTENDED_EVERY_MS;
				const [last] = await db
					.select({ at: finSyncRuns.startedAt })
					.from(finSyncRuns)
					.where(
						and(eq(finSyncRuns.owner, owner), eq(finSyncRuns.mode, "attended")),
					)
					.orderBy(desc(finSyncRuns.startedAt))
					.limit(1);
				const wait = last ? last.at.getTime() + every - now().getTime() : 0;
				if (wait > 0)
					throw new FinanceError(
						"rate_limited",
						`Synced less than ${Math.round(every / 60_000)} minutes ago. Try again in ${Math.ceil(wait / 1000)} seconds.`,
					);
			}
			const r = await service.syncAs(
				opts?.attended ? "attended" : "unattended",
				opts?.attended,
			);
			if (!r.ok) throw new FinanceError("bank", bankMessage(r.code));
			return { added: r.added, updated: r.updated, lastSyncAt: r.lastSyncAt };
		},

		async syncAs(mode, psu) {
			const r = await runSync(me, { mode, psu, now: now() });
			invalidateSnapshot(owner);
			if (r.ok) await afterSync(me, { engine, send, now });
			return r;
		},
	};
	return service;
}
