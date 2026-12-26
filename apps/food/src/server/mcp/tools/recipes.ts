// The recipe tools: suggest_recipes (what to cook, the same picks as the Today screen), get_recipe (the
// ingredients and steps of one, for the servings asked), save_recipe (one of their own: every ingredient
// matched to a food, so it logs like the book's), rate_recipe (keep or drop). Logging one is log_food.

import { addDays } from "@lifewright/app/dates";
import { z } from "zod";

import {
	EQUIPMENT,
	type Equipment,
	RECIPE_PROTEINS,
	type RecipeCard,
	type RecipeIngredient,
	type RecipeMethod,
	type RecipeView,
	type SaveRecipeInput,
} from "#/food/contract";
import { scaleNutrients } from "#/food/engine/nutrients";
import {
	BOOK_RULES,
	isOwnRecipeId,
	OWN_RECIPE_LIMITS,
} from "#/food/engine/recipes";
import { SUGGEST } from "#/food/engine/suggest";
import { normalise } from "#/food/text";

import { DELETE, data, defineTool, fail, READ, WRITE } from "../define";
import { dayArg } from "./dates";
import { listText, mealArg } from "./log";
import {
	choicesSpoken,
	clean,
	grams,
	hitJson,
	kcal,
	nutrientsJson,
	r0,
	r1,
	whenText,
} from "./present";
import {
	changeArg,
	findMethod,
	findRecipe,
	ingredientArg,
	ingredientSpoken,
	ingredientText,
	noMethod,
	noRecipe,
	resolveChanges,
	resolveIngredient,
	titled,
} from "./recipe-args";
import { service, today as todayOf } from "./service";

/** Suggestions look this far ahead ("Tuesday evening"); the diary itself stops at tomorrow. */
const PLAN_AHEAD_DAYS = 14;

const LABEL: Record<Equipment, string> = Object.fromEntries(
	EQUIPMENT.map((e) => [e.id, e.label.toLowerCase()]),
) as Record<Equipment, string>;

const minutes = (n: number) => `${Math.round(n)} min`;

/** "Chicken yassa with rice (763 kcal, 62 g protein, 50 min)" */
const cardSpoken = (c: RecipeCard) =>
	`${clean(c.name, 80)} (${kcal(c.perServing.kcal)}, ${grams(c.perServing.protein)} protein, ${minutes(c.minutes)})`;

const cardJson = (c: RecipeCard) => ({
	recipe_id: c.id,
	name: clean(c.name, 80),
	their_own: c.own,
	meals: c.meals,
	servings: c.servings,
	per_serving: nutrientsJson(c.perServing),
	minutes: c.minutes,
	method_id: c.methodId,
	equipment: c.equipment,
	can_cook: c.canCook,
	tags: c.tags,
	rating: c.rating,
	last_logged: c.lastLogged,
});

/** Several recipes fit their words: they pick, nothing was done. */
export const recipeChoice = (said: string, candidates: RecipeCard[]) =>
	data(
		`Which recipe is "${clean(said, 60)}"? ${candidates.map((c, i) => `${i + 1}) ${cardSpoken(c)}`).join(" ")}`,
		{
			status: "needs_choice",
			candidates: candidates.map(cardJson),
			next: "Ask them which one, then call again with its recipe_id as the recipe.",
		},
	);

const recipeArg = z
	.string()
	.min(1)
	.max(120)
	.describe(
		'The recipe by its recipe_id or its name as they say it: "the cottage pie", "chicken yassa".',
	);

