// The recipe book's arithmetic and rules (contract: Recipe, RecipeCard, RecipeView). Pure: the book,
// a food lookup and the owner's equipment in, cards and views out; no I/O.
//   methodIngredients  a method's ingredient list (the base list with its adjust applied)
//   recipeCard/View    what the screens read, for one owner's equipment
//   portionLines       what logging N portions writes (quantity × portions ÷ servings, their changes applied)
//   ownRecipeProblem   what stops a recipe of their own from being saved (their choices are their: only its shape)
//   bookProblems       the book's rules, run on the real book by recipes.test.ts: every recipe passes it

import {
	EQUIPMENT,
	type Equipment,
	type Food,
	type FoodHit,
	type FoodState,
	MEALS,
	type Nutrients,
	RECIPE_PROTEINS,
	type Recipe,
	type RecipeAbout,
	type RecipeCard,
	type RecipeIngredient,
	type RecipeMethod,
	type RecipeMethodView,
	type RecipeView,
} from "../contract";
import { entryNutrients, scaleNutrients, sumNutrients } from "./nutrients";

/** A food of the book as the owner sees it: what the arithmetic needs, and the row shown in a view. */
export type RecipeFood = {
	food: Pick<Food, "basis" | "per100" | "servings" | "name" | "density">;
	hit: FoodHit;
};
export type RecipeFoods = (foodId: string) => RecipeFood | undefined;

/** Logging bounds (logRecipe). */
export const RECIPE_PORTIONS = { max: 20 } as const;

const EQUIPMENT_IDS = new Set<string>(EQUIPMENT.map((e) => e.id));

export const isEquipment = (x: string): x is Equipment => EQUIPMENT_IDS.has(x);

/** A method they can cook: every piece of its equipment is in their kitchen (no equipment: always). */
export const canCookMethod = (
	method: Pick<RecipeMethod, "equipment">,
	equipment: readonly Equipment[],
) => method.equipment.every((e) => equipment.includes(e));

/** The method a card shows: the first they can cook, else the first (the reference). */
export function shownMethod(
	recipe: Recipe,
	equipment: readonly Equipment[],
): RecipeMethod {
	const first = recipe.methods[0];
	if (!first) throw new Error(`Recipe ${recipe.id} has no method.`);
	return recipe.methods.find((m) => canCookMethod(m, equipment)) ?? first;
}

/** The ingredients of a method, whole recipe: the base list in order, each replaced by the adjust line
 * of the same food (quantity 0 removes it), then the adjust lines of new foods. */
export function methodIngredients(
	recipe: Pick<Recipe, "ingredients">,
	method: Pick<RecipeMethod, "adjust">,
): RecipeIngredient[] {
	const adjust = new Map((method.adjust ?? []).map((a) => [a.foodId, a]));
	const base = new Set(recipe.ingredients.map((i) => i.foodId));
	const out: RecipeIngredient[] = [];
	for (const i of recipe.ingredients) {
		const a = adjust.get(i.foodId);
		// an adjust line keeps the base line's label and note unless it brings its own
		const line = a ? { ...i, ...a } : i;
		if (line.quantity > 0) out.push(line);
	}
	for (const a of method.adjust ?? [])
		if (!base.has(a.foodId) && a.quantity > 0) out.push(a);
	return out;
}

/** Every food id the recipes name (base lists and adjusts), once. */
export function recipeFoodIds(book: readonly Recipe[]): string[] {
	const ids = new Set<string>();
	for (const r of book) {
		for (const i of r.ingredients) ids.add(i.foodId);
		for (const m of r.methods)
			for (const a of m.adjust ?? []) ids.add(a.foodId);
	}
	return [...ids];
}

/** What logging `portions` servings of a method writes: one line per ingredient (removed ones gone),
 * in order, quantity × portions ÷ servings. `changes` are for the portions logged: the same food takes
 * the new quantity (0: no line), another food is added after. */
export function portionLines(
	recipe: Recipe,
	method: RecipeMethod,
	portions: number,
	changes: readonly RecipeIngredient[] = [],
): { ingredient: RecipeIngredient; quantity: number }[] {
	const lines = methodIngredients(recipe, method).map((ingredient) => ({
		ingredient,
		quantity: (ingredient.quantity * portions) / recipe.servings,
	}));
	for (const c of changes) {
		const i = lines.findIndex((l) => l.ingredient.foodId === c.foodId);
		const line = { ingredient: c, quantity: c.quantity };
		if (i >= 0) lines[i] = line;
		else lines.push(line);
	}
	return lines.filter((l) => l.quantity > 0);
}

