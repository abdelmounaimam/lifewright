// Database rows to contract types and back. Pure: no database access here.

import type {
	entries,
	foodServings,
	foods,
	foodUsage,
	StoredNutrients,
} from "#/db/schema";
import type {
	Basis,
	Entry,
	Food,
	FoodHit,
	FoodSource,
	FoodState,
	LastUse,
	Meal,
	Nutrients,
	QuantityUnit,
	Serving,
} from "#/food/contract";
import type { FoodLanguage } from "#/food/language";
import { searchText } from "#/food/text";

export type FoodRow = typeof foods.$inferSelect;
export type FoodInsert = typeof foods.$inferInsert;
export type EntryRow = typeof entries.$inferSelect;
export type UsageRow = typeof foodUsage.$inferSelect;
export type ServingsRow = typeof foodServings.$inferSelect;

/** A Food and the product it corrects. */
export type FoodPlus = Food & { baseFoodId?: string | null };

/** The two names of a row, the one they read first. Only Ciqual has two (language.ts). */
export function namesOf(
	row: Pick<FoodRow, "name" | "nameEn">,
	language: FoodLanguage,
): { name: string; otherName: string | null } {
	if (!row.nameEn) return { name: row.name, otherName: null };
	return language === "fr"
		? { name: row.name, otherName: row.nameEn }
		: { name: row.nameEn, otherName: row.name };
}

const iso = (d: Date | null | undefined) => (d ?? new Date(0)).toISOString();

const num = (v: unknown): number | null =>
	typeof v === "number" && Number.isFinite(v) ? v : null;

/** Stored nutrients to the contract shape: macros default to 0, extras to null. */
export function readNutrients(x: unknown): Nutrients {
	const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
	return {
		kcal: num(o.kcal) ?? 0,
		protein: num(o.protein) ?? 0,
		carbs: num(o.carbs) ?? 0,
		fat: num(o.fat) ?? 0,
		fiber: num(o.fiber),
		sugars: num(o.sugars),
		satFat: num(o.satFat),
		salt: num(o.salt),
	};
}

export const storeNutrients = (n: Nutrients): StoredNutrients => ({
	kcal: n.kcal,
	protein: n.protein,
	carbs: n.carbs,
	fat: n.fat,
	fiber: n.fiber,
	sugars: n.sugars,
	satFat: n.satFat,
	salt: n.salt,
});

/** Servings of the source, then the owner's house units (an owner unit with the same id wins). */
export function mergeServings(
	base: readonly Serving[],
	own: readonly Serving[] | null | undefined,
): Serving[] {
	if (!own?.length) return [...base];
	const ownIds = new Set(own.map((s) => s.id));
	return [...base.filter((s) => !ownIds.has(s.id)), ...own];
}

/** A food as the owner sees it: the row in their language, then their layer (portions, state, short name)
 * on top. */
export function foodFromRow(
	row: FoodRow,
	own: ServingsRow | null | undefined,
	language: FoodLanguage,
): FoodPlus {
	const servings = mergeServings(row.servings ?? [], own?.servings);
	const wanted = own?.defaultServingId ?? row.defaultServingId;
	const defaultServingId =
		wanted && servings.some((s) => s.id === wanted) ? wanted : null;
	return {
		id: row.id,
		source: row.source as FoodSource,
		...namesOf(row, language),
		brand: row.brand,
		barcode: row.barcode,
		basis: row.basis as Basis,
		per100: readNutrients(row.per100),
		servings,
		defaultServingId,
		imageUrl: row.imageUrl,
		complete: row.complete,
		energyCheck: row.energyCheck,
		state: (own?.state ?? row.state ?? null) as FoodState,
		updatedAt: iso(row.updatedAt),
		...(row.kcalOrigin ? { kcalOrigin: row.kcalOrigin } : {}),
		...(row.missingMacros?.length ? { missingMacros: row.missingMacros } : {}),
		aka: own?.aka ?? null,
		baseFoodId: row.baseFoodId ?? null,
	};
}

/** The name a log line snapshots: their short display name when they have one, else the source's. */
export const displayName = (food: Pick<Food, "name" | "aka">) =>
	food.aka?.trim() || food.name;

/** A Food from a source to a row of the shared foods (owner null). A source gives a Ciqual food in
 * French, with its English as otherName. */
export function rowFromSourceFood(food: Food, now: Date): FoodInsert {
	return {
		id: food.id,
		owner: null,
		source: food.source,
		barcode: food.barcode,
		name: food.name,
		brand: food.brand,
		basis: food.basis,
		per100: storeNutrients(food.per100),
		servings: food.servings,
		defaultServingId: food.defaultServingId,
		imageUrl: food.imageUrl,
		complete: food.complete,
		energyCheck: food.energyCheck,
		state: food.state,
		searchText: searchText(food.name, food.brand),
		nameEn: food.otherName ?? null,
		searchTextEn: food.otherName
			? searchText(food.otherName, food.brand)
			: null,
		baseFoodId: null,
		kcalOrigin: food.kcalOrigin ?? null,
		missingMacros: food.missingMacros?.length ? food.missingMacros : null,
		fetchedAt: now,
		updatedAt: now,
		deletedAt: null,
	};
}

export function lastUseFromRow(u: UsageRow | null | undefined): LastUse | null {
	if (!u) return null;
	return {
		quantity: u.lastQuantity,
		unit: u.lastUnit as QuantityUnit,
		servingId: u.lastServingId,
		at: iso(u.lastUsedAt),
		count: u.count,
	};
}

export function hitFromFood(
	food: Food,
	origin: FoodHit["origin"],
	lastUse: LastUse | null,
): FoodHit {
	return {
		id: food.id,
		source: food.source,
		name: food.name,
		brand: food.brand,
		basis: food.basis,
		kcalPer100: food.complete ? food.per100.kcal : null,
		proteinPer100: food.complete ? food.per100.protein : null,
		imageUrl: food.imageUrl,
		complete: food.complete,
		state: food.state,
		otherName: food.otherName ?? null,
		aka: food.aka ?? null,
		defaultServing:
			food.servings.find((s) => s.id === food.defaultServingId) ?? null,
		lastUse: lastUse && {
			...lastUse,
			servingLabel:
				lastUse.servingId === null
					? null
					: (food.servings.find((sv) => sv.id === lastUse.servingId)?.label ??
						null),
		},
		origin,
	};
}

export function entryFromRow(row: EntryRow): Entry {
	return {
		id: row.id,
		day: row.day,
		meal: row.meal as Meal,
		foodId: row.foodId,
		name: row.name,
		brand: row.brand,
		source: row.source as Entry["source"],
		state: (row.state ?? null) as FoodState,
		estimated: row.estimated,
		quantity: row.quantity,
		unit: row.unit as QuantityUnit,
		servingId: row.servingId,
		servingLabel: row.servingLabel,
		amount: row.amount,
		basis: (row.basis ?? null) as Basis | null,
		nutrients: readNutrients(row.nutrients),
		createdAt: iso(row.createdAt),
		savedMealId: row.savedMealId,
		// an insert that names no recipe (undefined) reads as none
		recipeId: row.recipeId ?? null,
		batchId: row.batchId,
		proteinUnknown: row.proteinUnknown === true,
		carbsFatUnknown: row.carbsFatUnknown === true,
	};
}