export const suggestRecipesTool = defineTool({
	name: "suggest_recipes",
	title: "Suggest recipes",
	description:
		'What they could cook, from their recipe book: "what should I eat tonight?", "something quick for lunch", "I have chicken and courgettes", "what can I make with tuna?". Picks three recipes for one meal, best first, each with why: what fits in that meal\'s share of the calories and protein left, with their kitchen, what they keep, and not what they just had. The same picks as the Today screen. Pass have with what they say they have at home, and max_minutes when they are short of time. "Something else": call again with exclude, the ids already said. Logs nothing: once they have eaten, log_food with recipe.',
	inputSchema: {
		meal: mealArg
			.optional()
			.describe(
				"Default: their next meal with nothing logged (a snack only at snack time).",
			),
		date: dayArg
			.optional()
			.describe("YYYY-MM-DD, up to two weeks ahead. Default: today."),
		max_minutes: z
			.number()
			.finite()
			.positive()
			.max(300)
			.optional()
			.describe("Preparation and cooking together."),
		have: z
			.array(z.string().trim().min(1).max(60))
			.max(20)
			.optional()
			.describe(
				'What they have or want to use, in English or French, one food each: ["chicken", "courgettes"]. Also "fish", "meat", "poultry", "legumes". Only recipes using at least one come back.',
			),
		exclude: z
			.array(z.string().min(1).max(200))
			.max(100)
			.optional()
			.describe("recipe_ids already suggested, to get others."),
		limit: z.number().int().min(1).max(SUGGEST.maxLimit).optional(),
	},
	annotations: READ,
	run: async (args) => {
		const svc = service();
		const today = todayOf();
		const day = args.date ?? todayOf();
		if (day < addDays(today, -1) || day > addDays(today, PLAN_AHEAD_DAYS))
			return fail(
				`Suggestions go from today to ${PLAN_AHEAD_DAYS} days ahead. Check the date with them.`,
			);
		const s = await svc.suggestRecipes({
			day,
			meal: args.meal,
			maxMinutes: args.max_minutes,
			have: args.have,
			exclude: args.exclude,
			limit: args.limit,
		});
		const { budget } = s;
		const share =
			budget.kcal === null
				? ""
				: ` (about ${kcal(Math.round(budget.kcal / 10) * 10)}${budget.protein ? ` and ${grams(budget.protein)} protein` : ""} for this meal)`;
		const at = `${s.meal}${whenText(day, today)}`;
		const none = s.unmatched.length
			? ` No recipe for ${s.meal} uses ${listText(s.unmatched.map((x) => clean(x, 40)))}.`
			: "";
		const json = {
			status: s.picks.length ? "ok" : "none",
			date: s.day,
			meal: s.meal,
			meal_share: { kcal: r0(budget.kcal), protein_g: r1(budget.protein) },
			picks: s.picks.map((p) => ({
				...cardJson(p.card),
				why: p.reasons,
				uses: p.uses.map((u) => clean(u, 60)),
			})),
			not_in_any_recipe: s.unmatched.map((u) => clean(u, 60)),
			more: s.more,
		};
		if (s.picks.length === 0)
			return data(
				none
					? none.trim()
					: `No ${args.exclude?.length ? "other " : ""}recipe in the book fits ${at}${args.max_minutes ? ` in ${minutes(args.max_minutes)}` : ""}.`,
				{
					...json,
					next: "Say it, then offer to loosen what they asked (time, ingredients), or to write a recipe with them and save it with save_recipe.",
				},
			);
		return data(
			`For ${at}${share}: ${s.picks.map((p, i) => `${i + 1}) ${cardSpoken(p.card)}, ${p.reasons.join(", ")}.`).join(" ")}${none}`,
			{
				...json,
				next: "Say the picks with their why. They pick one: get_recipe for the ingredients and steps. Once they have eaten: log_food with recipe.",
			},
		);
	},
});

/** An ingredient line for `servings` of a recipe written for `of`. */
const scaled = (q: number, servings: number, of: number) =>
	Math.max(1, Math.round((q * servings) / of));

