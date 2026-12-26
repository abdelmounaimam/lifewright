// log_food: one or more lines in one call ("200 g of chicken breast and 70 g of rice for lunch").
// Every item is resolved first (reads only); if one is unknown or ambiguous, nothing is written.
// Then the lines are written in order; if a write fails, the lines already written are removed, so
// a call logs everything or nothing.

import { addDays } from "@lifewright/app/dates";
import { z } from "zod";

import type {
	Day,
	Entry,
	Food,
	FoodHit,
	FoodService,
	LastUse,
	Meal,
	RecipeCard,
	RecipeMethodView,
	RecipeView,
	SavedMealView,
	Serving,
} from "#/food/contract";
import { sumNutrients } from "#/food/engine/nutrients";
import { RECIPE_PORTIONS } from "#/food/engine/recipes";
import { isFoodError } from "#/server/food/errors";

import { data, defineTool, fail, WRITE } from "../define";
import { checkDay, confirmOldDay, dayArg } from "./dates";
import { ownWords } from "./own-words";
import {
	carbsFatUnknown,
	choicesSpoken,
	clean,
	dayAfterJson,
	dayLine,
	entryJson,
	foodText,
	grams,
	hitJson,
	hitSpoken,
	kcal,
	lineSpoken,
	noValues,
	nutrientsJson,
	OFF_PRODUCT,
	r1,
	SCANNED_PRODUCT,
	spokenName,
	whenText,
} from "./present";
import {
	type Changes,
	changeArg,
	findMethod,
	findRecipe,
	noMethod,
	noRecipe,
	resolveChanges,
} from "./recipe-args";
import {
	bareQuantity,
	findFood,
	findSavedMeal,
	type MealDecision,
	measuredIn,
	portionsText,
	type ResolvedQuantity,
	resolveQuantity,
	saysCanned,
	saysUsual,
	type WeighMode,
} from "./resolve";
import { defaultMeal, format, service, today as todayOf } from "./service";

export { dayArg } from "./dates";
export const mealArg = z.enum(["breakfast", "lunch", "snack", "dinner"]);

const item = z.strictObject({
	food_id: z
		.string()
		.min(1)
		.max(200)
		.optional()
		.describe(
			'A food id from search_foods, get_day or a previous log_food ("ciqual:36017", "custom:…", "off:5013665115717"). With quantity and unit.',
		),
	query: z
		.string()
		.min(1)
		.max(120)
		.optional()
		.describe(
			'The food as they said it, in English or in French, without the quantity: "chicken breast", "basmati rice", "olive oil", "banana". Any other language: translate it to English. Matched on the server against their saved meals, their foods, their recent foods, then Ciqual (raw states first). With quantity and unit.',
		),
	brand: z
		.string()
		.min(1)
		.max(80)
		.optional()
		.describe(
			'Only when they name a brand ("Barilla", "Danone"): the query then also searches packaged products on Open Food Facts.',
		),
	quantity: z
		.number()
		.finite()
		.positive()
		.max(5000)
		.optional()
		.describe(
			"How much, as they said it: 200 (g), 1 (banana), 1.5 (tablespoons). Without a unit, a number under 10 counts pieces or portions (1 banana), never grams. Ask them when they did not say; never guess.",
		),
	unit: z
		.string()
		.min(1)
		.max(40)
		.optional()
		.describe(
			'"g" or "ml" (also kg, cl, l), or a portion of the food: "tablespoon", "teaspoon", "slice", "pot", "serving", or the food itself for pieces ("banana", "egg"). Default: g (ml for drinks).',
		),
	saved_meal: z
		.string()
		.min(1)
		.max(120)
		.optional()
		.describe(
			'One of their saved meals, by id, code or name: "D1", "Porridge and banana", "my usual breakfast" (the one they log most for that meal). Logs all its lines.',
		),
	scale: z
		.number()
		.finite()
		.positive()
		.max(10)
		.optional()
		.describe(
			"With saved_meal only: 0.5 for half the meal, 2 for double. Default 1.",
		),
	recipe: z
		.string()
		.min(1)
		.max(120)
		.optional()
		.describe(
			'A recipe of their book they ate, by recipe_id or name: "chicken yassa", "the cottage pie". Logs one line per ingredient, for the portions they ate.',
		),
	method: z
		.string()
		.min(1)
		.max(60)
		.optional()
		.describe(
			'With recipe only: the way they cooked it ("oven", "pan"). Default: the one their kitchen allows.',
		),
	portions: z
		.number()
		.finite()
		.positive()
		.max(RECIPE_PORTIONS.max)
		.optional()
		.describe("With recipe only: how many portions they ate. Default 1."),
	changes: z
		.array(changeArg)
		.min(1)
		.max(15)
		.optional()
		.describe(
			'With recipe only: what they did differently, weighed for the portions they ATE, not the whole dish (divide when they give the dish): "with 100 g of rice": {query: "rice", quantity: 100, unit: "g"}; "turkey instead of chicken": {query: "turkey escalope", instead_of: "chicken"}; "no oil": {query: "oil", quantity: 0}.',
		),
	leftover: z
		.strictObject({
			meal: mealArg,
			date: dayArg
				.optional()
				.describe("YYYY-MM-DD, up to tomorrow. Default: the next day."),
			portions: z
				.number()
				.finite()
				.positive()
				.max(RECIPE_PORTIONS.max)
				.optional()
				.describe("Default 1."),
		})
		.optional()
		.describe(
			'With recipe only, when they say where the rest goes: "and the other portion for lunch tomorrow": {meal: "lunch"}. Same dish, same changes, logged there too. Never add it unasked.',
		),
	quick_add: z
		.strictObject({
			label: z
				.string()
				.min(1)
				.max(120)
				.optional()
				.describe('A short name: "Pizza", "Restaurant burger".'),
			kcal: z.number().finite().min(0).max(20000),
			protein: z
				.number()
				.finite()
				.min(0)
				.max(2000)
				.optional()
				.describe("Grams, if they gave them."),
			carbs: z.number().finite().min(0).max(2000).optional(),
			fat: z.number().finite().min(0).max(2000).optional(),
			estimated: z
				.boolean()
				.optional()
				.describe(
					'true when they gave an approximation ("about 900 kcal"): the line is marked as an estimate.',
				),
		})
		.optional()
		.describe(
			'Calories typed directly, when there is no food to match: a restaurant meal, "a pizza, about 900 kcal".',
		),
});

