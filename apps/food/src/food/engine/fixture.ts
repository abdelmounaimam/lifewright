// Everyday foods per 100 g or 100 ml, and builders for entries, days and weigh-ins, for the tests. The
// foods, their brands and the days of the person who eats them (Robin) are invented, with the values
// such foods usually have; barcodes use the GS1 company internal prefix 04 (valid check digits, no real
// product) and ids are marked "fx".

import { addDays } from "@lifewright/app/dates";

import type {
	Basis,
	Day,
	Entry,
	Food,
	FoodSource,
	FoodState,
	Meal,
	Nutrients,
	QuantityUnit,
	Serving,
	WeightEntry,
} from "../contract";
import { energyCheck } from "./energy";
import { entryNutrients } from "./nutrients";

const UPDATED = "2026-11-01T08:00:00.000Z";

function food(f: {
	id: string;
	source: FoodSource;
	name: string;
	brand?: string | null;
	barcode?: string | null;
	basis?: Basis;
	per100: Nutrients;
	servings?: Serving[];
	defaultServingId?: string | null;
	state?: FoodState;
}): Food {
	return {
		id: f.id,
		source: f.source,
		name: f.name,
		brand: f.brand ?? null,
		barcode: f.barcode ?? null,
		basis: f.basis ?? "100g",
		per100: f.per100,
		servings: f.servings ?? [],
		defaultServingId: f.defaultServingId ?? null,
		imageUrl: null,
		complete: true,
		energyCheck: energyCheck(f.per100),
		state: f.state ?? null,
		updatedAt: UPDATED,
	};
}

export const FOODS = {
	skyr: food({
		id: "off:0400000000015",
		source: "off",
		name: "Skyr, plain",
		brand: "Northwind Dairy",
		barcode: "0400000000015",
		per100: {
			kcal: 64,
			protein: 11,
			carbs: 3.9,
			fat: 0.2,
			fiber: 0,
			sugars: 3.9,
			satFat: 0.1,
			salt: 0.12,
		},
		servings: [{ id: "pot", label: "1 pot (170 g)", amount: 170 }],
	}),
	oats: food({
		id: "off:0400000000022",
		source: "off",
		name: "Rolled oats",
		brand: "Fenland Mill",
		barcode: "0400000000022",
		per100: {
			kcal: 374,
			protein: 11,
			carbs: 60,
			fat: 8,
			fiber: 9,
			sugars: 1,
			satFat: 1.5,
			salt: 0.02,
		},
		servings: [{ id: "serving", label: "1 serving (40 g)", amount: 40 }],
		defaultServingId: "serving",
	}),
	apple: food({
		id: "ciqual:fx-apple",
		source: "ciqual",
		name: "Apple, raw",
		per100: {
			kcal: 54,
			protein: 0.3,
			carbs: 11.6,
			fat: 0.2,
			fiber: 2.4,
			sugars: 10.4,
			satFat: 0.1,
			salt: 0,
		},
		servings: [{ id: "piece", label: "1 medium (150 g)", amount: 150 }],
		state: "raw",
	}),
	salmon: food({
		id: "ciqual:fx-salmon",
		source: "ciqual",
		name: "Salmon, raw",
		per100: {
			kcal: 208,
			protein: 20.4,
			carbs: 0,
			fat: 14,
			fiber: null, // unknown at the source
			sugars: 0,
			satFat: 2.8,
			salt: 0.12,
		},
		state: "raw",
	}),
	lentils: food({
		id: "off:0400000000039",
		source: "off",
		name: "Green lentils",
		brand: "Field & Co",
		barcode: "0400000000039",
		state: "dry",
		per100: {
			kcal: 340,
			protein: 25,
			carbs: 50,
			fat: 1.5,
			fiber: 14,
			sugars: 1.2,
			satFat: 0.3,
			salt: 0.01,
		},
	}),
	rapeseedOil: food({
		id: "ciqual:fx-rapeseed-oil",
		source: "ciqual",
		name: "Rapeseed oil",
		per100: {
			kcal: 900,
			protein: 0,
			carbs: 0,
			fat: 100,
			fiber: 0,
			sugars: 0,
			satFat: 7,
			salt: 0,
		},
		servings: [{ id: "tbsp", label: "1 tablespoon (14 g)", amount: 14 }],
	}),
	coconutMilk: food({
		id: "off:0400000000046",
		source: "off",
		name: "Light coconut milk",
		brand: "Palm Street",
		barcode: "0400000000046",
		per100: {
			kcal: 72,
			protein: 0.8,
			carbs: 1.5,
			fat: 7,
			fiber: null,
			sugars: 1.1,
			satFat: 6,
			salt: 0.05,
		},
	}),
	feta: food({
		id: "ciqual:fx-feta",
		source: "ciqual",
		name: "Feta",
		per100: {
			kcal: 276,
			protein: 16,
			carbs: 1,
			fat: 23,
			fiber: null,
			sugars: 0.5,
			satFat: 15,
			salt: 2.4,
		},
		servings: [{ id: "portion", label: "1 portion (40 g)", amount: 40 }],
	}),
	oatDrink: food({
		id: "off:0400000000053",
		source: "off",
		name: "Oat drink",
		brand: "Fenland Mill",
		barcode: "0400000000053",
		basis: "100ml",
		per100: {
			kcal: 47,
			protein: 1,
			carbs: 7,
			fat: 1.5,
			fiber: null,
			sugars: 3.5,
			satFat: 0.2,
			salt: 0.1,
		},
		servings: [{ id: "glass", label: "1 glass (200 ml)", amount: 200 }],
	}),
} satisfies Record<string, Food>;

