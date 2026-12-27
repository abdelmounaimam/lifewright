// The lines that come from no bank: written in the app or by the assistant, one by one or from a file the
// bank let the person download. They are rows of fin_transactions like the bank's (src/bank/written.ts), so
// every screen, total and search reads them; here is what only they allow: to be changed and removed.

import { createHash } from "node:crypto";

import { dayIn, daysBetween } from "@lifewright/app/dates";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
	categorize,
	type CategoryCode,
	isInternalCategory,
	type Learned,
} from "#/bank/categorize";
import { cleanMerchant, isRefund, merchantKey } from "#/bank/merchant";
import { isDerivedPocket } from "#/bank/pockets";
import {
	FILE_PREFIX,
	HAND_PREFIX,
	isPaidInCash,
	isWritten,
	WRITTEN_ACCOUNT,
	WRITTEN_CASH,
} from "#/bank/written";
import {
	finExpectedEvents,
	finManualEntries,
	finMerchantRules,
	finTransactions,
} from "#/db/schema";
import type {
	EditLineInput,
	EnvelopeId,
	ImportInput,
	ImportResult,
	ManualEntry,
	SimilarLine,
	SortedBy,
	SortedShop,
} from "#/finance/contract";
import { lastBalance } from "#/finance/engine/balance";
import { envelopeOf } from "#/finance/envelopes";

import { sayBalance } from "./balance.server";
import { FinanceError } from "./errors";
import { inTx, type Me } from "./me";
import { adoptPay } from "./seed.server";
import { loadSnapshot } from "./snapshot.server";
import {
	classify,
	matchExpected,
	overridesOf,
	reflag,
	settingsOf,
} from "./sync.server";
import { categoriesOf, newId, norm } from "./util";

type NewRow = typeof finTransactions.$inferInsert;
type Row = typeof finTransactions.$inferSelect;

/** One line as it is told: signed, in the person's currency. */
interface Told {
	id: string;
	day: string;
	amountCents: number;
	label: string;
	/** what the person said it is */
	category?: CategoryCode | null;
	/** what their assistant says it is, reading a file */
	proposed?: CategoryCode | null;
	envelope?: EnvelopeId | null;
	/** paid with cash taken out before */
	fromCash?: boolean;
	note?: string | null;
}

/** Money put aside, in a person's own words: not spent. */
const SAVED =
	/\b(savings?|epargne|livret|erspartes|sparen|ahorros?|risparmi)\b/;

type Paid = NonNullable<Learned["paid"]>;

/** Money sent to people, or moved, is not a shop that pays back. */
const NOT_A_SHOP: ReadonlySet<string> = new Set([
	"FAMILY",
	"DEBT",
	"SAVINGS",
	"TRANSFER",
	"INCOME",
	"CASH",
	"OTHER",
]);

function addPaid(
	paid: Paid,
	r: Pick<NewRow, "merchantKey" | "amountCents" | "category">,
) {
	if (r.amountCents >= 0 || NOT_A_SHOP.has(r.category) || !r.merchantKey)
		return;
	const cents = (paid[r.merchantKey]?.cents ?? 0) - r.amountCents;
	paid[r.merchantKey] = { category: r.category as CategoryCode, cents };
}

/** Every shop they paid, and how much. */
async function shopsPaid({ db, owner }: Me): Promise<Paid> {
	const paid: Paid = {};
	const rows = await db
		.select({
			merchantKey: finTransactions.merchantKey,
			amountCents: finTransactions.amountCents,
			category: finTransactions.category,
		})
		.from(finTransactions)
		.where(eq(finTransactions.owner, owner))
		.orderBy(finTransactions.bookingDate);
	for (const r of rows) addPaid(paid, r);
	return paid;
}

const BY: [string, SortedBy][] = [
	["override:", "person"],
	["said:", "remembered"],
	["refund:", "guess"],
	["keyword:", "guess"],
];

/** What turns told lines into rows: the person's rules, what is remembered and the settings, read once.
 * What is paid must be made before what is paid back. */
