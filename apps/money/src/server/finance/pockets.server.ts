// Derived pockets and the lines that move money with them (src/bank/pockets.ts explains why). Run by every
// sync after its writes, and when the person sets a pocket's role or name, in the caller's transaction:
//  1. one pocket account per Revolut Pocket seen on the main account ("To EUR MB:<uuid>", or "To EUR Rent"
//     when no pocket has that name yet), created with the role "other" (not set) and a neutral name (or the
//     printed one), then only its balance follows the lines, the ones they gave a pocket to included: the
//     name and the role they set survive every resync, and the same uuid is always the same row;
//  2. the main account's pocket moves count by the pocket's role (pocketMoveCategory), the named form of
//     the demo included, unless they filed the line themselves; one whose pocket is not known is a transfer;
//  3. every stored line's internal flag agrees with their decisions (internalAfterDecision), and a card
//     refund the old rule took for a transfer to themselves is reclassified: history outside the sync window
//     is repaired too.
// Revolut only: another bank has nothing of this shape, and the words of its lines are not read this way.
// Every query is filtered on the owner. Idempotent: a second run changes nothing.

import { and, eq, inArray } from "drizzle-orm";

import {
	type CategoryCode,
	internalAfterDecision,
	isInternalCategory,
} from "#/bank/categorize";
import { REFUND_RE } from "#/bank/enable-banking";
import { merchantKey } from "#/bank/merchant";
import {
	defaultPocketName,
	hasPockets,
	isDerivedPocket,
	isNameOnlyPocket,
	isPocketMove,
	namedPocketAccountId,
	parsePocketMove,
	parseShortMove,
	POCKET_MERCHANT,
	pocketAccountId,
	pocketMoveCategory,
	pocketOf,
} from "#/bank/pockets";
import { finAccounts, finGoals, finTransactions } from "#/db/schema";

import { consentFor } from "./bank.server";
import type { Me } from "./me";
import { classify, overridesOf, settingsOf } from "./sync.server";

export type PocketPass = {
	/** derived pockets created by this run */
	created: number;
	/** lines whose category, internal flag or merchant changed */
	relabelled: number;
};

