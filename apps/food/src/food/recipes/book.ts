// The recipe book: shipped with the app, the same for everyone, read only (contract: Recipe). Its text
// was written for this app. Names, steps and notes are in French in the files by meal and in English in
// english.ts: bookFor gives the one the person reads. Quantities are for the whole recipe, weighed raw,
// dry or drained as the Ciqual food says; kcal and macros are computed from the foods, never typed.
// Every recipe passes bookProblems (engine/recipes.ts), checked by engine/recipes.test.ts on the real
// Ciqual file. A recipe's id is stable forever: logged entries keep it.
//
// The recipes live by meal in this folder: breakfasts.ts, mains-meat.ts (chicken, turkey, beef),
// mains-fish-veg.ts (fish, eggs, legumes), snacks.ts; ingredients.ts has g() and the shared Ciqual codes.
// Adding a recipe: one object in the file of its meal, ingredients with g(code, quantity, label, note),
// codes from src/food/data/ciqual.json (`foods[].code`), its English in english.ts, then the recipe
// test files (engine/recipes.test.ts, server/food/recipes.test.ts).

import type { Recipe, RecipeIngredient } from "#/food/contract";

import type { FoodLanguage } from "../language";
import { BREAKFASTS } from "./breakfasts";
import { ENGLISH, ENGLISH_INGREDIENTS } from "./english";
import { EGG_MAINS, FISH_MAINS, LEGUME_MAINS } from "./mains-fish-veg";
import { BEEF_MAINS, CHICKEN_MAINS, TURKEY_MAINS } from "./mains-meat";
import { SNACKS } from "./snacks";

/** The book in reading order, in French: breakfasts, mains grouped by protein, snacks. */
export const RECIPES: Recipe[] = [
	...BREAKFASTS,
	...CHICKEN_MAINS,
	...TURKEY_MAINS,
	...BEEF_MAINS,
	...FISH_MAINS,
	...EGG_MAINS,
	...LEGUME_MAINS,
	...SNACKS,
];

const words = (s: string | undefined) =>
	s === undefined ? undefined : (ENGLISH_INGREDIENTS[s] ?? s);

function inEnglish(r: Recipe): Recipe {
	const en = ENGLISH[r.id];
	if (!en) return r;
	const line = (i: RecipeIngredient): RecipeIngredient => ({
		...i,
		...(i.label ? { label: words(i.label) } : {}),
		...(i.note ? { note: words(i.note) } : {}),
	});
	return {
		...r,
		name: en.name,
		description: en.description,
		extras: en.extras,
		ingredients: r.ingredients.map(line),
		methods: r.methods.map((m) => {
			const [label, ...steps] = en.methods[m.id] ?? [m.label, ...m.steps];
			return {
				...m,
				label,
				steps,
				...(m.adjust ? { adjust: m.adjust.map(line) } : {}),
			};
		}),
	};
}

const IN_ENGLISH = RECIPES.map(inEnglish);

/** The book in the language the person reads their foods in. */
export const bookFor = (language: FoodLanguage): readonly Recipe[] =>
	language === "fr" ? RECIPES : IN_ENGLISH;