export const getRecipe = defineTool({
	name: "get_recipe",
	title: "Read a recipe",
	description:
		'One recipe, ready to cook: the ingredients weighed for the servings asked, what else it needs (spices, not counted), the steps, the times, and what one serving gives. "How do I make the cottage pie?", "the ingredients of the chicken yassa for 4", "and in the oven?" (method). When they are cooking, give them the steps one or two at a time and wait for them. Several recipes with those words: needs_choice. Logs nothing.',
	inputSchema: {
		recipe: recipeArg,
		servings: z
			.number()
			.int()
			.min(1)
			.max(12)
			.optional()
			.describe("How many servings to cook. Default: the recipe's."),
		method: z
			.string()
			.min(1)
			.max(60)
			.optional()
			.describe(
				'Another way of cooking it, by id or word: "oven", "air fryer", "pan". Default: the one their kitchen allows.',
			),
	},
	annotations: READ,
	run: async (args) => {
		const svc = service();
		const found = await findRecipe(svc, args.recipe);
		if (found.kind === "choose")
			return recipeChoice(args.recipe, found.candidates);
		if (found.kind === "none") return fail(`There is ${noRecipe(args.recipe)}`);
		const r = await svc.recipe(found.id);
		const m = findMethod(r, args.method);
		if (!m) return fail(noMethod(r, args.method ?? ""));
		const servings = args.servings ?? r.servings;
		const lines = m.lines.map((l) => ({
			...l,
			quantity: scaled(l.ingredient.quantity, servings, r.servings),
		}));
		const kitchen = m.canCook ? [] : (await svc.settings()).equipment;
		const misses = m.equipment
			.filter((e) => !kitchen.includes(e))
			.map((e) => LABEL[e]);
		const spoken = lines.map(
			(l) =>
				`${l.quantity} ${l.ingredient.unit} ${ingredientSpoken(l.ingredient, l.food)}${l.ingredient.note ? ` (${clean(l.ingredient.note, 40)})` : ""}`,
		);
		return data(
			`${clean(r.name, 80)}, ${clean(m.label, 60).toLowerCase()}, for ${servings}: ${minutes(m.prepMinutes + m.cookMinutes)}. ${spoken.join(", ")}.${r.extras.length ? ` Also ${r.extras.map((x) => clean(x, 40).toLowerCase()).join(", ")}.` : ""} One serving: ${kcal(m.perServing.kcal)}, ${grams(m.perServing.protein)} protein.${m.canCook ? "" : ` Their kitchen has no ${listText(misses)} for it.`}`,
			{
				status: "ok",
				recipe_id: r.id,
				name: clean(r.name, 80),
				description: r.description ? clean(r.description, 200) : null,
				their_own: r.own,
				meals: r.meals,
				for_servings: servings,
				recipe_servings: r.servings,
				method: {
					id: m.id,
					label: clean(m.label, 60),
					equipment: m.equipment,
					can_cook: m.canCook,
					prep_minutes: m.prepMinutes,
					cook_minutes: m.cookMinutes,
				},
				ingredients: lines.map((l) => ({
					food_id: l.ingredient.foodId,
					name: ingredientText(l.ingredient, l.food),
					quantity: l.quantity,
					unit: l.ingredient.unit,
					state: l.food.state,
					note: l.ingredient.note ? clean(l.ingredient.note, 80) : null,
				})),
				extras_not_counted: r.extras.map((x) => clean(x, 60)),
				steps: m.steps.map((x) => clean(x, OWN_RECIPE_LIMITS.step)),
				...(servings === r.servings
					? {}
					: {
							steps_note: `The steps are written for ${r.servings}: use the quantities above.`,
						}),
				per_serving: nutrientsJson(m.perServing),
				whole_dish: nutrientsJson(scaleNutrients(m.perServing, servings)),
				other_methods: r.methods
					.filter((x) => x.id !== m.id)
					.map((x) => ({
						id: x.id,
						label: clean(x.label, 60),
						equipment: x.equipment,
						can_cook: x.canCook,
						minutes: x.prepMinutes + x.cookMinutes,
						per_serving: nutrientsJson(x.perServing),
					})),
				rating: r.rating,
				last_logged: r.lastLogged,
			},
		);
	},
});