type Item = z.infer<typeof item>;

type Plan =
	| {
			kind: "food";
			index: number;
			food: Food;
			how: string;
			query: string | null;
			q: ResolvedQuantity;
			/** their own words for an Open Food Facts product (aka), said instead of its name */
			own: string | null;
			/** chosen over the same food in another state, because they weigh in this one */
			byState?: { weighMode: WeighMode; others: FoodHit[] };
			/** the plainest of foods giving the same numbers: the others, said back */
			close?: FoodHit[];
	  }
	| {
			kind: "meal";
			index: number;
			meal: SavedMealView;
			scale: number;
			query: string;
	  }
	| { kind: "quick"; index: number; quick: NonNullable<Item["quick_add"]> }
	| {
			kind: "recipe";
			index: number;
			recipe: RecipeView;
			method: RecipeMethodView;
			query: string;
			portions: number;
			changes: Changes;
			leftover: { day: Day; meal: Meal; portions: number } | null;
	  };

type Choice = {
	index: number;
	query: string;
	foods: FoodHit[];
	meals: SavedMealView[];
	recipes?: RecipeCard[];
};

const HOW: Record<FoodHit["origin"], string> = {
	mine: "my foods",
	recent: "recent foods",
	ciqual: "Ciqual",
	off_cache: "Open Food Facts",
	off_remote: "Open Food Facts",
};

const barcodeLike = (s: string) => /^\d{8,14}$/.test(s.replace(/\s/g, ""));

/** Units that make a query a count of a saved meal ("pasta dinner twice", "2 fois le dîner pâtes"), or none at all. */
const MEAL_UNIT = /^(fois|times?|x|serving|servings|portion|portions)$/i;
const WEIGHT_UNIT = /^(g|gr|grammes?|grams?|kg|ml|cl|l)$/i;

/** Lazy reads shared by the items of one call. */
function reads(svc: FoodService) {
	let meals: Promise<SavedMealView[]> | null = null;
	let weigh: Promise<"raw" | "cooked"> | null = null;
	return {
		/** their saved meals, with their uses of each (SavedMealView.uses, usesByMeal) */
		savedMeals: () => {
			meals ??= svc.foods().then((f) => f.savedMeals);
			return meals;
		},
		weighMode: () => {
			weigh ??= svc.settings().then((s) => s.weighMode);
			return weigh;
		},
	};
}

/**
 * A saved meal by what they said. When the phrase only names a meal ("my usual breakfast") and
 * several fit, the one they log most at that meal settles it, the list's order on a tie
 * (findSavedMeal, HABIT_LEAD).
 */
async function savedMealFor(
	r: ReturnType<typeof reads>,
	query: string,
	strict: boolean,
	now: Meal,
): Promise<MealDecision> {
	return findSavedMeal(await r.savedMeals(), query, strict, { now });
}