export type FixtureFood = keyof typeof FOODS;

export interface EntrySpec {
	food: FixtureFood;
	meal: Meal;
	quantity: number;
	unit?: QuantityUnit; // default: the food's base unit
	servingId?: string | null;
	/** "HH:MM" on the wall clock, only used to order entries (stored as UTC with a +01:00 offset). */
	time?: string;
}

/** An entry as the data layer would store it, computed with entryNutrients. */
export function makeEntry(day: Day, spec: EntrySpec, n = 0): Entry {
	const f = FOODS[spec.food];
	const unit = spec.unit ?? (f.basis === "100ml" ? "ml" : "g");
	const servingId = unit === "serving" ? (spec.servingId ?? null) : null;
	const { nutrients, amount } = entryNutrients(
		f,
		spec.quantity,
		unit,
		servingId,
	);
	const serving = f.servings.find((s) => s.id === servingId);
	return {
		id: `fx-${day}-${n}`,
		day,
		meal: spec.meal,
		foodId: f.id,
		name: f.name,
		brand: f.brand,
		source: f.source,
		state: f.state,
		estimated: false,
		quantity: spec.quantity,
		unit,
		servingId,
		servingLabel: serving?.label ?? null,
		amount,
		basis: f.basis,
		nutrients,
		createdAt: new Date(
			`${day}T${spec.time ?? "12:00"}:${String(n % 60).padStart(2, "0")}+01:00`,
		).toISOString(),
		savedMealId: null,
		recipeId: null,
		batchId: null,
	};
}

/** A quick add entry (kcal and macros typed directly). */
export function makeQuickAdd(
	day: Day,
	meal: Meal,
	kcal: number,
	n = 0,
	macros: {
		protein?: number;
		carbs?: number;
		fat?: number;
		name?: string;
		estimated?: boolean;
	} = {},
): Entry {
	return {
		id: `fx-${day}-q${n}`,
		day,
		meal,
		foodId: null,
		name: macros.name ?? "Quick add",
		brand: null,
		source: "quick",
		state: null,
		estimated: macros.estimated ?? false,
		quantity: 1,
		unit: "serving",
		servingId: null,
		servingLabel: null,
		amount: null,
		basis: null,
		nutrients: {
			kcal,
			protein: macros.protein ?? 0,
			carbs: macros.carbs ?? 0,
			fat: macros.fat ?? 0,
			fiber: null,
			sugars: null,
			satFat: null,
			salt: null,
		},
		createdAt: `${day}T15:00:00.000Z`,
		savedMealId: null,
		recipeId: null,
		batchId: null,
	};
}

/** A usual day for Robin. */
export const USUAL_DAY: EntrySpec[] = [
	{ food: "skyr", meal: "breakfast", quantity: 200, time: "07:15" },
	{
		food: "oats",
		meal: "breakfast",
		quantity: 1,
		unit: "serving",
		servingId: "serving",
		time: "07:16",
	},
	{ food: "apple", meal: "breakfast", quantity: 150, time: "07:17" },
	{ food: "salmon", meal: "lunch", quantity: 125, time: "13:10" },
	{
		food: "rapeseedOil",
		meal: "lunch",
		quantity: 1,
		unit: "serving",
		servingId: "tbsp",
		time: "13:11",
	},
	{ food: "lentils", meal: "dinner", quantity: 80, time: "19:20" },
	{ food: "coconutMilk", meal: "dinner", quantity: 150, time: "19:21" },
	{ food: "feta", meal: "dinner", quantity: 40, time: "19:22" },
];

export const dayEntries = (day: Day, specs: EntrySpec[] = USUAL_DAY): Entry[] =>
	specs.map((s, i) => makeEntry(day, s, i));

/** Weigh-ins: `kgs[i]` on day from + i; null skips the day. */
export function weighIns(from: Day, kgs: (number | null)[]): WeightEntry[] {
	const out: WeightEntry[] = [];
	kgs.forEach((kg, i) => {
		if (kg === null) return;
		const day = addDays(from, i);
		out.push({ day, kg, createdAt: `${day}T06:30:00.000Z` });
	});
	return out;
}
