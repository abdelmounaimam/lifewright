// Label sanity checks.
// Energy from the macros, EU Regulation 1169/2011 Annex XIV: 4 kcal/g protein, 4 kcal/g available
// carbohydrates, 9 kcal/g fat, 2 kcal/g fibre and 7 kcal/g alcohol when known (0 when absent).
// The label value is always the one used in totals; a mismatch is only flagged.

import type { EnergyCheck } from "../contract";

/** |label - computed| <= max(REL * label, ABS) per 100 g or 100 ml. Flags 0.4 % of Ciqual 2025. */
export const ENERGY_TOLERANCE = { rel: 0.15, absKcal: 15 } as const;

/** label / computed in this range: the kcal field holds kJ (a frequent Open Food Facts error). */
export const KJ_AS_KCAL_RATIO = { min: 3.8, max: 4.5 } as const;

export const KJ_PER_KCAL = 4.184;

export const kcalFromKj = (kj: number) => kj / KJ_PER_KCAL;

export type Per100Like = {
	kcal?: number | null;
	protein?: number | null;
	carbs?: number | null;
	fat?: number | null;
	fiber?: number | null;
	alcohol?: number | null;
};

const num = (v: number | null | undefined): v is number =>
	typeof v === "number" && Number.isFinite(v) && v >= 0;

const opt = (v: number | null | undefined) => (num(v) ? v : 0);

/** kcal from the macros (and fibre, alcohol when known), or null when protein, carbs or fat is missing. */
export function computedKcal(per100: Per100Like): number | null {
	const { protein, carbs, fat } = per100;
	if (!num(protein) || !num(carbs) || !num(fat)) return null;
	return (
		4 * protein +
		4 * carbs +
		9 * fat +
		2 * opt(per100.fiber) +
		7 * opt(per100.alcohol)
	);
}

export function energyCheck(per100: Per100Like): EnergyCheck {
	const computed = computedKcal(per100);
	if (computed === null || !num(per100.kcal)) return "unknown";
	const label = per100.kcal;
	const tolerance = Math.max(
		ENERGY_TOLERANCE.rel * label,
		ENERGY_TOLERANCE.absKcal,
	);
	return Math.abs(label - computed) <= tolerance ? "ok" : "mismatch";
}

/**
 * The kcal to store for a label:
 *   kcal present and label / computed within 3.8 to 4.5: kJ typed as kcal, divided by 4.184 ("kj_as_kcal");
 *   kcal present: kept as is ("label");
 *   kcal absent, kJ present: kJ / 4,184 ("from_kj");
 *   both absent, macros present: computed by 4/4/9 ("estimated", shown "Estimated from macros");
 *   otherwise null ("missing").
 */
export function resolveKcal(per100: Per100Like & { kj?: number | null }): {
	kcal: number | null;
	origin: "label" | "kj_as_kcal" | "from_kj" | "estimated" | "missing";
} {
	const computed = computedKcal(per100);
	if (num(per100.kcal)) {
		if (computed !== null && computed > 0) {
			const ratio = per100.kcal / computed;
			if (ratio >= KJ_AS_KCAL_RATIO.min && ratio <= KJ_AS_KCAL_RATIO.max)
				return { kcal: kcalFromKj(per100.kcal), origin: "kj_as_kcal" };
		}
		return { kcal: per100.kcal, origin: "label" };
	}
	if (num(per100.kj)) return { kcal: kcalFromKj(per100.kj), origin: "from_kj" };
	if (computed !== null) return { kcal: computed, origin: "estimated" };
	return { kcal: null, origin: "missing" };
}

export type LabelError =
	| "negative" // a value below 0
	| "kcal_over_900" // more than 900 kcal per 100 g
	| "sum_over_105" // protein + carbs + fat + fibre outside the carbs above 105 g per 100 g
	| "macro_over_100"; // protein, carbs or fat above 100 g

/** Grams of 100 the macros take. Fibre is beside the carbs on a European label and inside them on an
 * American one: only what cannot be inside them is added. */
export const macroSum = (p: Per100Like) =>
	opt(p.protein) + opt(p.fat) + Math.max(opt(p.carbs), opt(p.fiber));

/** Blocking checks: a food with one of these errors cannot be saved when it is typed, nor logged when it
 * comes from outside. */
export function labelErrors(per100: Per100Like): LabelError[] {
	const errors: LabelError[] = [];
	const values = [
		per100.kcal,
		per100.protein,
		per100.carbs,
		per100.fat,
		per100.fiber,
	];
	if (values.some((v) => typeof v === "number" && v < 0))
		errors.push("negative");
	if (typeof per100.kcal === "number" && per100.kcal > 900)
		errors.push("kcal_over_900");
	const p = opt(per100.protein);
	const c = opt(per100.carbs);
	const f = opt(per100.fat);
	if (macroSum(per100) > 105) errors.push("sum_over_105");
	if (p > 100 || c > 100 || f > 100) errors.push("macro_over_100");
	return errors;
}

/** The values given for a food cannot be true, whoever gave them. */
export const isImpossible = (per100: Per100Like) =>
	labelErrors(per100).length > 0;