const notFoundId = (err: unknown) =>
	err instanceof Error &&
	err.name === "FoodError" &&
	(err as { code?: string }).code === "not_found";

export const logFood = defineTool({
	name: "log_food",
	title: "Log food",
	description:
		'Logs one or more lines in their food diary, in one meal of one day. Each item is exactly one of: {food_id, quantity, unit}; {query, quantity, unit} (a food name matched on the server); {saved_meal, scale?}; {recipe, portions?, method?, changes?, leftover?} (a dish of their recipe book); {quick_add: {label, kcal, protein?, estimated?}}. Split their sentence yourself: "200 g of chicken breast and 10 g of oil" is two items. If a query is ambiguous, NOTHING is logged and the answer is needs_choice with up to 3 candidates: read them to them, then call again with the food_id they pick. Meal default: from the time of day where they are (breakfast before 10:30, lunch before 15:00, snack before 18:30, dinner after; a recipe not made for that meal goes to its own); when the call holds saved meals that agree on a meal, every item goes there ("my pasta dinner with 10 g of oil" is all dinner). Date default: today (before 04:00, the day before). Call it directly when they said the food and how much: no need to ask first. Returns the lines logged with their ids, what each item was recognised as (repeat the first line to them), how to undo it (edit_entry; undo_batches for a whole recipe or saved meal), then the day\'s totals.',
	inputSchema: {
		items: z
			.array(item)
			.min(1)
			.max(30)
			.describe("The lines to log, in the order they said them."),
		meal: mealArg
			.optional()
			.describe("breakfast, lunch, snack or dinner. Default: see above."),
		date: dayArg
			.optional()
			.describe(
				"YYYY-MM-DD where they are. Default: today. Up to tomorrow, at most a year back; more than 7 days back waits for confirm.",
			),
		confirm: z
			.literal(true)
			.optional()
			.describe(
				"true only after they confirmed a date more than 7 days back (the answer needs_confirmation says the date in words).",
			),
	},
	annotations: WRITE,
	run: async (args) => {
		const svc = service();
		const today = todayOf();
		const day: Day = args.date ?? todayOf();
		const old = confirmOldDay(day, today, args.confirm, "Nothing was logged.");
		if (old) return old;
		const r = reads(svc);
		const clockMeal = defaultMeal();

		const plans: Plan[] = [];
		const problems: string[] = [];
		const choices: Choice[] = [];
		let offUnavailable = false;

		for (const [index, it] of args.items.entries()) {
			const n = args.items.length > 1 ? `Item ${index + 1}: ` : "";
			const kinds = [
				it.food_id,
				it.query,
				it.saved_meal,
				it.recipe,
				it.quick_add,
			].filter((x) => x !== undefined).length;
			if (kinds !== 1) {
				problems.push(
					`${n}give exactly one of food_id, query, saved_meal, recipe or quick_add.`,
				);
				continue;
			}
			if (it.recipe !== undefined) {
				const p = await planRecipe(svc, it, it.recipe, index, day, r);
				if (p.kind === "problem") problems.push(`${n}${p.text}`);
				else if (p.kind === "choose") choices.push(p.choice);
				else {
					// a leftover goes to a day the diary takes
					if (p.leftover) checkDay(p.leftover.day, today);
					plans.push(p);
				}
				continue;
			}
			if (it.method ?? it.portions ?? it.changes ?? it.leftover) {
				problems.push(
					`${n}method, portions, changes and leftover go with recipe only.`,
				);
				continue;
			}
			if (it.quick_add) {
				plans.push({ kind: "quick", index, quick: it.quick_add });
				continue;
			}
			if (it.saved_meal !== undefined) {
				const found = await savedMealFor(r, it.saved_meal, false, clockMeal);
				if (found.kind === "found")
					plans.push({
						kind: "meal",
						index,
						meal: found.meal,
						scale: it.scale ?? 1,
						query: it.saved_meal,
					});
				else if (found.kind === "choose")
					choices.push({
						index,
						query: it.saved_meal,
						foods: [],
						meals: found.candidates,
					});
				else {
					const names = (await r.savedMeals()).map((m) => clean(m.name, 60));
					problems.push(
						`${n}no saved meal called "${clean(it.saved_meal, 60)}". ${names.length ? `Their saved meals: ${names.join("; ")}.` : "They have no saved meal."}`,
					);
				}
				continue;
			}
			if (it.scale !== undefined) {
				problems.push(`${n}scale goes with saved_meal only.`);
				continue;
			}
			// a food: by id, by barcode, or by name
			const query = it.query ?? null;
			let food: Food | null = null;
			let how = "food_id";
			let own: string | null = null;
			let lastUse: LastUse | null = null;
			let byState: { weighMode: WeighMode; others: FoodHit[] } | undefined;
			let close: FoodHit[] | undefined;
			if (it.food_id !== undefined) {
				try {
					const detail = await svc.food(it.food_id);
					food = detail.food;
					lastUse = detail.lastUse;
					own = food.aka ?? null;
				} catch (err) {
					if (!notFoundId(err)) throw err;
					problems.push(
						`${n}no food with id "${clean(it.food_id, 60)}". Find it with search_foods first.`,
					);
					continue;
				}
			} else if (query !== null && barcodeLike(query)) {
				const b = await svc.lookupBarcode(query);
				if (b.status === "found") {
					food = b.food;
					lastUse = b.lastUse;
					own = food.aka ?? null;
					how = "barcode";
				} else {
					problems.push(
						b.status === "incomplete"
							? `${n}this product ${noValues(b.food, true)}`
							: `${n}${barcodeProblem(b.status)}`,
					);
					continue;
				}
			} else if (query !== null) {
				// a saved meal with a close name comes first, only when the quantity counts meals: no
				// unit, or "fois", "x", "serving" ("2 wraps" is two wraps, never twice a saved meal)
				const countsMeals =
					it.unit === undefined || MEAL_UNIT.test(it.unit.trim());
				if (countsMeals) {
					const m = await savedMealFor(r, query, !saysUsual(query), clockMeal);
					if (m.kind === "found") {
						plans.push({
							kind: "meal",
							index,
							meal: m.meal,
							scale: it.quantity ?? 1,
							query,
						});
						continue;
					}
				}
				const found = await findFood(svc, {
					query,
					brand: it.brand ?? null,
					weighMode: await r.weighMode(),
					// "a tin of tuna": the canned food
					canned: saysCanned(it.unit),
				});
				offUnavailable ||= found.offUnavailable;
				const d = found.decision;
				if (d.kind === "none") {
					problems.push(
						`${n}no food matches "${clean(query, 60)}"${it.brand ? ` (${clean(it.brand, 40)})` : ""}${found.offUnavailable ? " and Open Food Facts is not answering" : ""}. Try other words with search_foods, or create_food from the label.`,
					);
					continue;
				}
				if (d.kind === "choose") {
					choices.push({ index, query, foods: d.candidates, meals: [] });
					continue;
				}
				const detail = await svc.food(d.hit.id);
				food = detail.food;
				lastUse = detail.lastUse;
				how = HOW[d.how];
				byState = d.byState;
				close = d.close;
				// their short name for it; a product found by exactly the name they said: their words
				own = d.hit.aka ?? food.aka ?? (d.exact ? clean(query, 60) : null);
			}
			if (!food) continue;
			// aloud: their words for the product, else "the scanned product" right after a barcode
			const fallback = how === "barcode" ? SCANNED_PRODUCT : OFF_PRODUCT;
			if (food.source === "off" && own === null && how !== "barcode")
				own =
					(
						await ownWords(svc, [
							{ foodId: food.id, name: food.name, source: food.source },
						])
					).get(food.id) ?? null;
			const said = spokenName(food.name, food.source, own, fallback);
			if (!food.complete) {
				problems.push(`${n}${said} ${noValues(food)}`);
				continue;
			}
			const portionUnit =
				it.unit !== undefined && !WEIGHT_UNIT.test(it.unit.trim());
			if (it.quantity === undefined && !portionUnit) {
				problems.push(
					`${n}how much ${said}? Ask them, then call again with quantity and unit.`,
				);
				continue;
			}
			// a number without a unit: under 10 it counts pieces or portions ("1 banana"), never grams
			if (it.unit === undefined && it.quantity !== undefined) {
				const q = bareQuantity(food, it.quantity);
				if (q)
					plans.push({
						kind: "food",
						index,
						food,
						how,
						query,
						q,
						own,
						byState,
						close,
					});
				else {
					// no piece and no default portion: the portions it has, else the weight, in the unit they
					// measure it in (grams for cream and oil, ml for a drink)
					const unit = measuredIn(food) === "g" ? "grams" : "ml";
					problems.push(
						food.servings.length
							? `${n}${format().fmtAmount(it.quantity)} what of ${said}? Its portions: ${portionsText(food)}. Ask them which one (or the ${unit}), then call again with the unit.`
							: `${n}${format().fmtAmount(it.quantity)} what of ${said}? It has no piece or portion: ask them for ${unit}, then call again with the unit.`,
					);
				}
				continue;
			}
			try {
				const q = resolveQuantity(
					food,
					it.quantity ?? 1,
					it.unit,
					() => said,
					lastUse,
				);
				plans.push({
					kind: "food",
					index,
					food,
					how,
					query,
					q,
					own,
					byState,
					close,
				});
			} catch (err) {
				if (!isFoodError(err)) throw err;
				problems.push(`${n}${err.message}`);
			}
		}

		if (problems.length)
			return fail(`${problems.map(capital).join(" ")} Nothing was logged.`);
		if (choices.length)
			return needsChoice(
				choices,
				args.items.length > 1,
				await unitsOf(svc, choices),
			);

		// meal: as asked, else the meal the call's saved meals agree on (for every item: "the pasta dinner
		// with 10 g more oil" is all dinner), else the time of day. Saved meals that disagree ("my
		// usual breakfast and the pasta dinner" at 21:00) each go to their own meal, the other items to the clock's.
		const own = new Set(
			plans.flatMap((p) =>
				p.kind === "meal" && p.meal.defaultMeal
					? [p.meal.defaultMeal]
					: p.kind === "recipe"
						? [recipeMeal(p.recipe, clockMeal)]
						: [],
			),
		);
		const [only] = own;
		const agreed = own.size === 1 && only ? only : null;
		const meal: Meal = args.meal ?? agreed ?? clockMeal;
		const split = args.meal === undefined && own.size > 1;
		const mealOf = (p: Plan): Meal =>
			split && p.kind === "meal"
				? (p.meal.defaultMeal ?? meal)
				: split && p.kind === "recipe"
					? recipeMeal(p.recipe, clockMeal)
					: meal;

		const logged: { plan: Plan; entries: Entry[] }[] = [];
		// the rest of a dish put at another meal: written with the call, said apart from what they ate now
		const leftovers: {
			plan: Extract<Plan, { kind: "recipe" }>;
			entries: Entry[];
		}[] = [];
		try {
			for (const p of plans) {
				if (p.kind === "food")
					logged.push({
						plan: p,
						entries: [
							await svc.logFood({
								day,
								meal: mealOf(p),
								foodId: p.food.id,
								quantity: p.q.quantity,
								unit: p.q.unit,
								servingId: p.q.servingId,
							}),
						],
					});
				else if (p.kind === "meal")
					logged.push({
						plan: p,
						entries: await svc.logSavedMeal({
							savedMealId: p.meal.id,
							day,
							meal: mealOf(p),
							scale: p.scale,
						}),
					});
				else if (p.kind === "recipe") {
					const dish = { recipeId: p.recipe.id, methodId: p.method.id };
					logged.push({
						plan: p,
						entries: await svc.logRecipe({
							...dish,
							day,
							meal: mealOf(p),
							portions: p.portions,
							changes: p.changes.lines,
						}),
					});
					if (p.leftover) {
						const { leftover } = p;
						leftovers.push({
							plan: p,
							entries: await svc.logRecipe({
								...dish,
								...leftover,
								// their changes are for what they ate: the same dish for the portions left
								changes: p.changes.lines.map((c) => ({
									...c,
									quantity: (c.quantity * leftover.portions) / p.portions,
								})),
							}),
						});
					}
				} else
					logged.push({
						plan: p,
						entries: [
							await svc.quickAdd({
								day,
								meal: mealOf(p),
								name: p.quick.label ?? null,
								kcal: p.quick.kcal,
								protein: p.quick.protein ?? null,
								carbs: p.quick.carbs ?? null,
								fat: p.quick.fat ?? null,
								estimated: p.quick.estimated === true,
							}),
						],
					});
			}
		} catch (err) {
			// all or nothing: remove what this call wrote
			for (const l of [...logged, ...leftovers])
				for (const e of l.entries) await svc.deleteEntry(e.id).catch(() => {});
			if (isFoodError(err)) return fail(`${err.message} Nothing was logged.`);
			throw err;
		}

		const entries = logged.flatMap((l) => l.entries);
		const restDays = [
			...new Set(leftovers.flatMap((l) => l.entries.map((e) => e.day))),
		].filter((d) => d !== day);
		const [view, ...restViews] = await Promise.all([
			svc.day(day),
			...restDays.map((d) => svc.day(d)),
		]);
		const total = sumNutrients(entries.map((e) => e.nutrients));
		const estimated = entries.some((e) => e.estimated);
		const phrases = logged.map(({ plan, entries: es }) =>
			plan.kind === "meal"
				? `${clean(plan.meal.name, 60)}${plan.scale !== 1 ? ` × ${format().fmtAmount(plan.scale)}` : ""} (${es.length} ${es.length === 1 ? "line" : "lines"})`
				: plan.kind === "food"
					? withState(
							lineSpoken(
								es[0] as Entry,
								plan.own,
								plan.how === "barcode" ? SCANNED_PRODUCT : OFF_PRODUCT,
							),
							plan,
						)
					: plan.kind === "recipe"
						? `${portionsSaid(plan.portions)} of ${clean(plan.recipe.name, 80)} (${[...(plan.recipe.methods.length > 1 ? [clean(plan.method.label, 40).toLowerCase()] : []), ...plan.changes.said].join("; ") || `${es.length} lines`})`
						: lineSpoken(es[0] as Entry),
		);
		// split: each item says its meal ("Porridge (3 lines) at breakfast and Pasta (4 lines) at dinner")
		const said = split
			? phrases.map(
					(ph, i) =>
						`${ph} at ${mealOf((logged[i] as (typeof logged)[number]).plan)}`,
				)
			: phrases;
		const what =
			said.length <= 4 || split ? listText(said) : `${entries.length} lines`;
		const where = split
			? whenText(day, today).trim()
			: `at ${meal}${whenText(day, today)}`;
		// a quick add without protein says nothing about protein (0 g would be a guess); the day line
		// after says "1 item without protein"
		const proteinKnown = entries.some((e) => e.proteinUnknown !== true);
		const values = `${estimated ? "about " : ""}${kcal(total.kcal)}${proteinKnown ? `, ${grams(total.protein)} protein` : ""}`;
		const notes = logged.flatMap(({ plan }) => [
			...(plan.kind === "food" && plan.q.note ? [plan.q.note] : []),
			...(plan.kind === "food" ? stateNote(plan) : []),
			...(plan.kind === "food" ? closeNote(plan) : []),
		]);
		let summary = `Logged ${what}${where ? ` ${where}` : ""}: ${values}.`;
		for (const { plan, entries: es } of leftovers) {
			const l = plan.leftover as NonNullable<typeof plan.leftover>;
			summary += ` ${portionsSaid(l.portions)} more at ${l.meal}${whenText(l.day, today)} (${kcal(sumNutrients(es.map((e) => e.nutrients)).kcal)}).`;
		}
		if (split)
			summary +=
				" Each saved meal or recipe went to its own meal (they disagree); say a meal to log them all in one.";
		if (notes.length) summary += ` Note: ${notes.join("; ")}.`;
		if (offUnavailable)
			summary += " Open Food Facts is not answering, matched locally.";
		summary += ` ${dayLine(view, today)}`;

		return data(summary, {
			status: "logged",
			date: day,
			meal,
			// saved meals of different meals went each to its own meal (meal above: the other items')
			meals_split: split,
			logged: entries.map(entryJson),
			// unknown, not 0 g, when no line of the call gives them (a quick add typed without them)
			total: {
				...nutrientsJson(total),
				...(proteinKnown ? {} : { protein_g: null }),
				...(entries.every(carbsFatUnknown)
					? { carbs_g: null, fat_g: null }
					: {}),
			},
			...(leftovers.length
				? {
						leftover: leftovers.map(({ plan, entries: es }) => ({
							recipe_id: plan.recipe.id,
							date: plan.leftover?.day,
							meal: plan.leftover?.meal,
							portions: plan.leftover?.portions,
							logged: es.map(entryJson),
						})),
						other_days: restViews.map(dayAfterJson),
					}
				: {}),
			recognised: logged.map(({ plan, entries: es }) =>
				plan.kind === "food"
					? {
							item: plan.index + 1,
							query: plan.query,
							as: foodText(plan.food.name, plan.food.source),
							own_words: plan.own ? clean(plan.own, 60) : null,
							food_id: plan.food.id,
							state: plan.food.state,
							from: plan.how,
							quantity: plan.q.quantity,
							unit: plan.q.unit,
							serving_id: plan.q.servingId,
							note: plan.q.note,
							// chosen over the same food in another state: they weigh in this one
							chosen_by_state: plan.byState
								? {
										state: plan.food.state,
										because: weighedAs(plan.byState.weighMode),
										other_states: plan.byState.others.map((h) => ({
											food_id: h.id,
											name: foodText(h.name, h.source),
											state: h.state,
										})),
									}
								: null,
							// the plainest of foods giving the same numbers (within 5 %): the others
							chosen_as_plainest: plan.close?.length
								? {
										because:
											"same kcal and protein per 100 (within 5 %): the plainest name, in the state they weigh in",
										also_close: plan.close.map((h) => ({
											food_id: h.id,
											name: foodText(h.name, h.source),
											kcal_per_100: h.kcalPer100,
											protein_per_100: h.proteinPer100,
										})),
									}
								: null,
						}
					: plan.kind === "meal"
						? {
								item: plan.index + 1,
								query: plan.query,
								as: clean(plan.meal.name, 80),
								saved_meal_id: plan.meal.id,
								from: "saved meal",
								meal: mealOf(plan),
								scale: plan.scale,
								lines: es.length,
							}
						: plan.kind === "recipe"
							? {
									item: plan.index + 1,
									query: plan.query,
									as: clean(plan.recipe.name, 80),
									recipe_id: plan.recipe.id,
									from: plan.recipe.own ? "their recipes" : "recipe book",
									meal: mealOf(plan),
									method: plan.method.id,
									portions: plan.portions,
									changes: plan.changes.said,
									lines: es.length,
								}
							: {
									item: plan.index + 1,
									as: "quick add",
									estimated: plan.quick.estimated === true,
								},
			),
			undo: undoOf([...entries, ...leftovers.flatMap((l) => l.entries)]),
			day: dayAfterJson(view),
		});
	},
});