async function rowMaker(me: Me) {
	const settings = await settingsOf(me);
	const overrides = await overridesOf(me);
	const learned = {
		said: await overridesOf(me, "assistant"),
		paid: await shopsPaid(me),
	};
	return (l: Told): NewRow & { by: SortedBy } => {
		const merchant = cleanMerchant(l.label);
		const line = {
			description: l.label,
			merchant,
			counterparty: null,
			amountCents: l.amountCents,
			internalTransfer: false,
			accountId: WRITTEN_ACCOUNT,
		};
		const found = classify(line, overrides, settings, learned);
		const { reason } = categorize(line, overrides, learned);
		// what the app would only guess at, but the words say
		if (found.confidence < 0.5 && SAVED.test(norm(l.label))) {
			found.category = "SAVINGS";
			found.confidence = 0.8;
		}
		// money in is money in, unless it is known to be something else (a refund, a gift from the lender)
		if (
			l.amountCents > 0 &&
			found.category === "OTHER" &&
			reason !== "refund"
		) {
			found.category = "INCOME";
			found.confidence = 1;
		}
		// their own words come first: a category, else an envelope (the category found when it is in it)
		const said =
			l.category ??
			(l.envelope && envelopeOf(found.category) !== l.envelope
				? (categoriesOf(l.envelope)[0] as CategoryCode)
				: null);
		const sure = Boolean(l.category || l.envelope);
		const ruled = reason.startsWith("override:");
		// a file read by the assistant: what it says of the shop, unless the person ruled on it
		const proposed = ruled ? null : (l.proposed ?? null);
		const category = said ?? proposed ?? found.category;
		const row: NewRow & { by: SortedBy } = {
			by:
				proposed && !said
					? ("assistant" as const)
					: found.confidence === 0
						? ("nobody" as const)
						: (BY.find(([x]) => reason.startsWith(x))?.[1] ?? "guess"),
			owner: me.owner,
			id: l.id,
			accountId: l.fromCash ? WRITTEN_CASH : WRITTEN_ACCOUNT,
			bookingDate: l.day,
			valueDate: l.day,
			amountCents: l.amountCents,
			currency: me.subject.currency,
			description: l.label,
			counterparty: null,
			merchant,
			merchantKey: merchantKey(merchant),
			status: "booked",
			category,
			confidence: sure ? 1 : proposed ? 0.9 : found.confidence,
			userCategorized: sure,
			internalTransfer: isInternalCategory(category),
			isSalary: false,
			isDebtRepayment:
				l.amountCents < 0 &&
				(category === "DEBT" || (!said && !proposed && found.isDebtRepayment)),
			note: l.note?.trim() || null,
		};
		addPaid(learned.paid, row);
		return row;
	};
}

const CHUNK = 200;

async function insertRows(me: Me, made: (NewRow & { by?: SortedBy })[]) {
	const rows = made.map(({ by: _by, ...row }) => row);
	for (let i = 0; i < rows.length; i += CHUNK)
		await me.db
			.insert(finTransactions)
			.values(rows.slice(i, i + CHUNK))
			.onConflictDoNothing();
}

const signed = (kind: "income" | "expense", cents: number) =>
	kind === "income" ? Math.abs(cents) : -Math.abs(cents);

/** A line as the entry it was told as. */
const entryOf = (
	r: Pick<
		Row,
		"id" | "bookingDate" | "amountCents" | "description" | "category" | "note"
	>,
): ManualEntry => ({
	id: r.id,
	kind: r.amountCents > 0 ? "income" : "expense",
	day: r.bookingDate,
	amountCents: Math.abs(r.amountCents),
	label: r.description,
	envelope: envelopeOf(r.category as CategoryCode),
	note: r.note,
});