function lineNutrients(
	food: RecipeFood["food"],
	i: RecipeIngredient,
): Nutrients | null {
	try {
		return entryNutrients(food, i.quantity, i.unit, null).nutrients;
	} catch {
		return null;
	}
}

/** A method for this owner, or null when one of its foods is missing or cannot be measured that way. */
function methodView(
	recipe: Recipe,
	method: RecipeMethod,
	foods: RecipeFoods,
	equipment: readonly Equipment[],
): RecipeMethodView | null {
	const lines: RecipeMethodView["lines"] = [];
	for (const ingredient of methodIngredients(recipe, method)) {
		const f = foods(ingredient.foodId);
		if (!f) return null;
		const nutrients = lineNutrients(f.food, ingredient);
		if (!nutrients) return null;
		lines.push({ ingredient, food: f.hit, nutrients });
	}
	const totals = sumNutrients(lines.map((l) => l.nutrients));
	const { adjust: _adjust, ...rest } = method;
	return {
		...rest,
		canCook: canCookMethod(method, equipment),
		lines,
		totals,
		perServing: scaleNutrients(totals, 1 / recipe.servings),
	};
}

const FROM_THE_BOOK: RecipeAbout = {
	own: false,
	rating: null,
	lastLogged: null,
};

/** The whole recipe for this owner; null when a food of any method cannot be loaded (the screen then
 * leaves it out rather than showing wrong numbers). `methodId`: the method shown, else shownMethod. */
export function recipeView(
	recipe: Recipe,
	foods: RecipeFoods,
	equipment: readonly Equipment[],
	about: RecipeAbout = FROM_THE_BOOK,
	methodId?: string,
): RecipeView | null {
	const methods: RecipeMethodView[] = [];
	for (const m of recipe.methods) {
		const v = methodView(recipe, m, foods, equipment);
		if (!v) return null;
		methods.push(v);
	}
	const shown =
		recipe.methods.find((m) => m.id === methodId) ??
		shownMethod(recipe, equipment);
	const view = methods.find((m) => m.id === shown.id);
	if (!view) return null;
	return {
		...about,
		id: recipe.id,
		name: recipe.name,
		description: recipe.description ?? null,
		meals: [...recipe.meals],
		servings: recipe.servings,
		protein: recipe.protein,
		tags: [...recipe.tags],
		canCook: methods.some((m) => m.canCook),
		methodId: shown.id,
		minutes: shown.prepMinutes + shown.cookMinutes,
		perServing: view.perServing,
		equipment: [...shown.equipment],
		extras: [...recipe.extras],
		methods,
	};
}

/** A row of the book for this owner; null as recipeView. */
export function recipeCard(
	recipe: Recipe,
	foods: RecipeFoods,
	equipment: readonly Equipment[],
	about?: RecipeAbout,
	methodId?: string,
): RecipeCard | null {
	const v = recipeView(recipe, foods, equipment, about, methodId);
	if (!v) return null;
	const { extras: _extras, methods: _methods, ...card } = v;
	return card;
}

// ---- their own recipes ----

/** The id of a recipe of their own starts with this; a book id never does (bookProblems). */
export const OWN_RECIPE = "my-";
export const isOwnRecipeId = (id: string) => id.startsWith(OWN_RECIPE);

export const OWN_RECIPE_LIMITS = {
	name: 80,
	description: 200,
	ingredients: 30,
	extras: 20,
	methods: 4,
	steps: 20,
	step: 600,
} as const;

/** The first thing that stops a recipe of their own from being saved, as a sentence for them; null when it
 * is sound. Only its shape: what they cook, and how light it is, is their choice. */
