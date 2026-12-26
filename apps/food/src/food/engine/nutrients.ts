// Nutrient arithmetic: an entry's nutrients from a food and a quantity, sums and scaling.
// Extras (fiber, sugars, satFat, salt) may be null (unknown). Rules:
//   scaling keeps null as null;
//   a sum of extras counts unknown parts as 0, and is null only when every part is null
//   (so a day with one unknown fiber value still shows the fiber it knows; see extrasCoverage
//   to tell the screens that a total is partial);
//   the empty sum is zeroNutrients(): nothing eaten is 0 of everything, extras included.

import {
	type Basis,
	EXTRA_KEYS,
	type Extras,
	type Food,
	MACRO_KEYS,
	type Nutrients,
	type QuantityUnit,
} from "../contract";
import { normalise } from "../text";

export type NutrientErrorCode =
	| "invalid_quantity" // not a finite number above 0
	| "unit_mismatch" // ml on a 100g food (no density for solids)
	| "unknown_serving"; // unit "serving" without a serving of that id on the food

export class NutrientError extends Error {
	readonly code: NutrientErrorCode;
	constructor(code: NutrientErrorCode, message: string) {
		super(message);
		this.name = "NutrientError";
		this.code = code;
	}
}

export const zeroNutrients = (): Nutrients => ({
	kcal: 0,
	protein: 0,
	carbs: 0,
	fat: 0,
	fiber: 0,
	sugars: 0,
	satFat: 0,
	salt: 0,
});

/** The base unit of a food's basis: "g" for 100g, "ml" for 100ml. */
export const baseUnit = (basis: Basis): "g" | "ml" =>
	basis === "100ml" ? "ml" : "g";

export function scaleNutrients(n: Nutrients, factor: number): Nutrients {
	const out = { ...n };
	for (const k of MACRO_KEYS) out[k] = n[k] * factor;
	for (const k of EXTRA_KEYS) {
		const v = n[k];
		out[k] = v === null ? null : v * factor;
	}
	return out;
}

export function sumNutrients(list: readonly Nutrients[]): Nutrients {
	const out = zeroNutrients();
	if (list.length === 0) return out;
	for (const n of list) for (const k of MACRO_KEYS) out[k] += n[k];
	for (const k of EXTRA_KEYS) {
		let known = false;
		let sum = 0;
		for (const n of list) {
			const v = n[k];
			if (v !== null) {
				known = true;
				sum += v;
			}
		}
		out[k] = known ? sum : null;
	}
	return out;
}

/** For each extra, how many of the parts know it: { fiber: 3, ... } of `total` parts.
 * A total is partial when 0 < known < total. */
export function extrasCoverage(list: readonly Nutrients[]): {
	total: number;
	known: Record<keyof Extras, number>;
} {
	const known = { fiber: 0, sugars: 0, satFat: 0, salt: 0 };
	for (const n of list)
		for (const k of EXTRA_KEYS) if (n[k] !== null) known[k]++;
	return { total: list.length, known };
}

/** Oils are often labelled per 100 ml and weigh 0.92 g per ml. */
export const OIL_DENSITY = 0.92;
/** Above this many kcal per 100 ml, a drink basis food is an oil (water based liquids are far below). */
const OIL_KCAL_PER_100ML = 700;

/**
 * Grams per ml for a food known by its name (and, when given, its kcal per 100 ml): 0.92 for an
 * oil ("Huile d'olive", "olive oil", or over 700 kcal per 100 ml), null otherwise (then 1 g = 1 ml).
 * Shared by the engine, the data layer and the MCP tools.
 */
export function densityFor(
	name: string,
	kcalPer100ml?: number | null,
): number | null {
	if (/\b(huiles?|oils?)\b/.test(normalise(name))) return OIL_DENSITY;
	// honey and syrups are much heavier than water: a spoon of honey is ~21 g, not 15
	if (/\b(miel|honey)\b/.test(normalise(name))) return 1.4;
	if (/\b(sirop|syrup)\b/.test(normalise(name))) return 1.3;
	if (kcalPer100ml != null && kcalPer100ml > OIL_KCAL_PER_100ML)
		return OIL_DENSITY;
	return null;
}

/** g per ml of a "100ml" food: its own density, else densityFor, else 1. */
export function foodDensity(
	food: Pick<Food, "per100"> & Partial<Pick<Food, "name" | "density">>,
): number {
	const d = food.density ?? densityFor(food.name ?? "", food.per100.kcal) ?? 1;
	return d > 0 ? d : 1;
}

/**
 * The nutrients of `quantity` `unit` of a food, and the resolved amount in the food's base unit.
 * "serving" multiplies by the serving's amount. The food's base unit is accepted, and grams on a
 * 100ml food (amount in ml = g ÷ density: 1 ml = 1 g, oils 0.92). ml on a 100g
 * food throws: solids have no density.
 */
export function entryNutrients(
	food: Pick<Food, "basis" | "per100" | "servings"> &
		Partial<Pick<Food, "name" | "density">>,
	quantity: number,
	unit: QuantityUnit,
	servingId?: string | null,
): { nutrients: Nutrients; amount: number } {
	if (!Number.isFinite(quantity) || quantity <= 0)
		throw new NutrientError("invalid_quantity", "Enter a quantity above 0.");
	let amount: number;
	if (unit === "serving") {
		const serving = food.servings.find((s) => s.id === servingId);
		if (!serving || !(serving.amount > 0))
			throw new NutrientError(
				"unknown_serving",
				"This portion is not known for this food.",
			);
		amount = quantity * serving.amount;
	} else {
		const base = baseUnit(food.basis);
		if (unit === base) amount = quantity;
		else if (base === "ml" && unit === "g")
			amount = quantity / foodDensity(food);
		else
			throw new NutrientError("unit_mismatch", "This food is measured in g.");
	}
	return { nutrients: scaleNutrients(food.per100, amount / 100), amount };
}