/** "1 portion", "1.5 portions" */
const portionsSaid = (n: number) =>
	`${format().fmtAmount(n)} ${n === 1 ? "portion" : "portions"}`;

/** The meal a recipe goes to when they name none: the clock's when it is made for it, else its first. */
const recipeMeal = (r: RecipeView, clock: Meal): Meal =>
	r.meals.includes(clock) ? clock : (r.meals[0] ?? clock);

/** What takes the call back: one edit_entry call for the recipes and saved meals, one per other line. */
function undoOf(entries: Entry[]) {
	const batches = [...new Set(entries.flatMap((e) => e.batchId ?? []))];
	return [
		...(batches.length ? [{ undo_batches: batches }] : []),
		...entries
			.filter((e) => e.batchId === null)
			.map((e) => ({ entry_id: e.id, delete: true })),
	];
}

/** A recipe item: which recipe, how it was cooked, and what they changed, before anything is written. */
async function planRecipe(
	svc: FoodService,
	it: Item,
	query: string,
	index: number,
	day: Day,
	r: ReturnType<typeof reads>,
): Promise<
	| Extract<Plan, { kind: "recipe" }>
	| { kind: "choose"; choice: Choice }
	| { kind: "problem"; text: string }
> {
	const problem = (text: string) => ({ kind: "problem" as const, text });
	if (it.quantity !== undefined || it.unit !== undefined || it.scale)
		return problem("a recipe is logged in portions, not quantity or scale.");
	const found = await findRecipe(svc, query);
	if (found.kind === "none") return problem(noRecipe(query));
	if (found.kind === "choose")
		return {
			kind: "choose",
			choice: { index, query, foods: [], meals: [], recipes: found.candidates },
		};
	const recipe = await svc.recipe(found.id);
	const method = findMethod(recipe, it.method);
	if (!method) return problem(noMethod(recipe, it.method ?? ""));
	const portions = it.portions ?? 1;
	let changes: Changes = { lines: [], said: [] };
	if (it.changes) {
		const c = await resolveChanges(
			svc,
			method.lines.map((l) => ({
				...l,
				quantity: (l.ingredient.quantity * portions) / recipe.servings,
			})),
			it.changes,
			await r.weighMode(),
		);
		if (c.kind === "problem") return problem(c.text);
		if (c.kind === "choose")
			return {
				kind: "choose",
				choice: { index, query: c.query, foods: c.candidates, meals: [] },
			};
		changes = c.value;
	}
	return {
		kind: "recipe",
		index,
		recipe,
		method,
		query,
		portions,
		changes,
		leftover: it.leftover
			? {
					day: it.leftover.date ?? addDays(day, 1),
					meal: it.leftover.meal,
					portions: it.leftover.portions ?? 1,
				}
			: null,
	};
}