// ---- save_recipe ----

const methodArg = z.strictObject({
	label: z
		.string()
		.trim()
		.min(1)
		.max(60)
		.describe('In their language: "In a pan", "In the oven".'),
	equipment: z
		.array(z.enum(EQUIPMENT.map((e) => e.id) as [Equipment, ...Equipment[]]))
		.max(EQUIPMENT.length)
		.describe("Everything it needs; empty when nothing is cooked."),
	prep_minutes: z.number().finite().min(0).max(BOOK_RULES.prepMinutes.max),
	cook_minutes: z.number().finite().min(0).max(BOOK_RULES.cookMinutes.max),
	steps: z
		.array(z.string().trim().min(1).max(OWN_RECIPE_LIMITS.step))
		.min(1)
		.max(OWN_RECIPE_LIMITS.steps)
		.describe(
			"In their language, short, in order, with heat and times: what to do, what to look for.",
		),
});

/** Ids made of the labels ("in-the-oven"), so they can ask for a way by its words. */
function withIds(list: z.infer<typeof methodArg>[]): RecipeMethod[] {
	const used = new Set<string>();
	return list.map((m, i) => {
		const slug = normalise(m.label).replace(/ /g, "-").slice(0, 40);
		const id = slug && !used.has(slug) ? slug : `way-${i + 1}`;
		used.add(id);
		return {
			id,
			label: m.label,
			equipment: [...new Set(m.equipment)],
			prepMinutes: m.prep_minutes,
			cookMinutes: m.cook_minutes,
			steps: m.steps,
		};
	});
}

/** A recipe read back as what saves it: the ways that share the shown one's ingredients (a recipe of
 * their own has one list for all its ways). */
function asInput(r: RecipeView): SaveRecipeInput {
	const shown = r.methods.find((m) => m.id === r.methodId) ?? r.methods[0];
	const key = (m: RecipeView["methods"][number] | undefined) =>
		JSON.stringify(
			m?.lines.map((l) => [l.ingredient.foodId, l.ingredient.quantity]),
		);
	return {
		name: r.name,
		description: r.description,
		meals: r.meals,
		servings: r.servings,
		ingredients: (shown?.lines ?? []).map((l) => l.ingredient),
		extras: r.extras,
		methods: r.methods
			.filter((m) => key(m) === key(shown))
			.map((m) => ({
				id: m.id,
				label: m.label,
				equipment: m.equipment,
				prepMinutes: m.prepMinutes,
				cookMinutes: m.cookMinutes,
				steps: m.steps,
			})),
		protein: r.protein,
		vegetarian: r.tags.includes("vegetarian"),
		box: r.tags.includes("box"),
	};
}

/** The list with the changes in it: what replaces an ingredient takes its place. */
function changedList(
	list: readonly RecipeIngredient[],
	changes: readonly RecipeIngredient[],
): RecipeIngredient[] {
	const known = new Set(list.map((i) => i.foodId));
	const added = changes.filter((c) => !known.has(c.foodId));
	const out: RecipeIngredient[] = [];
	for (const i of list) {
		const at = changes.findIndex((c) => c.foodId === i.foodId);
		const change = changes[at];
		if (!change) out.push(i);
		else if (change.quantity > 0) out.push(change);
		else {
			// resolveChanges puts the new food right after the one it replaces
			const next = changes[at + 1];
			if (next && added.includes(next))
				out.push(...added.splice(added.indexOf(next), 1));
		}
	}
	return [...out, ...added];
}

