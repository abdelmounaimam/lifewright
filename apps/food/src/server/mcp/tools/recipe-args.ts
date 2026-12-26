// What the recipe tools and log_food share: a recipe by what they said, a way of cooking it, an ingredient
// matched like a food to log (findFood), and changes to a dish ("turkey instead of chicken", "no
// oil"). Reads only: each helper answers with what it found, a question to ask them, or a sentence
// that says what is missing; the tool decides and writes.

import { z } from "zod";

import type {
	Food,
	FoodHit,
	FoodService,
	RecipeCard,
	RecipeIngredient,
	RecipeMethodView,
	RecipeView,
} from "#/food/contract";
import { entryNutrients } from "#/food/engine/nutrients";
import { namesFood } from "#/food/engine/suggest";
import { normalise } from "#/food/text";
import { isFoodError } from "#/server/food/errors";

import { clean, dec1Trim, foodText, noValues, spokenName } from "./present";
import { bareQuantity, findFood, resolveQuantity, saysCanned } from "./resolve";
import { format } from "./service";

// ---- a recipe, by id or name ----

export type RecipeFound =
	| { kind: "found"; id: string }
	| { kind: "choose"; candidates: RecipeCard[] }
	| { kind: "none" };

/** Recipes read to them when their words fit several. */
const MAX_CHOICES = 5;

/** "poulet-curry-brocoli-riz", "the chicken yassa", "mon parmentier": exactly that name first, else every
 * recipe whose name has all their words. */
export async function findRecipe(
	svc: FoodService,
	said: string,
): Promise<RecipeFound> {
	const cards = await svc.recipes();
	const exact =
		cards.find((c) => c.id === said.trim()) ??
		cards.find((c) => normalise(c.name) === normalise(said));
	if (exact) return { kind: "found", id: exact.id };
	const words = said.replace(/\b(mon|ma|mes|my|the|recette|recipe)\b/gi, " ");
	const hits = cards.filter((c) => namesFood(words, [c.name]));
	const [only] = hits;
	if (!only) return { kind: "none" };
	return hits.length === 1
		? { kind: "found", id: only.id }
		: { kind: "choose", candidates: hits.slice(0, MAX_CHOICES) };
}

export const noRecipe = (said: string) =>
	`no recipe called "${clean(said, 60)}". Look with suggest_recipes (have: an ingredient), or try other words of its name.`;

/** "pan", "in the oven", "air fryer": one of the recipe's ways, or null. */
export function findMethod(
	recipe: RecipeView,
	said: string | undefined,
): RecipeMethodView | null {
	if (said === undefined)
		return recipe.methods.find((m) => m.id === recipe.methodId) ?? null;
	return (
		recipe.methods.find((m) => m.id === said) ??
		recipe.methods.find((m) =>
			namesFood(said, [m.label, m.id, ...m.equipment]),
		) ??
		null
	);
}

export const noMethod = (recipe: RecipeView, said: string) =>
	`${clean(recipe.name, 60)} has no "${clean(said, 40)}" way. Its ways: ${recipe.methods.map((m) => `${clean(m.label, 60)} (${m.id})`).join("; ")}.`;

// ---- an ingredient ----

/** An ingredient's short name in the recipe, else the food's, never an Open Food Facts text aloud. */
export const ingredientSpoken = (
	i: Pick<RecipeIngredient, "label">,
	food: Pick<FoodHit, "name" | "source" | "aka">,
) =>
	i.label ? clean(i.label, 60) : spokenName(food.name, food.source, food.aka);

/** The same for JSON: an Open Food Facts name stays wrapped. */
export const ingredientText = (
	i: Pick<RecipeIngredient, "label">,
	food: Pick<FoodHit, "name" | "source" | "aka">,
) =>
	i.label
		? clean(i.label, 80)
		: food.aka
			? clean(food.aka, 80)
			: foodText(food.name, food.source);

export interface SaidFood {
	food_id?: string;
	query?: string;
	brand?: string;
	quantity?: number;
	unit?: string;
}

export interface Ingredient {
	food: Food;
	/** g or ml, whatever unit they said */
	quantity: number;
	unit: "g" | "ml";
	/** their own words for it, else its name when it may be said */
	said: string;
	note: string | null;
}