export function ownRecipeProblem(r: Omit<Recipe, "id">): string | null {
	const L = OWN_RECIPE_LIMITS;
	if (!r.name.trim()) return "Give the recipe a name.";
	if (r.name.length > L.name)
		return `Keep the name under ${L.name} characters.`;
	if (r.meals.length === 0) return "Say which meals it is for.";
	const { min, max } = BOOK_RULES.servings;
	if (!Number.isInteger(r.servings) || r.servings < min || r.servings > max)
		return `A recipe makes ${min} to ${max} servings.`;
	if (r.ingredients.length === 0) return "Give at least one ingredient.";
	if (r.ingredients.length > L.ingredients)
		return `At most ${L.ingredients} ingredients.`;
	const ids = new Set<string>();
	for (const i of r.ingredients) {
		if (ids.has(i.foodId)) return "An ingredient is there twice.";
		ids.add(i.foodId);
		if (!Number.isFinite(i.quantity) || i.quantity <= 0)
			return "Every ingredient needs a quantity above 0.";
	}
	if (r.methods.length === 0) return "Say how it is made.";
	if (r.methods.length > L.methods)
		return `At most ${L.methods} ways of cooking it.`;
	const methods = new Set<string>();
	for (const m of r.methods) {
		if (methods.has(m.id)) return "Two ways of cooking it have the same id.";
		methods.add(m.id);
		if (!m.label.trim()) return "Every way of cooking it needs a name.";
		if (!m.steps.some((s) => s.trim())) return "Give at least one step.";
		for (const [n, b] of [
			[m.prepMinutes, BOOK_RULES.prepMinutes],
			[m.cookMinutes, BOOK_RULES.cookMinutes],
		] as const)
			if (!Number.isFinite(n) || n < b.min || n > b.max)
				return `Times go up to ${BOOK_RULES.prepMinutes.max} minutes of preparation and ${BOOK_RULES.cookMinutes.max} of cooking.`;
	}
	return null;
}

// ---- the book's rules ----

/** A Ciqual row as src/food/data/ciqual.json has it (CiqualRow): what the rules read. */
export interface BookFoodRow {
	code: number;
	name: string;
	kcal: number | null;
	protein: number | null;
	carbs: number | null;
	fat: number | null;
	fiber?: number | null;
	alcohol: number | null;
	state: FoodState;
	/** Ciqual is per 100 g: absent means "100g". */
	basis?: Food["basis"];
}

export const BOOK_RULES = {
	servings: { min: 1, max: 8 },
	prepMinutes: { min: 0, max: 60 },
	cookMinutes: { min: 0, max: 180 },
	/** per serving, every method */
	kcal: { min: 150, max: 950 },
	/** recipes that fit lunch or dinner */
	main: { protein: 30, proteinPer100Kcal: 6 },
	/** breakfast or snack only */
	light: { protein: 15, proteinPer100Kcal: 5 },
	/** % vol above which a food is an alcoholic drink */
	alcohol: 0.5,
} as const;

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MEAL_IDS = new Set<string>(MEALS.map((m) => m.id));
const PROTEINS = new Set<string>(RECIPE_PROTEINS);
const TAGS = new Set<string>(["box", "no_cook", "vegetarian"]);
const MEAT_OR_FISH = new Set<string>(["chicken", "beef", "turkey", "fish"]);

// Pork, by name. The name is only lower cased, accents kept: "pâté" is charcuterie, "pâte" and "pâtes"
// (dough, pasta) are not, and only the accent tells them apart. Words that are pork whatever follows:
const PORK_ALWAYS =
	/(?<!\p{L})(porc\p{L}*|cochons?|lard|lards|lardons?|saindoux|gélatines?|pancetta|coppa|mortadelles?|andouilles?|andouillettes?|boudins?|rosettes?|salamis?|cervelas|rillons|grattons|fromage de tête|croque-monsieur|carbonara|choucroute garnie|cassoulet|quiche lorraine|petit salé|flammekueche|tarte flambée)(?!\p{L})/u;