export const saveRecipe = defineTool({
	name: "save_recipe",
	title: "Save a recipe",
	description:
		'Saves a recipe of their own in their book, beside the ones that come with the app: their dish as they dictate it, or one you write together. Each ingredient is matched to a food like log_food does, so the calories are computed, never given. If one is ambiguous, NOTHING is saved and the answer is needs_choice: ask them, then call again with that food_id. A new one needs name, meals, servings, ingredients, methods and protein. To keep their version of an existing one ("keep the yassa, but with turkey"): based_on the recipe, with changes and a new name; give methods again when the steps name what changed. To correct one of their own: recipe_id and only what changes. "Delete my recipe": recipe_id and delete: true (undone with restore: true). When they dictate it, save at once and read back the first line; when you write it, tell them the dish in two lines first and save on their yes.',
	inputSchema: {
		recipe_id: z
			.string()
			.min(1)
			.max(200)
			.optional()
			.describe("One of their own recipes, to correct, delete or restore."),
		based_on: recipeArg
			.optional()
			.describe(
				"A recipe (theirs or the book's) to start a new one from: what is not given is taken from it.",
			),
		name: z
			.string()
			.trim()
			.min(1)
			.max(OWN_RECIPE_LIMITS.name)
			.optional()
			.describe('In their language: "Lamb stew with white beans".'),
		description: z
			.string()
			.trim()
			.max(OWN_RECIPE_LIMITS.description)
			.optional()
			.describe("One line, in their language."),
		meals: z.array(mealArg).min(1).max(4).optional(),
		servings: z
			.number()
			.int()
			.min(1)
			.max(BOOK_RULES.servings.max)
			.optional()
			.describe("How many servings the quantities make."),
		ingredients: z
			.array(ingredientArg)
			.min(1)
			.max(OWN_RECIPE_LIMITS.ingredients)
			.optional()
			.describe(
				"All of them, weighed for the WHOLE recipe, raw or dry (meat raw, rice and pasta dry). Oil and butter count: list them here. What they count by the piece (an onion, an egg) goes in grams, its usual weight. Replaces the list when correcting.",
			),
		changes: z
			.array(changeArg)
			.min(1)
			.max(15)
			.optional()
			.describe(
				"With based_on or recipe_id, instead of ingredients: only what differs, weighed for the whole recipe.",
			),
		extras: z
			.array(z.string().trim().min(1).max(60))
			.max(OWN_RECIPE_LIMITS.extras)
			.optional()
			.describe(
				'What is not counted, in their language: spices, salt, herbs: ["Cumin", "Salt"].',
			),
		methods: z
			.array(methodArg)
			.min(1)
			.max(OWN_RECIPE_LIMITS.methods)
			.optional()
			.describe(
				"One or more ways to cook it, with the same ingredients; the usual one first.",
			),
		protein: z
			.enum(RECIPE_PROTEINS)
			.optional()
			.describe("Its main source of protein, to vary the suggestions."),
		vegetarian: z.boolean().optional(),
		keeps_for_tomorrow: z
			.boolean()
			.optional()
			.describe("true when it keeps a day and reheats well (lunch box)."),
		delete: z.literal(true).optional(),
		restore: z.literal(true).optional(),
	},
	annotations: DELETE,
	run: async (args) => {
		const svc = service();
		const { recipe_id: id, based_on } = args;
		if (id !== undefined && !isOwnRecipeId(id))
			return fail(
				"Recipes of the book do not change. To keep their version of one, call again with based_on instead of recipe_id.",
			);
		if (args.delete || args.restore) {
			const others = Object.keys(args).filter(
				(k) => k !== "recipe_id" && args[k as keyof typeof args] !== undefined,
			);
			if (id === undefined || others.length > 1)
				return fail("delete and restore go alone, with recipe_id.");
			if (args.restore) {
				const back = await svc.restoreRecipe(id);
				return data(`Put back ${cardSpoken(back)}.`, {
					status: "restored",
					...cardJson(back),
				});
			}
			const gone = await svc.recipe(id);
			await svc.deleteRecipe(id);
			return data(
				`Deleted ${clean(gone.name, 80)} from their recipes. Meals already logged from it stay.`,
				{
					status: "deleted",
					recipe_id: id,
					undo: { recipe_id: id, restore: true },
				},
			);
		}
		if (id !== undefined && based_on !== undefined)
			return fail("Give recipe_id (correct it) or based_on (a new one).");
		if (args.ingredients && args.changes)
			return fail("Give ingredients (the whole list) or changes, not both.");

		let from: RecipeView | null = null;
		if (id !== undefined) from = await svc.recipe(id);
		else if (based_on !== undefined) {
			const found = await findRecipe(svc, based_on);
			if (found.kind === "choose")
				return recipeChoice(based_on, found.candidates);
			if (found.kind === "none")
				return fail(`There is ${noRecipe(based_on)} Nothing was saved.`);
			from = await svc.recipe(found.id);
		}
		const base = from ? asInput(from) : null;
		const missing = base
			? based_on !== undefined && !args.name
				? ["name"]
				: []
			: (
					[
						"name",
						"meals",
						"servings",
						"ingredients",
						"methods",
						"protein",
					] as const
				).filter((k) => args[k] === undefined);
		if (missing.length)
			return fail(
				`A new recipe needs ${listText([...missing])}. Nothing was saved.`,
			);
		if (args.changes && !base)
			return fail("changes go with based_on or recipe_id.");

		// a second recipe of theirs with the same name would be a copy they did not ask for
		const name = args.name ?? base?.name ?? "";
		const twin = (await svc.recipes()).find(
			(c) => c.own && c.id !== id && normalise(c.name) === normalise(name),
		);
		if (twin)
			return data(
				`They already have a recipe called ${cardSpoken(twin)}. Nothing was saved.`,
				{
					status: "exists",
					...cardJson(twin),
					next: "To change that one, call again with its recipe_id. To keep both, give another name.",
				},
			);

		const { weighMode } = await svc.settings();
		const notes: string[] = [];
		const problems: string[] = [];
		const choices: { item: number; query: string; foods: unknown[] }[] = [];
		const asks: string[] = [];
		const ask = (item: number, r: Extract<Pick1, { kind: "choose" }>) => {
			asks.push(
				`"${clean(r.query, 60)}": ${choicesSpoken(r.candidates)
					.map((c, i) => `${i + 1}) ${c}`)
					.join(" ")}`,
			);
			choices.push({
				item,
				query: clean(r.query, 120),
				foods: r.candidates.map((h) => hitJson(h)),
			});
		};
		let ingredients: RecipeIngredient[] = base?.ingredients ?? [];
		let changed: string[] = [];
		if (args.ingredients) {
			const list = new Map<string, RecipeIngredient>();
			for (const [i, it] of args.ingredients.entries()) {
				const r = await resolveIngredient(svc, it, weighMode);
				if (r.kind === "problem")
					problems.push(`Ingredient ${i + 1}: ${r.text}`);
				else if (r.kind === "choose") ask(i + 1, r);
				else {
					const { food, quantity, unit, note } = r.value;
					if (note) notes.push(note);
					const label = it.label ?? (it.query ? titled(it.query) : undefined);
					// the same food twice (oil to fry, oil in the sauce) is one line
					const had = list.get(food.id);
					list.set(food.id, {
						foodId: food.id,
						unit,
						...(label ? { label } : {}),
						...(it.note ? { note: it.note } : {}),
						...had,
						quantity: quantity + (had?.quantity ?? 0),
					});
				}
			}
			ingredients = [...list.values()];
		} else if (args.changes && from) {
			const shown =
				from.methods.find((m) => m.id === from.methodId) ?? from.methods[0];
			const r = await resolveChanges(
				svc,
				(shown?.lines ?? []).map((l) => ({
					...l,
					quantity: l.ingredient.quantity,
				})),
				args.changes,
				weighMode,
			);
			if (r.kind === "problem") problems.push(r.text);
			else if (r.kind === "choose") ask(1, r);
			else {
				changed = r.value.said;
				ingredients = changedList(ingredients, r.value.lines);
			}
		}
		if (problems.length)
			return fail(
				`${problems.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" ")} Nothing was saved.`,
			);
		if (choices.length)
			return data(`Not sure which food. ${asks.join(" ")} Nothing was saved.`, {
				status: "needs_choice",
				choices,
				next: "Ask them once for all of them, then call save_recipe again with everything, each ambiguous one by its food_id.",
			});

		const saved = await svc.saveRecipe({
			...(id !== undefined ? { id } : {}),
			name,
			description: args.description ?? base?.description,
			meals: args.meals ?? base?.meals ?? [],
			servings: args.servings ?? base?.servings ?? 1,
			ingredients,
			extras: args.extras ?? base?.extras ?? [],
			methods: args.methods ? withIds(args.methods) : (base?.methods ?? []),
			protein: args.protein ?? base?.protein ?? "chicken",
			vegetarian:
				args.vegetarian ?? (args.changes ? false : base?.vegetarian) ?? false,
			box: args.keeps_for_tomorrow ?? base?.box ?? false,
		});
		const lines = saved.methods[0]?.lines ?? [];
		const stale =
			args.changes && !args.methods
				? " The steps are still the original's: check that they fit."
				: "";
		return data(
			`Saved ${clean(saved.name, 80)}: ${saved.servings} ${saved.servings === 1 ? "serving" : "servings"} of ${kcal(saved.perServing.kcal)} and ${grams(saved.perServing.protein)} protein, ${minutes(saved.minutes)}. With ${listText(
				changed.length
					? changed
					: lines.map(
							(l) =>
								`${Math.round(l.ingredient.quantity)} ${l.ingredient.unit} ${ingredientSpoken(l.ingredient, l.food)}`,
						),
			)}.${notes.length ? ` Note: ${notes.join("; ")}.` : ""}${stale}`,
			{
				status: id === undefined ? "saved" : "changed",
				...cardJson(saved),
				recognised: lines.map((l) => ({
					ingredient: ingredientText(l.ingredient, l.food),
					quantity: l.ingredient.quantity,
					unit: l.ingredient.unit,
					...hitJson(l.food),
				})),
				...(id === undefined
					? { undo: { recipe_id: saved.id, delete: true } }
					: {}),
				next: "Say it back in one line with the foods recognised; they can correct one with recipe_id and changes.",
			},
		);
	},
});
type Pick1 = Awaited<ReturnType<typeof resolveIngredient>>;