export type Resolved<T> =
	| { kind: "ok"; value: T }
	/** nothing settles it: they pick */
	| { kind: "choose"; query: string; candidates: FoodHit[] }
	| { kind: "problem"; text: string };

const problem = (text: string) => ({ kind: "problem" as const, text });

/** The food they name and its weight, matched as log_food matches. */
export async function resolveIngredient(
	svc: FoodService,
	it: SaidFood,
	weighMode: "raw" | "cooked",
): Promise<Resolved<Ingredient>> {
	if ((it.food_id === undefined) === (it.query === undefined))
		return problem("give exactly one of food_id or query.");
	let id = it.food_id;
	if (id === undefined) {
		const query = it.query as string;
		const { decision: d } = await findFood(svc, {
			query,
			brand: it.brand ?? null,
			weighMode,
			canned: saysCanned(it.unit),
		});
		if (d.kind === "choose")
			return { kind: "choose", query, candidates: d.candidates };
		if (d.kind === "none")
			return problem(
				`no food matches "${clean(query, 60)}". Try other words with search_foods, or create_food from the label.`,
			);
		id = d.hit.id;
	}
	let food: Food;
	try {
		food = (await svc.food(id)).food;
	} catch (err) {
		if (!isFoodError(err)) throw err;
		return problem(
			`no food with id "${clean(id, 60)}". Find it with search_foods first.`,
		);
	}
	const said = spokenName(
		food.name,
		food.source,
		food.aka ?? (food.source === "off" ? it.query : null),
	);
	if (!food.complete) return problem(`${said} ${noValues(food)}`);
	if (it.quantity === undefined)
		return problem(`how much ${said}? Give quantity and unit.`);
	try {
		const q =
			it.unit === undefined
				? bareQuantity(food, it.quantity)
				: resolveQuantity(food, it.quantity, it.unit, () => said);
		if (!q)
			return problem(
				`${format().fmtAmount(it.quantity)} what of ${said}? Give the unit (g, or a portion it has).`,
			);
		// a recipe keeps weights: "2 tortillas" is written as their grams
		const { amount } = entryNutrients(food, q.quantity, q.unit, q.servingId);
		return {
			kind: "ok",
			value: {
				food,
				quantity: Math.round(amount * 10) / 10,
				unit: food.basis === "100ml" ? "ml" : "g",
				said,
				note: q.note,
			},
		};
	} catch (err) {
		if (isFoodError(err)) return problem(err.message);
		if (err instanceof Error && err.name === "NutrientError")
			return problem(err.message);
		throw err;
	}
}

// ---- changes to a dish ----

const foodFields = {
	food_id: z
		.string()
		.min(1)
		.max(200)
		.optional()
		.describe("The food by id (instead of query)."),
	query: z
		.string()
		.min(1)
		.max(120)
		.optional()
		.describe(
			'The food as they said it, in English or French: an ingredient of the recipe ("rice") or another one ("turkey escalope").',
		),
	brand: z
		.string()
		.min(1)
		.max(80)
		.optional()
		.describe("Only when they name a brand."),
	unit: z
		.string()
		.min(1)
		.max(40)
		.optional()
		.describe('"g", "ml", or a portion ("tablespoon", "egg").'),
};

export const ingredientArg = z.strictObject({
	...foodFields,
	quantity: z.number().finite().positive().max(5000),
	label: z
		.string()
		.trim()
		.min(1)
		.max(60)
		.optional()
		.describe(
			'Its short name in the recipe, in their language: "Chicken breast". Default: the query.',
		),
	note: z
		.string()
		.trim()
		.min(1)
		.max(80)
		.optional()
		.describe('How it goes in: "diced", "dry", "frozen".'),
});

export const changeArg = z.strictObject({
	...foodFields,
	quantity: z
		.number()
		.finite()
		.min(0)
		.max(5000)
		.optional()
		.describe(
			"The new quantity; 0 leaves the ingredient out. May be left out with instead_of (same weight as what it replaces).",
		),
	instead_of: z
		.string()
		.min(1)
		.max(120)
		.optional()
		.describe(
			'The ingredient of the recipe it replaces: "chicken" for "turkey instead of chicken".',
		),
});

/** A line of the dish the changes apply to, at the quantities they are said for. */
export interface DishLine {
	ingredient: RecipeIngredient;
	food: FoodHit;
	quantity: number;
}

