// Bank categories and plan envelopes, for the screens: labels, which envelope a category feeds, and the category picker's groups. Codes, groups and rules
// live in src/bank/categorize.ts and src/finance/envelopes.ts; nothing here decides a category.

import { CATEGORY_BY_CODE, type CategoryCode } from "#/bank/categorize";
import {
	ENVELOPES,
	type EnvelopeId,
	type EnvelopeKind,
	type Shown,
} from "#/finance/contract";
import {
	CATEGORY_LABELS,
	ENVELOPE_BY_ID,
	envelopeOf,
} from "#/finance/envelopes";

export { ENVELOPE_BY_ID };

export function envelopeLabel(id: EnvelopeId | null | undefined) {
	if (!id) return "Not spending";
	return ENVELOPE_BY_ID[id]?.label ?? id;
}

export function categoryLabel(code: string) {
	return CATEGORY_LABELS[code as CategoryCode] ?? code;
}

export function categoryIcon(code: string) {
	return CATEGORY_BY_CODE[code as CategoryCode]?.icon ?? "circle-help";
}

/** Categories outside every envelope: money that is not consumption. */
export const NOT_SPENDING = (
	Object.keys(CATEGORY_LABELS) as CategoryCode[]
).filter((c) => envelopeOf(c) === null);

/** Whether a category means something to this person. */
export const categoryIsTheirs = (c: CategoryCode, shown: Shown) =>
	(c !== "ZAKAT" || shown.zakat) && (c !== "DEBT" || shown.repays !== null);

/** The picker: one group per envelope (in plan order), then "Not spending". */
export const categoryGroups = (
	shown: Shown,
): { label: string; codes: CategoryCode[] }[] =>
	[
		...ENVELOPES.map((e) => ({
			label: e.label as string,
			codes: [...e.categories] as CategoryCode[],
		})),
		{ label: "Not spending", codes: NOT_SPENDING },
	].map((g) => ({
		...g,
		codes: g.codes.filter((c) => categoryIsTheirs(c, shown)),
	}));

export const KIND_LABEL: Record<EnvelopeKind, string> = {
	fixed: "Fixed",
	flexible: "Day to day",
	provision: "Saved up month to month",
	giving: "Giving",
	watch: "Keep near zero",
};
