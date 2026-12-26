// Shared by every source: nutrient values as read, turned into the contract's per100, complete and energyCheck.
// The rules themselves live in the engine (src/food/engine/energy.ts), so the sources, the data layer and
// the form of an own food agree on them.
//
//   * Macros are numbers in the contract, not nullable: a missing protein, carbs or fat is stored as 0 and the
//     food is complete = false (it cannot be logged until completed, so the 0 never reaches a total).
//   * A value nobody can type by hand (2,000 kcal per 100 g, 120 g of carbs) is refused from a source too: the food
//     is complete = false, and isImpossible says why.
//   * kcal comes from resolveKcal: label, kJ typed as kcal (divided by 4.184), kJ / 4.184, or 4/4/9 from the
//     macros. When it is estimated from the macros there is no label to check, so energyCheck is "unknown".

import type { EnergyCheck, Nutrients } from "../contract";
import { energyCheck, isImpossible, resolveKcal } from "../engine/energy";

/** Values per 100 g or 100 ml as read from a source; null = unknown. */
export interface RawNutrients {
	kcal: number | null;
	kj?: number | null;
	protein: number | null;
	carbs: number | null;
	fat: number | null;
	fiber: number | null;
	sugars: number | null;
	satFat: number | null;
	salt: number | null;
	alcohol?: number | null;
}

export interface FinishedNutrients {
	per100: Nutrients;
	complete: boolean;
	energyCheck: EnergyCheck;
}

/** A plain non negative finite number, or null. Accepts numeric strings (OFF sometimes sends them). */
export function toAmount(v: unknown): number | null {
	if (v === null || v === undefined || v === "") return null;
	const n =
		typeof v === "number"
			? v
			: typeof v === "string"
				? Number(v.replace(",", "."))
				: Number.NaN;
	return Number.isFinite(n) && n >= 0 ? n : null;
}

export function finishNutrients(raw: RawNutrients): FinishedNutrients {
	const { kcal, origin } = resolveKcal({
		kcal: raw.kcal,
		kj: raw.kj ?? null,
		protein: raw.protein,
		carbs: raw.carbs,
		fat: raw.fat,
		fiber: raw.fiber,
		alcohol: raw.alcohol ?? null,
	});
	const per100: Nutrients = {
		kcal: kcal ?? 0,
		protein: raw.protein ?? 0,
		carbs: raw.carbs ?? 0,
		fat: raw.fat ?? 0,
		fiber: raw.fiber,
		sugars: raw.sugars,
		satFat: raw.satFat,
		salt: raw.salt,
	};
	// values that cannot be true are kept to be shown, and count as not given: nothing is logged with them
	const complete =
		kcal !== null &&
		raw.protein !== null &&
		raw.carbs !== null &&
		raw.fat !== null &&
		!isImpossible(per100);
	const check: EnergyCheck =
		!complete || origin === "estimated"
			? "unknown"
			: energyCheck({ ...per100, alcohol: raw.alcohol ?? null });
	return { per100, complete, energyCheck: check };
}