/** An income or an expense the person says: one more line. */
export async function writeLine(
	me: Me,
	input: Omit<ManualEntry, "id"> & {
		kind: "income" | "expense";
		category?: CategoryCode | null;
		fromCash?: boolean;
	},
	now: Date,
): Promise<ManualEntry> {
	const row = (await rowMaker(me))({
		id: newId(HAND_PREFIX.slice(0, -1)),
		day: input.day,
		amountCents: signed(input.kind, input.amountCents),
		label: input.label,
		// money they say came in is an income, whatever its words; a refund goes back where it was spent
		category:
			input.category ??
			(input.kind === "income" &&
			!isRefund(input.label) &&
			!SAVED.test(norm(input.label))
				? "INCOME"
				: null),
		fromCash: input.kind === "expense" && input.fromCash,
		envelope: input.kind === "expense" ? input.envelope : null,
		note: input.note,
	});
	await insertRows(me, [row]);
	await matchExpected(me, now);
	return entryOf(row as Row);
}

/** Entries of before, when what was written had its own table and showed in Settings only: they become
 * lines. Nothing to do once done, and a copy brought back from an old backup is served too. */
export async function linesOfOldEntries(me: Me): Promise<void> {
	const { owner } = me;
	const mine = and(
		eq(finManualEntries.owner, owner),
		inArray(finManualEntries.kind, ["income", "expense"]),
	);
	const [any] = await me.db
		.select({ id: finManualEntries.id })
		.from(finManualEntries)
		.where(mine)
		.limit(1);
	if (!any) return;
	await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		const make = await rowMaker(my);
		const old = await my.db.delete(finManualEntries).where(mine).returning();
		await insertRows(
			my,
			old.map((m) => ({
				...make({
					id: `${HAND_PREFIX}${m.id}`,
					day: m.day,
					amountCents: signed(m.kind as "income" | "expense", m.amountCents),
					label: m.label,
					category: m.kind === "income" ? "INCOME" : null,
					envelope: (m.envelope as EnvelopeId | null) ?? null,
					note: m.note,
				}),
				createdAt: m.createdAt,
			})),
		);
	});
}

/** The person's own lines with these ids; refuses one of the bank. */
async function ownLines(me: Me, ids: string[]): Promise<Row[]> {
	const rows = await me.db
		.select()
		.from(finTransactions)
		.where(
			and(
				eq(finTransactions.owner, me.owner),
				inArray(finTransactions.id, ids),
			),
		);
	if (rows.length !== new Set(ids).size)
		throw new FinanceError("not_found", "Transaction not found.");
	if (!rows.every(isWritten))
		throw new FinanceError(
			"invalid",
			"This line comes from the bank and stays as it sent it. Only a line that was written here can be changed or removed.",
		);
	return rows;
}

/** A line that is gone or changed fulfils no expected one-off any more; matchExpected looks again. */
async function unmatch(me: Me, ids: string[]) {
	await me.db
		.update(finExpectedEvents)
		.set({ matchedTxId: null, setExceptional: false })
		.where(
			and(
				eq(finExpectedEvents.owner, me.owner),
				inArray(finExpectedEvents.matchedTxId, ids),
			),
		);
}

export async function editLine(
	me: Me,
	input: EditLineInput,
	now: Date,
): Promise<void> {
	await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		const [row] = await ownLines(my, [input.txId]);
		if (!row) return;
		const kind = input.kind ?? (row.amountCents > 0 ? "income" : "expense");
		const amountCents = signed(kind, input.amountCents ?? row.amountCents);
		const label = input.label ?? row.description;
		const turned = amountCents > 0 !== row.amountCents > 0;
		const make = await rowMaker(my);
		const { by: _by, ...next } = make({
			id: row.id,
			day: input.day ?? row.bookingDate,
			amountCents,
			label,
			// what they sorted themselves stays sorted, unless the money now goes the other way
			category: turned
				? kind === "income"
					? "INCOME"
					: null
				: row.userCategorized
					? (row.category as CategoryCode)
					: null,
			fromCash: isPaidInCash(row) && kind === "expense",
			note: row.note,
		});
		// the words did not change: neither does what was understood from them
		const sorted =
			turned || label !== row.description
				? {}
				: {
						category: row.category,
						confidence: row.confidence,
						userCategorized: row.userCategorized,
						internalTransfer: row.internalTransfer,
						isDebtRepayment: row.isDebtRepayment,
					};
		await my.db
			.update(finTransactions)
			.set({ ...next, ...sorted, updatedAt: now })
			.where(
				and(
					eq(finTransactions.owner, me.owner),
					eq(finTransactions.id, row.id),
				),
			);
		if (next.bookingDate !== row.bookingDate || amountCents !== row.amountCents)
			await unmatch(my, [row.id]);
	});
	await matchExpected(me, now);
}