/** Why a state was chosen: "they weigh raw", "they said a can". */
const weighedAs = (mode: WeighMode) =>
	mode === "canned" ? "they said a can" : `they weigh ${mode}`;

/** The state said as stored (rice "dry" is said "dry", as get_day and the JSON have it). */
const stateWord = (s: Food["state"]) => s;

/** "70 g Riz thaï ou basmati, cru (dry)": the state said when it was chosen by their weighing mode. */
function withState(
	line: string,
	plan: Extract<Plan, { kind: "food" }>,
): string {
	const word = plan.byState ? stateWord(plan.food.state) : null;
	if (!word || new RegExp(`\\b${word}\\b`).test(line)) return line;
	return `${line} (${word})`;
}

/** "dry, as they weigh raw; if it was cooked, ...": the other state and how to undo. */
function stateNote(plan: Extract<Plan, { kind: "food" }>): string[] {
	if (!plan.byState) return [];
	const word = stateWord(plan.food.state);
	const [other] = plan.byState.others;
	if (!word || !other) return [];
	const otherWord = stateWord(other.state) ?? "another state";
	return [
		`${word}, as ${weighedAs(plan.byState.weighMode)}; if it was ${otherWord}, undo and log ${hitSpoken(other, false)}`,
	];
}

/** "the plainest of foods with the same numbers; also close: Jus d'orange, pur jus (45 kcal, ...)". */
function closeNote(plan: Extract<Plan, { kind: "food" }>): string[] {
	if (!plan.close?.length) return [];
	return [
		`the plainest of foods with the same numbers; also close: ${listText(plan.close.map((h) => hitSpoken(h)))}`,
	];
}