export const rateRecipe = defineTool({
	name: "rate_recipe",
	title: "Keep or drop a recipe",
	description:
		'Their word on a recipe, so the suggestions follow their taste: "the cottage pie is a keeper" is keep (suggested first), "never that wrap again" is drop (never suggested again, still in the book), clear takes it back. Call it directly when they say it; never guess their taste from what they log.',
	inputSchema: {
		recipe: recipeArg,
		rating: z.enum(["keep", "drop", "clear"]),
	},
	annotations: WRITE,
	run: async (args) => {
		const svc = service();
		const found = await findRecipe(svc, args.recipe);
		if (found.kind === "choose")
			return recipeChoice(args.recipe, found.candidates);
		if (found.kind === "none") return fail(`There is ${noRecipe(args.recipe)}`);
		const before = (await svc.recipe(found.id)).rating;
		const card = await svc.rateRecipe({
			recipeId: found.id,
			rating: args.rating === "clear" ? null : args.rating,
		});
		const name = clean(card.name, 80);
		return data(
			args.rating === "keep"
				? `Kept ${name}: it comes first in the suggestions.`
				: args.rating === "drop"
					? `${name} is not suggested any more. It stays in the book.`
					: `${name} is back to neutral.`,
			{
				status: "rated",
				...cardJson(card),
				undo: { recipe: card.id, rating: before ?? "clear" },
			},
		);
	},
});
