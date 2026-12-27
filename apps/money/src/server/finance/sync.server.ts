// Bank sync of one person: provider -> accounts, balances, transactions (stable ids), categories, daily
// balances, expected events, and a fin_sync_runs row. Every bank call happens first; the writes then go
// in one short transaction. A failure is recorded (freshness) and returned, never thrown.
//
// Window: the first run of an owner (or a backfill right after consent) takes the whole history (Enable
// Banking strategy "longest"); later runs take the last 14 days and everything still pending. Pending
// lines of the window that the bank no longer returns are deleted (they became booked lines, or vanished).

import { randomUUID } from "node:crypto";

import { addDays, dayIn } from "@lifewright/app/dates";
import { and, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";

import {
	type CategoryCode,
	type CategoryOverrides,
	categorize,
	internalAfterDecision,
	isInternalCategory,
	type Learned,
} from "#/bank/categorize";
import { canSyncNow } from "#/bank/enable-banking";
import { merchantKey } from "#/bank/merchant";
import { isDerivedPocket } from "#/bank/pockets";
import type { BankProvider } from "#/bank/provider";
import {
	type BankAccount,
	BankError,
	type BankErrorCode,
	type BankTransaction,
	type PsuContext,
} from "#/bank/types";
import { WRITTEN_ACCOUNT } from "#/bank/written";
import {
	finAccounts,
	finDailyBalances,
	finExpectedEvents,
	finLeases,
	finMerchantRules,
	finSettings,
	finSyncRuns,
	finTransactions,
} from "#/db/schema";
import type { AccountRole, Settings } from "#/finance/contract";
import { matchesLoan } from "#/finance/engine";
import { ctxOf } from "#/finance/engine/context";
import { matchesLoanReceived } from "#/finance/engine/ledger";
import { detectSalary } from "#/finance/engine/months";

import {
	markConsentExpired,
	providerFor,
	providerKindFor,
} from "./bank.server";
import { type Db, inTx, type Me } from "./me";
import { syncPockets } from "./pockets.server";
import {
	adoptPay,
	ensureSeeded,
	linkGoalsToPockets,
	startTrajectory,
} from "./seed.server";
import { loadSnapshot } from "./snapshot.server";
import { norm } from "./util";

export type SyncMode = "unattended" | "attended" | "backfill";

export type SyncOptions = {
	mode: SyncMode;
	/** attended: the PSU headers of the person in front of the app */
	psu?: PsuContext;
	now?: Date;
	/** tests: a ready provider */
	provider?: BankProvider;
};

export type SyncResult =
	| {
			ok: true;
			added: number;
			updated: number;
			lastSyncAt: string;
			firstRun: boolean;
			seeded: boolean;
	  }
	| {
			ok: false;
			skipped?: "busy" | "budget";
			code: BankErrorCode | "internal" | "busy" | "none";
			message: string;
	  };

const HOLDER = randomUUID();
const LEASE_MS = 10 * 60_000;
const RECENT_DAYS = 14;
const CHUNK = 250;

// ---------------------------------------------------------------- classification

export type Classified = {
	category: CategoryCode;
	confidence: number;
	/** the bank's internal flag, or what the person's own rule says (internalAfterDecision) */
	internalTransfer: boolean;
	isSalary: boolean;
	isDebtRepayment: boolean;
};

/** Category (the person's rules first), salary and loan repayment, from the settings. */
export function classify(
	tx: Pick<
		BankTransaction,
		| "description"
		| "amountCents"
		| "internalTransfer"
		| "merchant"
		| "counterparty"
		| "mcc"
	> &
		Partial<Pick<BankTransaction, "accountId">>,
	overrides: CategoryOverrides,
	settings: Settings | null,
	learned: Learned = {},
): Classified {
	const c = categorize(tx, overrides, learned);
	let category = c.category;
	let confidence = c.confidence;
	const userRule = c.reason.startsWith("override:");
	// their rule on the merchant decides whether the line is internal (internalAfterDecision)
	const internal = internalAfterDecision(
		tx.internalTransfer,
		category,
		userRule,
	);

	// what the lender sends or gets back is the loan, whatever the words: "To Sam" says nothing
	// and zakat is a gift like another for who does not follow it
	if (category === "ZAKAT" && !userRule && !settings?.rules.zakat)
		category = "DONATIONS";
	const lent =
		!internal && !!settings && !tx.mcc && matchesLoanReceived(tx, settings);
	if (lent && !userRule) {
		category = "DEBT";
		confidence = Math.max(confidence, 0.95);
	}
	const isSalary =
		!!settings &&
		!internal &&
		detectSalary(
			{ ...tx, category, internalTransfer: internal, isSalary: false },
			settings,
		);

	// The loan: an outgoing transfer (never a card payment, which carries an MCC) whose text names one
	// of its matchers as a whole word (the engine's rule). A DEBT category alone is not enough: "LOAN
	// REPAYMENT CENTRE LTD" hits the categoriser's keyword but repays nobody in particular.
	// Their own rule "this merchant is DEBT" counts too, as categorize does for one line.
	const isDebtRepayment =
		!internal &&
		tx.amountCents < 0 &&
		((userRule && category === "DEBT") ||
			(!tx.mcc && !!settings && matchesLoan(tx, settings)));
	if (!userRule) {
		if (isDebtRepayment) {
			category = "DEBT";
			confidence = Math.max(confidence, 0.95);
		} else if (category === "DEBT" && tx.mcc) {
			// a card payment the keyword put in DEBT: what its merchant code says, and to the review queue
			const byMcc = categorize(
				{ ...tx, description: "", merchant: "", counterparty: null },
				{},
			);
			category = byMcc.category === "DEBT" ? "OTHER" : byMcc.category;
			confidence = Math.min(byMcc.confidence, 0.4);
		}
	}
	return {
		category,
		confidence,
		internalTransfer: internalAfterDecision(
			tx.internalTransfer,
			category,
			userRule,
		),
		isSalary,
		isDebtRepayment,
	};
}

export async function settingsOf({
	db,
	owner,
}: Pick<Me, "db" | "owner">): Promise<Settings | null> {
	const [row] = await db
		.select({ value: finSettings.value })
		.from(finSettings)
		.where(eq(finSettings.owner, owner));
	return (row?.value as Settings | undefined) ?? null;
}

/** The person's own rules, by merchant. */
export async function overridesOf(
	{ db, owner }: Pick<Me, "db" | "owner">,
	source: "person" | "assistant" = "person",
): Promise<CategoryOverrides> {
	const rows = await db
		.select()
		.from(finMerchantRules)
		.where(
			and(
				eq(finMerchantRules.owner, owner),
				eq(finMerchantRules.source, source),
			),
		);
	return Object.fromEntries(
		rows.map((r) => [r.merchantKey, r.category as CategoryCode]),
	);
}

/** What the assistant said of the shops, for the lines of a bank: whether a move is between their own
 * accounts stays what the bank says. */
export async function learnedOf(
	me: Pick<Me, "db" | "owner">,
): Promise<Learned> {
	const said = await overridesOf(me, "assistant");
	return {
		said: Object.fromEntries(
			Object.entries(said).filter(([, c]) => !isInternalCategory(c)),
		),
	};
}

/** Salary and loan flags again, after the payday or the loan changed in the settings. */
export async function reflag(me: Me, today: string) {
	const { db, owner } = me;
	const settings = await settingsOf(me);
	const overrides = await overridesOf(me);
	const learned = await learnedOf(me);
	// the only categories the settings decide: the loan's, and zakat or a gift
	const bySettings = new Set(["DEBT", "ZAKAT", "DONATIONS"]);
	const rows = await db
		.select()
		.from(finTransactions)
		.where(eq(finTransactions.owner, owner));
	for (const r of rows) {
		if (isDerivedPocket({ id: r.accountId })) continue;
		const c = classify(
			{ ...r, mcc: r.mcc ?? undefined },
			overrides,
			settings,
			learned,
		);
		const set: Partial<typeof finTransactions.$inferInsert> = {};
		if (c.isSalary !== r.isSalary) set.isSalary = c.isSalary;
		if (!r.debtUserSet && c.isDebtRepayment !== r.isDebtRepayment)
			set.isDebtRepayment = c.isDebtRepayment;
		if (
			!r.userCategorized &&
			c.category !== r.category &&
			(bySettings.has(c.category) || bySettings.has(r.category))
		) {
			set.category = c.category;
			set.confidence = c.confidence;
		}
		if (Object.keys(set).length)
			await db
				.update(finTransactions)
				.set({ ...set, updatedAt: new Date() })
				.where(
					and(eq(finTransactions.owner, owner), eq(finTransactions.id, r.id)),
				);
	}
	// a pocket move counts by the role of its pocket, which classify does not know
	await syncPockets(me, today);
}

/** What a new account is for, from its type and name. */
export function inferRole(
	acc: Pick<BankAccount, "name" | "type">,
	hasMain: boolean,
): AccountRole {
	const n = norm(acc.name);
	if (/\b(project|projet|wedding|mariage|house|home|deposit)\b/.test(n))
		return "project";
	if (/\bzakat\b/.test(n)) return "zakat";
	if (/\b(tax|taxes|impots?|steuern?)\b/.test(n)) return "tax";
	if (
		/\b(travel|trip|holidays?|vacation|voyages?|vacances|urlaub|viajes?)\b/.test(
			n,
		)
	)
		return "travel";
	if (/\b(purchases?|shopping|achats?)\b/.test(n)) return "purchases";
	if (
		/\b(savings?|rainy day|emergency|safety|vault|epargne|coffre|securite|sparen|ahorros?)\b/.test(
			n,
		)
	)
		return "emergency";
	if (acc.type === "current" && !hasMain) return "main";
	return "other";
}

// ---------------------------------------------------------------- leases

async function acquireLease(db: Db, owner: string, name: string, ms: number) {
	const until = new Date(Date.now() + ms);
	const rows = await db
		.insert(finLeases)
		.values({ owner, name, holder: HOLDER, until })
		.onConflictDoUpdate({
			target: [finLeases.owner, finLeases.name],
			set: { holder: HOLDER, until },
			setWhere: sql`${finLeases.until} < now() OR ${finLeases.holder} = ${HOLDER}`,
		})
		.returning({ holder: finLeases.holder });
	return rows.length > 0;
}

/** Pushes our lease forward while a run lasts (a long backfill with retries can outlive LEASE_MS).
 * Only our own lease is extended; returns the stop function. */
function keepLease(db: Db, owner: string, name: string, ms: number) {
	const timer = setInterval(
		() => {
			db.update(finLeases)
				.set({ until: new Date(Date.now() + ms) })
				.where(
					and(
						eq(finLeases.owner, owner),
						eq(finLeases.name, name),
						eq(finLeases.holder, HOLDER),
					),
				)
				.catch((err) =>
					console.error(`[sync] ${owner}: lease renewal failed`, err),
				);
		},
		Math.max(1_000, Math.floor(ms / 3)),
	);
	timer.unref?.();
	return () => clearInterval(timer);
}

async function releaseLease(db: Db, owner: string, name: string) {
	await db
		.delete(finLeases)
		.where(
			and(
				eq(finLeases.owner, owner),
				eq(finLeases.name, name),
				eq(finLeases.holder, HOLDER),
			),
		);
}

// ---------------------------------------------------------------- runs

/** Unattended runs of the last 24 h, for the PSD2 budget. */
export async function unattendedRunsSince(
	{ db, owner }: Pick<Me, "db" | "owner">,
	since: Date,
) {
	const rows = await db
		.select({ at: finSyncRuns.startedAt })
		.from(finSyncRuns)
		.where(
			and(
				eq(finSyncRuns.owner, owner),
				eq(finSyncRuns.mode, "unattended"),
				gte(finSyncRuns.startedAt, since),
			),
		);
	return rows.map((r) => r.at);
}

export async function lastRun({ db, owner }: Pick<Me, "db" | "owner">) {
	const [row] = await db
		.select()
		.from(finSyncRuns)
		.where(eq(finSyncRuns.owner, owner))
		.orderBy(desc(finSyncRuns.startedAt))
		.limit(1);
	return row ?? null;
}

export async function lastOkSyncAt({
	db,
	owner,
}: Pick<Me, "db" | "owner">): Promise<Date | null> {
	const [row] = await db
		.select({ at: finSyncRuns.finishedAt })
		.from(finSyncRuns)
		.where(and(eq(finSyncRuns.owner, owner), eq(finSyncRuns.ok, true)))
		.orderBy(desc(finSyncRuns.finishedAt))
		.limit(1);
	return row?.at ?? null;
}

// ---------------------------------------------------------------- sync

const G = globalThis as typeof globalThis & {
	__moneySyncs?: Map<string, Promise<SyncResult>>;
};
G.__moneySyncs ??= new Map();
const inflight = G.__moneySyncs;

/** Syncs one person. Concurrent calls in this process share one run; another instance's run is "busy". */
export function runSync(me: Me, opts: SyncOptions): Promise<SyncResult> {
	const running = inflight.get(me.owner);
	if (running) return running;
	const p = doSync(me, opts).finally(() => inflight.delete(me.owner));
	inflight.set(me.owner, p);
	return p;
}

type Fetched = {
	account: BankAccount;
	booked: number | null;
	available: number | null;
	asOf: string | null;
	txs: BankTransaction[];
};

async function doSync(me: Me, opts: SyncOptions): Promise<SyncResult> {
	const { db, owner } = me;
	const now = opts.now ?? new Date();
	const today = dayIn(me.timeZone, now);
	const kind = opts.provider?.id ?? (await providerKindFor(me));
	if (kind === "none")
		return { ok: false, code: "none", message: "No bank is connected here." };

	if (opts.mode === "unattended" && kind === "enablebanking") {
		const recent = await unattendedRunsSince(
			me,
			new Date(now.getTime() - 86_400_000),
		);
		if (!canSyncNow(recent, now))
			return {
				ok: false,
				skipped: "budget",
				code: "rate_limited",
				message: "Four unattended syncs in the last 24 hours: waiting.",
			};
	}
	if (!(await acquireLease(db, owner, "sync", LEASE_MS)))
		return {
			ok: false,
			skipped: "busy",
			code: "busy",
			message: "A sync is already running.",
		};

	const [run] = await db
		.insert(finSyncRuns)
		.values({ owner, provider: kind, mode: opts.mode, startedAt: now })
		.returning({ id: finSyncRuns.id });
	const runId = run?.id as number;
	const stopLease = keepLease(db, owner, "sync", LEASE_MS);

	try {
		// inside the run: keys that are missing are a failed sync, said to the person and not asked again
		// at every pass
		const provider =
			opts.provider ??
			(await providerFor(me, { now: () => opts.now ?? new Date() }));
		const [anyTx] = await db
			.select({ id: finTransactions.id })
			.from(finTransactions)
			.where(
				and(
					eq(finTransactions.owner, owner),
					// what they wrote before the bank came is not its history
					ne(finTransactions.accountId, WRITTEN_ACCOUNT),
				),
			)
			.limit(1);
		const firstRun = !anyTx;
		const long = firstRun || opts.mode === "backfill";

		// window
		let from = addDays(today, -RECENT_DAYS);
		if (long) from = addDays(today, provider.id === "mock" ? -3650 : -730);
		else {
			const [oldestPending] = await db
				.select({ day: finTransactions.bookingDate })
				.from(finTransactions)
				.where(
					and(
						eq(finTransactions.owner, owner),
						eq(finTransactions.status, "pending"),
					),
				)
				.orderBy(finTransactions.bookingDate)
				.limit(1);
			if (oldestPending && oldestPending.day < from) from = oldestPending.day;
		}

		// 1. the bank (no database writes yet)
		const fetched: Fetched[] = [];
		for (const account of await provider.listAccounts()) {
			const balances = await provider.getBalances(account.id, {
				psu: opts.psu,
			});
			const range: Parameters<BankProvider["getTransactions"]>[1] & {
				strategy?: "default" | "longest";
			} = { from, to: today, psu: opts.psu };
			if (long && provider.id === "enablebanking") range.strategy = "longest";
			const txs = await provider.getTransactions(account.id, range);
			const booked = balances.find((b) => b.kind === "booked");
			const available = balances.find((b) => b.kind === "available");
			const said = booked ?? available;
			fetched.push({
				// the balance says the currency of an account the bank gives none for
				account: { ...account, currency: said?.currency ?? account.currency },
				booked: booked?.amountCents ?? null,
				available: available?.amountCents ?? null,
				asOf: said?.asOf?.slice(0, 10) ?? null,
				txs,
			});
		}

		// 2. the writes
		const result = await db.transaction(async (tx) => {
			const my = inTx(me, tx);
			const q = my.db;
			await writeAccounts(q, owner, fetched, me.subject.currency);
			const seeded = await ensureSeeded(my, today);
			const settings = await settingsOf(my);
			const overrides = await overridesOf(my);
			const learned = await learnedOf(my);

			// goals of the defaults (or written before the pockets existed) find their pocket
			const all = await q
				.select({ id: finAccounts.id, role: finAccounts.role })
				.from(finAccounts)
				.where(
					and(
						eq(finAccounts.owner, owner),
						eq(finAccounts.currency, me.subject.currency),
					),
				);
			await linkGoalsToPockets(my, all);
			let addedTx = 0;
			let updatedTx = 0;
			for (const f of fetched) {
				const r = await writeTransactions(
					q,
					owner,
					f,
					from,
					overrides,
					settings,
					learned,
				);
				addedTx += r.added;
				updatedTx += r.updated;
				await rebuildBalances(q, owner, f, long ? null : from, today);
			}
			// Revolut Pockets seen on the main account become accounts, and their moves count by role
			await syncPockets(my, today);
			return { added: addedTx, updated: updatedTx, seeded };
		});
		// what reads the lines through the engine comes once the sync is committed, each in its own
		// transaction: an engine bug must never roll back the lines and balances just written
		try {
			await db.transaction(async (tx) => {
				const my = inTx(me, tx);
				if (await adoptPay(my, today)) await reflag(my, today);
				await startTrajectory(my, now);
			});
		} catch (err) {
			console.error(
				`[sync] ${owner}: starting values failed: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		try {
			await matchExpected(me, now);
		} catch (err) {
			console.error(
				`[sync] ${owner}: matching expected one-offs failed: ${err instanceof Error ? err.message : String(err)}`,
			);
		}

		const finished = new Date();
		await db
			.update(finSyncRuns)
			.set({
				finishedAt: finished,
				ok: true,
				added: result.added,
				updated: result.updated,
			})
			.where(eq(finSyncRuns.id, runId));
		return {
			ok: true,
			added: result.added,
			updated: result.updated,
			lastSyncAt: finished.toISOString(),
			firstRun,
			seeded: result.seeded,
		};
	} catch (err) {
		const code: BankErrorCode | "internal" =
			err instanceof BankError ? err.code : "internal";
		const message = err instanceof Error ? err.message : String(err);
		console.error(`[sync] ${owner}: ${code}: ${message}`);
		if (code === "consent_expired")
			await markConsentExpired(me).catch(() => {});
		await db
			.update(finSyncRuns)
			.set({
				finishedAt: new Date(),
				ok: false,
				errorCode: code,
				errorMessage: message.slice(0, 500),
			})
			.where(eq(finSyncRuns.id, runId))
			.catch(() => {});
		return { ok: false, code, message };
	} finally {
		stopLease();
		await releaseLease(db, owner, "sync").catch(() => {});
	}
}

/** Upserts accounts and their balance; new ones get a role. Returns the ids created. */
async function writeAccounts(
	db: Db,
	owner: string,
	fetched: Fetched[],
	currency: string,
): Promise<string[]> {
	const existing = await db
		.select({ id: finAccounts.id, role: finAccounts.role })
		.from(finAccounts)
		.where(eq(finAccounts.owner, owner));
	const known = new Set(existing.map((e) => e.id));
	let hasMain = existing.some((e) => e.role === "main");
	const created: string[] = [];
	const now = new Date();
	// current accounts first, so the main one is the first current account
	const ordered = [...fetched].sort(
		(a, b) =>
			Number(b.account.type === "current") -
			Number(a.account.type === "current"),
	);
	for (const f of ordered) {
		const a = f.account;
		const isNew = !known.has(a.id);
		// the main account is one in the person's own currency
		const role = isNew
			? inferRole(a, hasMain || a.currency !== currency)
			: undefined;
		if (role === "main") hasMain = true;
		await db
			.insert(finAccounts)
			.values({
				owner,
				id: a.id,
				provider: a.provider,
				name: a.name,
				iban: a.iban,
				currency: a.currency,
				type: a.type,
				role: role ?? "other",
				balanceCents: f.booked ?? f.available ?? 0,
				availableCents: f.available,
				balanceAsOf: f.asOf,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [finAccounts.owner, finAccounts.id],
				set: {
					provider: a.provider,
					name: a.name,
					iban: a.iban,
					currency: a.currency,
					type: a.type,
					balanceCents: f.booked ?? f.available ?? 0,
					availableCents: f.available,
					balanceAsOf: f.asOf,
					updatedAt: now,
				},
			});
		if (isNew) created.push(a.id);
	}
	return created;
}

async function writeTransactions(
	db: Db,
	owner: string,
	f: Fetched,
	from: string,
	overrides: CategoryOverrides,
	settings: Settings | null,
	learned: Learned,
): Promise<{ added: number; updated: number }> {
	const byId = new Map<string, BankTransaction>();
	for (const t of f.txs) byId.set(t.id, t);
	const txs = [...byId.values()];

	const before = new Map(
		(
			await db
				.select({
					id: finTransactions.id,
					status: finTransactions.status,
					amountCents: finTransactions.amountCents,
					bookingDate: finTransactions.bookingDate,
				})
				.from(finTransactions)
				.where(
					and(
						eq(finTransactions.owner, owner),
						eq(finTransactions.accountId, f.account.id),
						gte(finTransactions.bookingDate, from),
					),
				)
		).map((r) => [r.id, r]),
	);

	let added = 0;
	let updated = 0;
	const now = new Date();
	const rows = txs.map((t) => {
		const prev = before.get(t.id);
		if (!prev) added++;
		else if (
			prev.status !== t.status ||
			prev.amountCents !== t.amountCents ||
			prev.bookingDate !== t.bookingDate
		)
			updated++;
		const c = classify(t, overrides, settings, learned);
		return {
			owner,
			id: t.id,
			accountId: f.account.id,
			bookingDate: t.bookingDate,
			valueDate: t.valueDate || t.bookingDate,
			amountCents: t.amountCents,
			currency: t.currency,
			description: t.description,
			counterparty: t.counterparty,
			merchant: t.merchant,
			merchantKey: merchantKey(t.merchant),
			mcc: t.mcc ?? null,
			status: t.status,
			internalTransfer: c.internalTransfer,
			category: c.category,
			confidence: c.confidence,
			isSalary: c.isSalary,
			isDebtRepayment: c.isDebtRepayment,
			updatedAt: now,
		};
	});

	for (let i = 0; i < rows.length; i += CHUNK)
		await db
			.insert(finTransactions)
			.values(rows.slice(i, i + CHUNK))
			.onConflictDoUpdate({
				target: [finTransactions.owner, finTransactions.id],
				set: {
					accountId: sql.raw("excluded.account_id"),
					bookingDate: sql.raw("excluded.booking_date"),
					valueDate: sql.raw("excluded.value_date"),
					amountCents: sql.raw("excluded.amount_cents"),
					currency: sql.raw("excluded.currency"),
					description: sql.raw("excluded.description"),
					counterparty: sql.raw("excluded.counterparty"),
					merchant: sql.raw("excluded.merchant"),
					merchantKey: sql.raw("excluded.merchant_key"),
					mcc: sql.raw("excluded.mcc"),
					status: sql.raw("excluded.status"),
					// a line the person filed themselves: its category says whether it is internal (internalAfterDecision)
					internalTransfer: sql.raw(
						"CASE WHEN fin_transactions.user_categorized THEN fin_transactions.category IN ('TRANSFER', 'SAVINGS') ELSE excluded.internal_transfer END",
					),
					category: sql.raw(
						"CASE WHEN fin_transactions.user_categorized THEN fin_transactions.category ELSE excluded.category END",
					),
					confidence: sql.raw(
						"CASE WHEN fin_transactions.user_categorized THEN fin_transactions.confidence ELSE excluded.confidence END",
					),
					isSalary: sql.raw("excluded.is_salary"),
					isDebtRepayment: sql.raw(
						"CASE WHEN fin_transactions.debt_user_set THEN fin_transactions.is_debt_repayment ELSE excluded.is_debt_repayment END",
					),
					updatedAt: sql.raw("excluded.updated_at"),
				},
			});

	// pending lines of the window the bank no longer returns
	const stale = [...before.values()]
		.filter((r) => r.status === "pending" && !byId.has(r.id))
		.map((r) => r.id);
	if (stale.length)
		await db
			.delete(finTransactions)
			.where(
				and(
					eq(finTransactions.owner, owner),
					inArray(finTransactions.id, stale),
				),
			);
	return { added, updated };
}

/**
 * End of day balances from today's booked balance walking back through booked lines. `from` null: the
 * whole history (the day before the first line onwards); else from that day.
 */
async function rebuildBalances(
	db: Db,
	owner: string,
	f: Fetched,
	from: string | null,
	today: string,
) {
	if (f.booked === null) return;
	const sums = await db
		.select({
			day: finTransactions.bookingDate,
			sum: sql<number>`sum(${finTransactions.amountCents})::float8`,
		})
		.from(finTransactions)
		.where(
			and(
				eq(finTransactions.owner, owner),
				eq(finTransactions.accountId, f.account.id),
				eq(finTransactions.status, "booked"),
				eq(finTransactions.currency, f.account.currency),
				...(from ? [gte(finTransactions.bookingDate, from)] : []),
			),
		)
		.groupBy(finTransactions.bookingDate);
	const byDay = new Map(sums.map((s) => [s.day, Number(s.sum)]));
	const first =
		from ??
		(sums.length
			? addDays(sums.map((s) => s.day).sort()[0] as string, -1)
			: today);
	const rows: {
		owner: string;
		accountId: string;
		day: string;
		amountCents: number;
	}[] = [];
	let bal = f.booked;
	for (let d = today; d >= first; d = addDays(d, -1)) {
		rows.push({ owner, accountId: f.account.id, day: d, amountCents: bal });
		bal -= byDay.get(d) ?? 0;
	}
	for (let i = 0; i < rows.length; i += 500)
		await db
			.insert(finDailyBalances)
			.values(rows.slice(i, i + 500))
			.onConflictDoUpdate({
				target: [
					finDailyBalances.owner,
					finDailyBalances.accountId,
					finDailyBalances.day,
				],
				set: { amountCents: sql.raw("excluded.amount_cents") },
			});
}

/**
 * Persists the new matches of the open expected one-offs: the engine's one rule (ledger.ts
 * matchExpected: never an event dated more than 3 days ahead, a recurring charge or an internal transfer,
 * the amount within 30 %, a line used once), on the owner's snapshot read in `db`. A booked line only (a
 * pending one changes id). A whole line matched to an exceptional event is marked exceptional, and the
 * event remembers it did (set_exceptional) so deleting it puts the line back; a line the person marked themselves,
 * or a pay that holds the event (only its excess is the event), is left as it is.
 */
export async function matchExpected(
	me: Me,
	now: Date = new Date(),
): Promise<number> {
	// one owner's matches one at a time (a sync and an added expected one-off never race on one line):
	// the owner's transaction-scoped advisory lock, the first statement, then the snapshot read under it
	return me.db.transaction(async (t) => {
		const my = inTx(me, t);
		await my.db.execute(
			sql`select pg_advisory_xact_lock(hashtext(${me.owner}))`,
		);
		return matchLocked(my, now);
	});
}

async function matchLocked(me: Me, now: Date): Promise<number> {
	const { db, owner } = me;
	const [open] = await db
		.select({ id: finExpectedEvents.id })
		.from(finExpectedEvents)
		.where(
			and(
				eq(finExpectedEvents.owner, owner),
				isNull(finExpectedEvents.matchedTxId),
			),
		)
		.limit(1);
	if (!open) return 0;
	const s = await loadSnapshot(me, { now });
	const byId = new Map(s.transactions.map((t) => [t.id, t]));
	let matched = 0;
	for (const [txId, m] of ctxOf(s).ledger.matches) {
		const tx = byId.get(txId);
		if (m.event.matchedTxId || !tx || tx.status !== "booked") continue;
		const mark = m.event.exceptional && !m.insidePay && !tx.exceptional;
		const done = await db
			.update(finExpectedEvents)
			.set({ matchedTxId: txId, setExceptional: mark })
			.where(
				and(
					eq(finExpectedEvents.owner, owner),
					eq(finExpectedEvents.id, m.event.id),
					isNull(finExpectedEvents.matchedTxId),
				),
			)
			.returning({ id: finExpectedEvents.id });
		if (!done.length) continue;
		matched++;
		if (mark)
			await db
				.update(finTransactions)
				.set({ exceptional: true, updatedAt: new Date() })
				.where(
					and(eq(finTransactions.owner, owner), eq(finTransactions.id, txId)),
				);
	}
	return matched;
}