export async function removeLines(
	me: Me,
	ids: string[],
	now: Date,
): Promise<number> {
	const gone = await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		const rows = await ownLines(my, ids);
		await unmatch(my, ids);
		await my.db
			.delete(finTransactions)
			.where(
				and(
					eq(finTransactions.owner, me.owner),
					inArray(finTransactions.id, ids),
				),
			);
		return rows.length;
	});
	await matchExpected(me, now);
	return gone;
}

// ---------------------------------------------------------------- a file of the bank

/** The same line of the same file has the same id every time: it is what makes a file read twice add
 * nothing. Two equal lines of one day (two coffees) are told apart by their order. */
function idsOf(
	lines: ImportInput["lines"],
	/** the ids that are there, when the lines given are payments of their own */
	taken?: ReadonlySet<string>,
): string[] {
	const seen = new Map<string, number>();
	return lines.map((l) => {
		const key = `${l.day}|${l.amountCents}|${norm(l.label)}`;
		const idOf = (nth: number) =>
			FILE_PREFIX +
			createHash("sha256").update(`${key}|${nth}`).digest("hex").slice(0, 20);
		let nth = seen.get(key) ?? 0;
		while (taken?.has(idOf(nth))) nth++;
		seen.set(key, nth + 1);
		return idOf(nth);
	});
}

/** The new lines by shop and category: what nobody sorted first, then the guesses of the app. */
function shopsOf(rows: (NewRow & { by: SortedBy })[]): SortedShop[] {
	const order: SortedBy[] = [
		"nobody",
		"guess",
		"remembered",
		"assistant",
		"person",
	];
	const shops = new Map<string, SortedShop>();
	for (const r of rows) {
		const key = `${r.merchantKey}|${r.category}|${r.by}`;
		const s = shops.get(key) ?? {
			merchant: r.merchant,
			count: 0,
			cents: 0,
			category: r.category as CategoryCode,
			by: r.by,
		};
		s.count++;
		s.cents += r.amountCents;
		shops.set(key, s);
	}
	return [...shops.values()].sort(
		(a, b) =>
			order.indexOf(a.by) - order.indexOf(b.by) ||
			Math.abs(b.cents) - Math.abs(a.cents),
	);
}

/** Keeps what the assistant said of each shop for the next file, and gives it to the lines nobody had
 * sorted. A shop it gave two categories to is one of each: nothing to remember. */
async function remember(me: Me, rows: (NewRow & { by: SortedBy })[]) {
	const said = new Map<string, Set<string>>();
	for (const r of rows)
		if (r.by === "assistant" && r.merchantKey && r.merchantKey !== "unknown")
			said.set(
				r.merchantKey,
				(said.get(r.merchantKey) ?? new Set()).add(r.category),
			);
	for (const [key, [category, other]] of said) {
		if (!category || other) continue;
		const { owner } = me;
		await me.db
			.insert(finMerchantRules)
			.values({ owner, merchantKey: key, category, source: "assistant" })
			.onConflictDoUpdate({
				target: [finMerchantRules.owner, finMerchantRules.merchantKey],
				set: { category, createdAt: new Date() },
				setWhere: eq(finMerchantRules.source, "assistant"),
			});
		await me.db
			.update(finTransactions)
			.set({ category, confidence: 0.9, updatedAt: new Date() })
			.where(
				and(
					eq(finTransactions.owner, owner),
					eq(finTransactions.merchantKey, key),
					eq(finTransactions.category, "OTHER"),
					eq(finTransactions.userCategorized, false),
				),
			);
	}
}

/** How far apart two records of one payment can be: a file against the same file read otherwise, the day is
 * the same; against what was written by hand, or what a connected bank sends, a few days. */
const NEAR_DAYS = 3;

