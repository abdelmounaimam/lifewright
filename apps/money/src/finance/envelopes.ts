// Bank categories (fine) to plan envelopes (what is budgeted).

import { CATEGORIES, type CategoryCode } from "#/bank/categorize";

import {
	ENVELOPES,
	type EnvelopeId,
	type EnvelopeKind,
	type TxRow,
} from "./contract";

export type EnvelopeDef = (typeof ENVELOPES)[number];

export const ENVELOPE_BY_ID: Record<EnvelopeId, EnvelopeDef> =
	Object.fromEntries(ENVELOPES.map((e) => [e.id, e])) as Record<
		EnvelopeId,
		EnvelopeDef
	>;

export const ENVELOPE_IDS: EnvelopeId[] = ENVELOPES.map((e) => e.id);

const BY_CATEGORY = new Map<CategoryCode, EnvelopeId>();
for (const e of ENVELOPES)
	for (const c of e.categories) BY_CATEGORY.set(c as CategoryCode, e.id);

/** The envelope a category belongs to; null for INCOME, SAVINGS, DEBT, TRANSFER (not consumption). */
export function envelopeOf(category: CategoryCode): EnvelopeId | null {
	return BY_CATEGORY.get(category) ?? null;
}

export function envelopeKind(id: EnvelopeId): EnvelopeKind {
	return ENVELOPE_BY_ID[id].kind;
}

export function envelopeLabel(id: EnvelopeId): string {
	return ENVELOPE_BY_ID[id].label;
}

/** Consumption: money that left for living (refunds count too, they net it down). */
export function isConsumption(
	tx: Pick<TxRow, "category" | "internalTransfer">,
): boolean {
	return !tx.internalTransfer && envelopeOf(tx.category) !== null;
}

export const CATEGORY_LABELS = Object.fromEntries(
	CATEGORIES.map((c) => [c.code, c.label]),
) as Record<CategoryCode, string>;