function barcodeProblem(status: string): string {
	switch (status) {
		case "not_found":
			return "this barcode is not in Open Food Facts. Create the food with create_food from the label.";
		case "store_code":
			return "this is an in-store code for a weighed item: search it by name.";
		case "unavailable":
			return "Open Food Facts is not answering. Try again later, or create the food from the label.";
		default:
			return "this is not a food barcode.";
	}
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "a, b and c" */
export const listText = (xs: string[]) =>
	xs.length <= 1
		? (xs[0] ?? "")
		: `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** The candidates of one ambiguous item, as said: "1) B1 without milk 2) Chicken, breast, without skin, raw
 * (110 kcal per 100 g)". */
function choiceSpoken(c: Choice): string[] {
	return [
		...c.meals.map((m) => clean(m.name, 60)),
		...(c.recipes ?? []).map((x) => clean(x.name, 80)),
		...choicesSpoken(c.foods),
	];
}

/** Candidates whose portions are read (one read each) so needs_choice lists the units, as search_foods. */
const CHOICE_DETAILS = 6;

/** The portions of the candidates (not of products straight from Open Food Facts: no read for them). */
async function unitsOf(
	svc: FoodService,
	choices: Choice[],
): Promise<Map<string, Serving[]>> {
	const out = new Map<string, Serving[]>();
	const hits = choices
		.flatMap((c) => c.foods)
		.filter((h) => h.origin !== "off_remote")
		.slice(0, CHOICE_DETAILS);
	for (const h of hits) {
		if (out.has(h.id)) continue;
		const d = await svc.food(h.id).catch(() => null);
		if (d) out.set(h.id, d.food.servings);
	}
	return out;
}

/** A sentence's full stop, none after a cut name's "…" ("sans précision sur teneur…"). */
const stop = (s: string) => (/[.…]$/.test(s) ? s : `${s}.`);

function needsChoice(
	choices: Choice[],
	several: boolean,
	units: ReadonlyMap<string, Serving[]>,
) {
	const numbered = (xs: string[]) =>
		xs.map((s, i) => `${i + 1}) ${s}`).join(" ");
	let head: string;
	if (choices.length === 1) {
		const [first] = choices as [Choice];
		const spoken = choiceSpoken(first);
		const scope = several ? ` (for "${clean(first.query, 60)}")` : "";
		head =
			spoken.length === 1
				? `Did you mean ${spoken[0]}?${scope}`
				: `Not sure which one: ${stop(numbered(spoken))} Which did you mean?${scope}`;
	}
	// several items unsure: every list at once, one question for all
	else
		head = `Not sure about ${choices.length} items. ${choices
			.map(
				(c) =>
					`For "${clean(c.query, 60)}": ${stop(numbered(choiceSpoken(c)))}`,
			)
			.join(" ")} Which did you mean for each?`;
	return data(`${head} Nothing was logged.`, {
		status: "needs_choice",
		logged: [],
		choices: choices.map((c) => ({
			item: c.index + 1,
			query: clean(c.query, 120),
			candidates: [
				...c.meals.map((m, i) => ({
					choice: i + 1,
					saved_meal: m.id,
					name: clean(m.name, 80),
					kcal: Math.round(m.totals.kcal),
					protein_g: r1(m.totals.protein),
					lines: m.items.length,
				})),
				...(c.recipes ?? []).map((x, i) => ({
					choice: i + 1,
					recipe: x.id,
					name: clean(x.name, 80),
					kcal_per_serving: Math.round(x.perServing.kcal),
					protein_g_per_serving: r1(x.perServing.protein),
				})),
				...c.foods.map((h, i) => ({
					choice: c.meals.length + i + 1,
					...hitJson(h, units.get(h.id)),
				})),
			],
		})),
		next: "Ask them which one for each item in one question, then call log_food again with every item, each ambiguous one by the food_id (or saved_meal id, or recipe id) they pick, with the same quantity and unit.",
	});
}