/** Reads many lines at once. Nothing is written on a dry run, nor for a line that is there already; one that
 * looks like another (same amount, same days) is said and left out unless asked for. */
export async function importLines(
	me: Me,
	input: ImportInput,
	now: Date,
): Promise<ImportResult> {
	const today = dayIn(me.timeZone, now);
	if (input.lines.some((l) => l.day > today))
		throw new FinanceError(
			"invalid",
			"A line has a date that is still to come. Check how the file writes its dates (day or month first), or leave out what is not booked yet.",
		);
	const result = await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		await my.db.execute(
			sql`select pg_advisory_xact_lock(hashtext(${me.owner}))`,
		);
		const here = (
			await my.db
				.select()
				.from(finTransactions)
				.where(eq(finTransactions.owner, me.owner))
		).filter(
			(r) =>
				r.currency === me.subject.currency &&
				!isDerivedPocket({ id: r.accountId }),
		);
		const byId = new Set(here.map((r) => r.id));
		const ids = idsOf(input.lines, input.addSame ? byId : undefined);
		const taken = new Set(ids.filter((id) => byId.has(id)));
		const fresh: Told[] = [];
		const similar: SimilarLine[] = [];
		const known: SimilarLine[] = [];
		input.lines.forEach((l, i) => {
			const id = ids[i] as string;
			if (byId.has(id)) {
				const { day, amountCents, label } = l;
				known.push({ day, amountCents, label, like: { id, day, label } });
				return;
			}
			const like = (input.addSame ? [] : here)
				.filter((r) => {
					if (taken.has(r.id) || r.amountCents !== l.amountCents) return false;
					const apart = Math.abs(daysBetween(r.bookingDate, l.day));
					return r.id.startsWith(FILE_PREFIX)
						? apart === 0
						: apart <= NEAR_DAYS;
				})
				.sort(
					(a, b) =>
						Math.abs(daysBetween(a.bookingDate, l.day)) -
						Math.abs(daysBetween(b.bookingDate, l.day)),
				)[0];
			if (like) {
				taken.add(like.id);
				similar.push({
					day: l.day,
					amountCents: l.amountCents,
					label: l.label,
					like: {
						id: like.id,
						day: like.bookingDate,
						label: like.merchant || like.description,
					},
				});
				if (!input.addSimilar) return;
			}
			fresh.push({ ...l, category: null, proposed: l.category, id });
		});
		const make = await rowMaker(my);
		// what was paid first: a refund goes back to the shop of the same file
		const rows = fresh
			.sort(
				(a, b) =>
					Number(a.amountCents > 0) - Number(b.amountCents > 0) ||
					a.day.localeCompare(b.day),
			)
			.map(make);
		if (!input.dryRun && rows.length) {
			await insertRows(my, rows);
			await remember(my, rows);
		}
		const sum = (pick: (cents: number) => boolean) =>
			fresh
				.filter((l) => pick(l.amountCents))
				.reduce((total, l) => total + Math.abs(l.amountCents), 0);
		const days = input.lines.map((l) => l.day).sort();
		return {
			dryRun: input.dryRun ?? false,
			read: input.lines.length,
			newCount: fresh.length,
			knownCount: known.length,
			known,
			similar,
			shops: shopsOf(rows),
			inCents: sum((c) => c > 0),
			outCents: sum((c) => c < 0),
			from: days[0] ?? today,
			to: days.at(-1) ?? today,
		};
	});
	const s = await loadSnapshot(me, { now });
	const last = lastBalance(s);
	const { balance: ends } = input;
	// a file older than what they said since tells nothing of today
	const counts = Boolean(
		ends && s.provider === "none" && (!last || ends.day >= last.day),
	);
	const balance =
		ends && counts && !input.dryRun ? await sayBalance(me, ends, now) : null;
	const askBalance =
		!counts && Boolean(last && input.lines.some((l) => l.day === last.day));
	if (!result.dryRun && result.newCount) {
		// months of lines can say what they earn, when they did not
		if (await adoptPay(me, today)) await reflag(me, today);
		await matchExpected(me, now);
	}
	return { ...result, balance, askBalance };
}