export interface Changes {
	lines: RecipeIngredient[];
	/** said back: "220 g Turkey instead of Chicken breast", "without Olive oil" */
	said: string[];
}

const lineNames = (l: DishLine) =>
	[l.ingredient.label, l.food.aka, l.food.name].filter(
		(n): n is string => typeof n === "string",
	);

/** The lines of the dish they mean by a word: the one called exactly that, else every one that fits. */
function linesFor(dish: readonly DishLine[], said: string): DishLine[] {
	const exact = dish.filter((l) =>
		lineNames(l).some((n) => normalise(n) === normalise(said)),
	);
	if (exact.length === 1) return exact;
	return dish.filter((l) => namesFood(said, lineNames(l)));
}

const weight = (q: number, unit: string) => `${dec1Trim(q)} ${unit}`;

/** One change after the other, all against the dish as the recipe has it. */
export async function resolveChanges(
	svc: FoodService,
	dish: readonly DishLine[],
	changes: readonly z.infer<typeof changeArg>[],
	weighMode: "raw" | "cooked",
): Promise<Resolved<Changes>> {
	const out = new Map<string, RecipeIngredient>();
	const said: string[] = [];
	const inDish = () =>
		dish.map((l) => ingredientSpoken(l.ingredient, l.food)).join(", ");
	for (const c of changes) {
		let replaced: DishLine | null = null;
		if (c.instead_of !== undefined) {
			const hits = linesFor(dish, c.instead_of);
			const [only] = hits;
			if (!only || hits.length > 1)
				return problem(
					`${only ? "several ingredients are" : "no ingredient is"} "${clean(c.instead_of, 60)}" in this recipe. It has: ${inDish()}.`,
				);
			replaced = only;
			if (c.quantity === 0)
				return problem(
					"instead_of needs what replaces it; to leave an ingredient out, name it in query with quantity 0.",
				);
		}
		// their word for an ingredient of the dish is that ingredient ("more rice")
		const own =
			c.food_id !== undefined
				? dish.filter((l) => l.ingredient.foodId === c.food_id)
				: c.query !== undefined && !c.brand && !replaced
					? linesFor(dish, c.query)
					: [];
		if (own.length > 1)
			return {
				kind: "choose",
				query: c.query as string,
				candidates: own.map((l) => l.food),
			};
		const [line] = own;
		if (c.quantity === 0) {
			if (!line)
				return problem(
					`there is no "${clean(c.query ?? c.food_id ?? "", 60)}" to leave out. It has: ${inDish()}.`,
				);
			out.set(line.ingredient.foodId, { ...line.ingredient, quantity: 0 });
			said.push(`without ${ingredientSpoken(line.ingredient, line.food)}`);
			continue;
		}
		const same = c.quantity === undefined && replaced;
		const r = await resolveIngredient(
			svc,
			{
				...c,
				...(line ? { food_id: line.ingredient.foodId, query: undefined } : {}),
				...(same
					? { quantity: same.quantity, unit: same.ingredient.unit }
					: {}),
			},
			weighMode,
		);
		if (r.kind !== "ok") return r;
		const { food, quantity, unit } = r.value;
		// the recipe's own ingredient keeps its name there; a new one takes their words for it
		const label = line
			? line.ingredient.label
			: (food.aka ?? (c.query ? titled(c.query) : undefined));
		const name = label ?? r.value.said;
		if (replaced && replaced.ingredient.foodId !== food.id)
			out.set(replaced.ingredient.foodId, {
				...replaced.ingredient,
				quantity: 0,
			});
		out.set(food.id, {
			foodId: food.id,
			quantity,
			unit,
			...(label ? { label: clean(label, 60) } : {}),
			...(line?.ingredient.note ? { note: line.ingredient.note } : {}),
		});
		said.push(
			replaced
				? `${weight(quantity, unit)} ${clean(name, 60)} instead of ${ingredientSpoken(replaced.ingredient, replaced.food)}`
				: `${weight(quantity, unit)} ${clean(name, 60)}`,
		);
	}
	return { kind: "ok", value: { lines: [...out.values()], said } };
}

/** "chicken breast" → "Chicken breast" */
export const titled = (s: string) => {
	const t = clean(s, 60);
	return t.charAt(0).toUpperCase() + t.slice(1);
};