// Ham, unless turkey, chicken or poultry ham ("Jambon de dinde ou blanc de dinde en tranche"):
const PORK_HAM =
	/(?<!\p{L})jambon(s|neau|neaux)?(?!\p{L})(?! (de |d')?(dinde|poulet|volaille))/u;
// Pork by default, but also made of poultry, fish or plants: refused unless the name says which.
const PORK_UNLESS =
	/(?<!\p{L})(bacon|saucisses?|saucissons?|chorizos?|knacks?|francfort|strasbourg|chipolatas?|diots?|morteau|montbéliard|pâtés?(?! impérial)|rillettes|galantine|terrine de campagne)(?!\p{L})/u;
const NOT_PORK =
	/(?<!\p{L})(volailles?|poulet|dinde|canard|oie|végétale?s?|végan|tofu|seitan|saumon|thon|maquereau|sardines?|crabe|poisson|truite)(?!\p{L})/u;

/** True when a food's name says pork (porc, jambon, lardons, saucisson, chorizo, pâté...), without
 * refusing poultry ham, poultry sausages, fish rillettes or plant based ones. The exception is read in
 * the same part of the name (between commas and brackets): "Paëlla (poulet fruit de mer, chorizo,
 * colin)" has chicken, and pork too. */
export function isPorkName(name: string): boolean {
	const s = name.toLowerCase();
	if (PORK_ALWAYS.test(s) || PORK_HAM.test(s)) return true;
	return s
		.split(/[,()]/)
		.some((part) => PORK_UNLESS.test(part) && !NOT_PORK.test(part));
}

function rowNutrients(row: BookFoodRow): Nutrients | null {
	if (
		row.kcal === null ||
		row.protein === null ||
		row.carbs === null ||
		row.fat === null
	)
		return null;
	return {
		kcal: row.kcal,
		protein: row.protein,
		carbs: row.carbs,
		fat: row.fat,
		fiber: row.fiber ?? null,
		sugars: null,
		satFat: null,
		salt: null,
	};
}

/** Every broken rule of the book, as sentences naming the recipe (empty: the book is right). */
export function bookProblems(
	book: readonly Recipe[],
	ciqual: readonly BookFoodRow[],
): string[] {
	const out: string[] = [];
	const rows = new Map(ciqual.map((r) => [`ciqual:${r.code}`, r]));
	const ids = new Set<string>();
	for (const r of book) {
		const at = `${r.id || "(no id)"}:`;
		const say = (msg: string) => out.push(`${at} ${msg}`);
		if (!KEBAB.test(r.id)) say("the id is not kebab-case");
		if (isOwnRecipeId(r.id)) say(`an id in ${OWN_RECIPE} is an owner's`);
		if (ids.has(r.id)) say("the id is used twice");
		ids.add(r.id);
		if (!r.name.trim()) say("no name");
		if (
			!Number.isInteger(r.servings) ||
			r.servings < BOOK_RULES.servings.min ||
			r.servings > BOOK_RULES.servings.max
		)
			say(`servings must be an integer from 1 to 8 (${r.servings})`);
		if (r.meals.length === 0) say("no meal");
		for (const m of r.meals) if (!MEAL_IDS.has(m)) say(`unknown meal ${m}`);
		if (new Set(r.meals).size !== r.meals.length) say("a meal is listed twice");
		if (!PROTEINS.has(r.protein)) say(`unknown protein ${r.protein}`);
		for (const t of r.tags) if (!TAGS.has(t)) say(`unknown tag ${t}`);
		if (r.extras.some((x) => !x.trim())) say("an empty extra");
		if (r.methods.length === 0) say("no method");
		if (r.tags.includes("vegetarian") && MEAT_OR_FISH.has(r.protein))
			say(`tagged vegetarian with protein ${r.protein}`);
		const noCook = r.methods.every((m) => m.equipment.length === 0);
		if (r.tags.includes("no_cook") !== (r.methods.length > 0 && noCook))
			say(
				r.tags.includes("no_cook")
					? "tagged no_cook but a method needs equipment"
					: "every method is without equipment: tag it no_cook",
			);

		// ingredients, base list and adjusts
		const foodOk = new Map<string, boolean>();
		const checkList = (
			list: readonly RecipeIngredient[],
			where: string,
			allowZero: boolean,
		) => {
			const seen = new Set<string>();
			for (const i of list) {
				const what = `${where} ${i.foodId}`;
				if (seen.has(i.foodId)) say(`${what} is listed twice`);
				seen.add(i.foodId);
				if (
					!Number.isFinite(i.quantity) ||
					(allowZero ? i.quantity < 0 : i.quantity <= 0)
				)
					say(
						`${what}: quantity must be ${allowZero ? "0 or more" : "above 0"}`,
					);
				if (!/^ciqual:\d+$/.test(i.foodId)) {
					say(`${what}: the book only uses Ciqual foods (ciqual:<code>)`);
					foodOk.set(i.foodId, false);
					continue;
				}
				const row = rows.get(i.foodId);
				if (!row) {
					say(`${what}: not in the Ciqual data`);
					foodOk.set(i.foodId, false);
					continue;
				}
				const problems: string[] = [];
				if (!rowNutrients(row)) problems.push("a macro is unknown");
				const unit = (row.basis ?? "100g") === "100ml" ? "ml" : "g";
				if (i.unit !== unit)
					problems.push(`measured in ${unit}, not ${i.unit}`);
				if (row.state === "cooked")
					problems.push("cooked: the book is weighed raw, dry or drained");
				if ((row.alcohol ?? 0) > BOOK_RULES.alcohol)
					problems.push("contains alcohol");
				if (isPorkName(row.name)) problems.push("pork");
				for (const p of problems) say(`${what} (${row.name}): ${p}`);
				foodOk.set(
					i.foodId,
					(foodOk.get(i.foodId) ?? true) && !problems.length,
				);
			}
		};
		checkList(r.ingredients, "ingredient", false);

		const methodIds = new Set<string>();
		for (const m of r.methods) {
			const mat = `method ${m.id || "(no id)"}`;
			if (!KEBAB.test(m.id)) say(`${mat}: the id is not kebab-case`);
			if (methodIds.has(m.id)) say(`${mat}: the id is used twice`);
			methodIds.add(m.id);
			if (!m.label.trim()) say(`${mat}: no label`);
			// read as plain strings: the book is typed, but the rule holds for any data
			const named: readonly string[] = m.equipment;
			for (const e of named)
				if (!isEquipment(e)) say(`${mat}: unknown equipment ${e}`);
			if (new Set(m.equipment).size !== m.equipment.length)
				say(`${mat}: a piece of equipment is listed twice`);
			const minSteps = m.equipment.length === 0 ? 1 : 2;
			if (m.steps.filter((s) => s.trim()).length < minSteps)
				say(`${mat}: at least ${minSteps} steps`);
			if (m.steps.some((s) => !s.trim())) say(`${mat}: an empty step`);
			const inRange = (v: number, b: { min: number; max: number }) =>
				Number.isFinite(v) && v >= b.min && v <= b.max;
			if (!inRange(m.prepMinutes, BOOK_RULES.prepMinutes))
				say(`${mat}: prep minutes must be 0 to 60`);
			if (!inRange(m.cookMinutes, BOOK_RULES.cookMinutes))
				say(`${mat}: cook minutes must be 0 to 180`);
			checkList(m.adjust ?? [], `${mat} adjust`, true);

			// nutrition per serving, only when every food of the method is sound
			const list = methodIngredients(r, m);
			if (
				r.servings < 1 ||
				list.length === 0 ||
				!list.every((i) => foodOk.get(i.foodId))
			)
				continue;
			const parts: Nutrients[] = [];
			for (const i of list) {
				const row = rows.get(i.foodId);
				const per100 = row && rowNutrients(row);
				if (!row || !per100) continue;
				parts.push(
					entryNutrients(
						{
							basis: row.basis ?? "100g",
							per100,
							servings: [],
							name: row.name,
						},
						i.quantity,
						i.unit,
						null,
					).nutrients,
				);
			}
			const one = scaleNutrients(sumNutrients(parts), 1 / r.servings);
			const kcal = Math.round(one.kcal);
			const protein = Math.round(one.protein * 10) / 10;
			if (one.kcal < BOOK_RULES.kcal.min || one.kcal > BOOK_RULES.kcal.max)
				say(`${mat}: ${kcal} kcal a serving, must be 150 to 950`);
			const main = r.meals.some((x) => x === "lunch" || x === "dinner");
			const need = main ? BOOK_RULES.main : BOOK_RULES.light;
			if (one.protein < need.protein)
				say(
					`${mat}: ${protein} g of protein a serving, at least ${need.protein}`,
				);
			const per100Kcal = one.kcal > 0 ? (one.protein / one.kcal) * 100 : 0;
			if (per100Kcal < need.proteinPer100Kcal)
				say(
					`${mat}: ${Math.round(per100Kcal * 10) / 10} g of protein per 100 kcal, at least ${need.proteinPer100Kcal}`,
				);
		}
	}
	return out;
}