export async function syncPockets(me: Me, today: string): Promise<PocketPass> {
	const { db, owner } = me;
	const settings = await settingsOf(me);
	const overrides = await overridesOf(me);
	const before = await db
		.select({
			id: finAccounts.id,
			provider: finAccounts.provider,
			name: finAccounts.name,
			type: finAccounts.type,
			role: finAccounts.role,
		})
		.from(finAccounts)
		.where(eq(finAccounts.owner, owner));
	const txs = await db
		.select()
		.from(finTransactions)
		.where(eq(finTransactions.owner, owner));

	// 1. the pockets, from the moves on the bank's own accounts
	const derivedIds = new Set(
		before.filter((a) => isDerivedPocket(a)).map((a) => a.id),
	);
	// the lines of the bank accounts; a pocket's own lines (the demo's) are never moves to derive from
	const currentIds = new Set(
		before.filter((a) => a.type === "current").map((a) => a.id),
	);
	const revolut = hasPockets((await consentFor(me)).aspsp?.name);
	const lines = revolut ? txs.filter((t) => currentIds.has(t.accountId)) : [];
	// every pocket the lines name, by uuid first: a printed name then finds the pocket that has it
	const known = before.map(({ id, name, type }) => ({ id, name, type }));
	const found = new Map<string, { name: string; currency: string }>();
	const add = (id: string, name: string, currency: string) => {
		if (found.has(id)) return;
		found.set(id, { name, currency });
		if (!known.some((a) => a.id === id))
			known.push({ id, name, type: "pocket" });
	};
	for (const t of lines) {
		const m = parsePocketMove(t);
		if (m) add(pocketAccountId(m.ref), defaultPocketName(m), t.currency);
	}
	for (const t of lines) {
		const name = parseShortMove(t)?.name;
		// only money sent makes a pocket: the words of a credit can come from whoever paid
		if (!name || t.amountCents >= 0 || pocketOf(t, known)) continue;
		const id = namedPocketAccountId(name, t.currency);
		if (id) add(id, name, t.currency);
	}
	const pockets = new Map<
		string,
		{ name: string; currency: string; booked: number; all: number }
	>();
	for (const t of lines) {
		const id = pocketOf(t, known);
		if (!id || !isDerivedPocket({ id })) continue;
		const p = pockets.get(id) ?? {
			name: found.get(id)?.name ?? known.find((a) => a.id === id)?.name ?? id,
			currency: t.currency,
			booked: 0,
			all: 0,
		};
		// a move out of the main account is money in the pocket
		p.all -= t.amountCents;
		if (t.status === "booked") p.booked -= t.amountCents;
		pockets.set(id, p);
	}
	const provider =
		before.find((a) => a.role === "main")?.provider ??
		before.find((a) => a.type === "current")?.provider ??
		before[0]?.provider ??
		"enablebanking";
	const now = new Date();
	let created = 0;
	for (const [id, p] of pockets) {
		const isNew = !derivedIds.has(id);
		await db
			.insert(finAccounts)
			.values({
				owner,
				id,
				provider,
				name: p.name,
				iban: null,
				currency: p.currency,
				type: "pocket",
				role: "other",
				balanceCents: p.booked,
				availableCents: p.all,
				balanceAsOf: today,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [finAccounts.owner, finAccounts.id],
				// the name and the role are the person's: only the balance follows the lines
				set: {
					balanceCents: p.booked,
					availableCents: p.all,
					balanceAsOf: today,
					updatedAt: now,
				},
			});
		if (isNew) created++;
	}
	// a pocket made from a printed name whose moves now go to the pocket that was given that name
	const orphans = before
		.filter((a) => isNameOnlyPocket(a) && !pockets.has(a.id))
		.map((a) => a.id);
	if (orphans.length) {
		await db
			.update(finGoals)
			.set({ accountId: null })
			.where(
				and(eq(finGoals.owner, owner), inArray(finGoals.accountId, orphans)),
			);
		await db
			.delete(finAccounts)
			.where(
				and(eq(finAccounts.owner, owner), inArray(finAccounts.id, orphans)),
			);
	}

	// 2. and 3. the lines
	const accounts = await db
		.select({
			id: finAccounts.id,
			name: finAccounts.name,
			type: finAccounts.type,
			role: finAccounts.role,
		})
		.from(finAccounts)
		.where(eq(finAccounts.owner, owner));
	const roleOf = new Map(accounts.map((a) => [a.id, a.role]));
	let relabelled = 0;
	/** the demo writes its moves in the named form, with no Revolut behind */
	const readsPockets = (t: { accountId: string }) =>
		revolut || before.find((a) => a.id === t.accountId)?.provider === "mock";
	for (const t of txs) {
		if (roleOf.has(t.accountId) && isDerivedPocket({ id: t.accountId }))
			continue;
		let category = t.category as CategoryCode;
		let confidence = t.confidence;
		let internal = t.internalTransfer;
		let merchant = t.merchant;
		let isSalary = t.isSalary;
		let isDebtRepayment = t.isDebtRepayment;
		const pocketId = readsPockets(t) ? pocketOf(t, accounts) : null;
		const ruled = overrides[t.merchantKey] !== undefined;
		if (pocketId) {
			if (isPocketMove(t)) merchant = POCKET_MERCHANT;
			if (!t.userCategorized) {
				const c = pocketMoveCategory(roleOf.get(pocketId) ?? "other");
				category = c.category;
				confidence = c.confidence;
			}
			internal = internalAfterDecision(true, category, t.userCategorized);
			isSalary = false;
			if (!t.debtUserSet) isDebtRepayment = false;
		} else if (revolut && currentIds.has(t.accountId) && isPocketMove(t)) {
			// back from a pocket the line does not name: their own money, never income
			merchant = POCKET_MERCHANT;
			if (!t.userCategorized) {
				const c = pocketMoveCategory("other");
				category = c.category;
				confidence = c.confidence;
			}
			internal = internalAfterDecision(true, category, t.userCategorized);
			isSalary = false;
			if (!t.debtUserSet) isDebtRepayment = false;
		} else if (t.userCategorized || ruled) {
			internal = isInternalCategory(category);
		} else if (
			t.internalTransfer &&
			t.amountCents > 0 &&
			REFUND_RE.test(t.description)
		) {
			// money back from a merchant, filed as the merchant's category (it nets that spending down)
			const c = classify(
				{
					description: t.description,
					amountCents: t.amountCents,
					internalTransfer: false,
					merchant: t.merchant,
					counterparty: t.counterparty,
					...(t.mcc ? { mcc: t.mcc } : {}),
				},
				overrides,
				settings,
			);
			category = c.category;
			confidence = c.confidence;
			internal = c.internalTransfer;
			isSalary = c.isSalary;
			if (!t.debtUserSet) isDebtRepayment = c.isDebtRepayment;
		}
		if (
			category === t.category &&
			confidence === t.confidence &&
			internal === t.internalTransfer &&
			merchant === t.merchant &&
			isSalary === t.isSalary &&
			isDebtRepayment === t.isDebtRepayment
		)
			continue;
		relabelled++;
		await db
			.update(finTransactions)
			.set({
				category,
				confidence,
				internalTransfer: internal,
				merchant,
				merchantKey: merchantKey(merchant),
				isSalary,
				isDebtRepayment,
				updatedAt: now,
			})
			.where(
				and(eq(finTransactions.owner, owner), eq(finTransactions.id, t.id)),
			);
	}
	return { created, relabelled };
}
