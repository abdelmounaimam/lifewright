// What to cook next: ranks the recipes that fit a meal, for the Today screen and the connector alike.
// Pure: cards, the day's figures and what they ate lately in, picks with their reasons out; no clock.
//   nextMeal      the meal to propose: the first with nothing logged, from the clock's meal on
//   mealBudget    this meal's share of what is left that day
//   usesOf        which of the things they have at home a recipe uses
//   rankRecipes   the picks, best first
//   suggestRecipes  the whole answer, from the recipes, their kitchen and their day
// Never a verdict on what they eat: a recipe above the meal's share is said as a figure, not refused.

import { daysBetween } from "@lifewright/app/dates";

import {
	type Day,
	type DayView,
	type Entry,
	type Equipment,
	type Meal,
	MEALS,
	type Recipe,
	type RecipeAbout,
	type RecipeCard,
	type RecipeProtein,
	type RecipeSuggestion,
	type RecipeSuggestions,
	type SuggestRecipesInput,
} from "../contract";
import { LINKING_WORDS, normalise, singular } from "../text";
import { type FoodFormat, NBSP } from "./format";
import { diaryDay, suggestMeal } from "./meal";
import {
	canCookMethod,
	methodIngredients,
	recipeCard,
	type RecipeFoods,
} from "./recipes";

export const SUGGEST = {
	limit: 3,
	maxLimit: 6,
	/** how a day's target spreads over its meals */
	share: { breakfast: 0.25, lunch: 0.35, snack: 0.1, dinner: 0.3 },
	/** a meal's budget is never set below this: the day is full, a light meal is still a meal */
	minKcal: 300,
	/** nor above this many times its usual share: an evening with nothing logged is not a whole day’s dinner */
	most: 1.5,
	/** within this share of the budget, a recipe fits it */
	close: 0.1,
	/** this far under the budget costs nothing: a dish need not fill it */
	under: 0.25,
	/** days a source of protein counts as recent, for variety */
	recentDays: 2,
} as const;

const ORDER = MEALS.map((m) => m.id);

/** The first meal with nothing logged from `from` on; null when the rest of the day is logged. A snack
 * is proposed at snack time only: after lunch, what there is to plan is dinner. */
export function nextMeal(
	view: Pick<DayView, "meals">,
	from: Meal,
): Meal | null {
	return (
		ORDER.slice(ORDER.indexOf(from)).find(
			(id) =>
				(id !== "snack" || from === "snack") &&
				!view.meals.find((m) => m.meal === id)?.entries.length,
		) ?? null
	);
}

/**
 * What this meal can take: what is left of the day's targets, shared between it and the later meals
 * with nothing logged. Null figures without a target, or with Track only.
 */
export function mealBudget(
	view: Pick<DayView, "meals" | "left" | "targets" | "trackOnly">,
	meal: Meal,
): { kcal: number | null; protein: number | null } {
	if (view.trackOnly) return { kcal: null, protein: null };
	const later = ORDER.slice(ORDER.indexOf(meal) + 1).filter(
		(id) => !view.meals.find((m) => m.meal === id)?.entries.length,
	);
	const mine: number = SUGGEST.share[meal];
	const share = mine / later.reduce((sum, m) => sum + SUGGEST.share[m], mine);
	const part = (left: number | null, target: number | null, least: number) =>
		left === null
			? null
			: Math.max(
					least,
					Math.min(left * share, (target ?? left) * mine * SUGGEST.most),
				);
	return {
		kcal: part(view.left.kcal, view.targets.kcal, SUGGEST.minKcal),
		protein: part(view.left.protein, view.targets.protein, 0),
	};
}

// ---- what they have at home ----

const tokens = (s: string) =>
	normalise(s)
		.split(" ")
		.filter((w) => w !== "" && !LINKING_WORDS.has(w))
		.map(singular);

/** Words that name a family, not a food. */
const FAMILY: Record<string, readonly RecipeProtein[]> = {
	viande: ["beef", "chicken", "turkey"],
	meat: ["beef", "chicken", "turkey"],
	volaille: ["chicken", "turkey"],
	poultry: ["chicken", "turkey"],
	poisson: ["fish"],
	fish: ["fish"],
	legumineuse: ["legumes"],
	legume: ["legumes"],
	pulse: ["legumes"],
};

/** Whether a food they name ("rice", "filet de poulet") is one with these names: every word they said in
 * one of them. */
export function namesFood(said: string, names: readonly string[]): boolean {
	const words = tokens(said);
	return (
		words.length > 0 &&
		names.map(tokens).some((n) => words.every((w) => n.includes(w)))
	);
}

/** The words of `have` this recipe uses: every word of it in the name of one ingredient. */
export function usesOf(
	have: readonly string[],
	recipe: { protein: RecipeProtein; ingredients: readonly string[] },
): string[] {
	return have.filter((h) => {
		const words = tokens(h);
		const family = words.length === 1 ? FAMILY[words[0] ?? ""] : undefined;
		return (
			family?.includes(recipe.protein) === true ||
			namesFood(h, recipe.ingredients)
		);
	});
}

// ---- ranking ----

export interface SuggestCandidate {
	card: RecipeCard;
	/** the names of its ingredients (label and food name), what `have` is matched on */
	ingredients: readonly string[];
}

export interface RankInput {
	day: Day;
	meal: Meal;
	budget: { kcal: number | null; protein: number | null };
	/** already the right method for their kitchen and time; a card they cannot cook is left out */
	candidates: readonly SuggestCandidate[];
	have: readonly string[];
	maxMinutes?: number;
	limit: number;
	/** recipes logged lately, other days included, for variety */
	recent: readonly { protein: RecipeProtein; day: Day }[];
	/** How the figures of the reasons are written (formatFor). */
	format: FoodFormat;
}

/** A number from 0 to 1 that depends only on its text: the order changes from day to day, never between
 * two reads of the same day. */
function dice(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++)
		h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	h = Math.imul(h ^ (h >>> 15), 2246822507);
	return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

const perHundred = (c: RecipeCard) =>
	c.perServing.kcal > 0 ? (c.perServing.protein / c.perServing.kcal) * 100 : 0;

/** Days since it was last logged before `day`; null when never, or only later. */
const daysSince = (c: RecipeCard, day: Day) => {
	if (c.lastLogged === null) return null;
	const n = daysBetween(c.lastLogged, day);
	return n >= 0 ? n : null;
};

function score(x: SuggestCandidate, uses: string[], q: RankInput): number {
	const { card } = x;
	let s = dice(`${q.day}|${q.meal}|${card.id}`) * 10 + uses.length * 25;
	if (card.rating === "keep") s += 15;
	if (q.budget.kcal !== null) {
		const gap = card.perServing.kcal / q.budget.kcal - 1;
		s -= gap > 0 ? gap * 60 : Math.max(0, -gap - SUGGEST.under) * 40;
	}
	if (q.budget.protein !== null && q.budget.protein > 0)
		s += 30 * Math.min(1, card.perServing.protein / q.budget.protein);
	s += Math.min(12, perHundred(card));
	const ago = daysSince(card, q.day);
	if (ago !== null) s -= ago <= 2 ? 40 : ago <= 6 ? 15 : 0;
	const near = q.recent.some(
		(r) =>
			r.protein === card.protein &&
			Math.abs(daysBetween(r.day, q.day)) <= SUGGEST.recentDays,
	);
	if (near) s -= 8;
	if (makesTomorrow(card, q.meal)) s += 4;
	return s;
}

const makesTomorrow = (c: RecipeCard, meal: Meal) =>
	meal === "dinner" &&
	c.servings >= 2 &&
	c.tags.includes("box") &&
	c.meals.includes("lunch");

const listWords = (xs: readonly string[]) =>
	xs.length <= 1
		? (xs[0] ?? "")
		: `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** One or two phrases, what decided first. */
function reasons(card: RecipeCard, uses: string[], q: RankInput): string[] {
	const out: string[] = [];
	if (uses.length) out.push(`uses your ${listWords(uses)}`);
	if (card.rating === "keep") out.push("one you keep");
	const kcal = card.perServing.kcal;
	const gap = q.budget.kcal === null ? null : kcal / q.budget.kcal - 1;
	if (q.budget.kcal !== null && gap !== null && gap > SUGGEST.close)
		out.push(
			`about ${q.format.fmtAbout(Math.round((kcal - q.budget.kcal) / 50) * 50)} over this meal’s share`,
		);
	if (gap !== null && Math.abs(gap) <= SUGGEST.close)
		out.push("fits this meal’s share");
	if (card.minutes <= 15) out.push(`ready in ${card.minutes}${NBSP}min`);
	if (perHundred(card) >= 9) out.push("high in protein");
	const ago = daysSince(card, q.day);
	if (ago !== null && ago > 6) out.push(`last had ${ago} days ago`);
	if (gap !== null && gap < -0.3) out.push("a lighter one");
	if (makesTomorrow(card, q.meal)) out.push("makes tomorrow’s lunch too");
	if (out.length === 0)
		out.push(
			card.lastLogged === null
				? "not tried yet"
				: `ready in ${card.minutes}${NBSP}min`,
		);
	return out.slice(0, 2);
}

/**
 * The picks, best first: recipes of the meal they can cook, in the time asked, without those they do not
 * want. With `have`, only recipes using at least one of them. Each pick after the first leans away from
 * the proteins already picked, so three picks are three ideas.
 */
export function rankRecipes(q: RankInput): {
	picks: RecipeSuggestion[];
	unmatched: string[];
	more: boolean;
} {
	const fit = q.candidates
		.filter(
			({ card }) =>
				card.canCook &&
				card.rating !== "drop" &&
				card.meals.includes(q.meal) &&
				(q.maxMinutes === undefined || card.minutes <= q.maxMinutes),
		)
		.map((x) => ({
			card: x.card,
			uses: usesOf(q.have, {
				protein: x.card.protein,
				ingredients: x.ingredients,
			}),
			x,
		}));
	const unmatched = q.have.filter((h) => !fit.some((f) => f.uses.includes(h)));
	const pool = fit
		.filter((f) => q.have.length === 0 || f.uses.length > 0)
		.map((f) => ({ ...f, score: score(f.x, f.uses, q) }));
	const picks: RecipeSuggestion[] = [];
	const proteins: RecipeProtein[] = [];
	while (picks.length < q.limit && pool.length) {
		const worth = (p: (typeof pool)[number]) =>
			p.score - 20 * proteins.filter((x) => x === p.card.protein).length;
		const best = pool.reduce((a, b) => (worth(b) > worth(a) ? b : a));
		pool.splice(pool.indexOf(best), 1);
		proteins.push(best.card.protein);
		picks.push({
			card: best.card,
			reasons: reasons(best.card, best.uses, q),
			uses: best.uses,
		});
	}
	return { picks, unmatched, more: pool.length > 0 };
}

/** The whole answer to "what could I cook?" for the day of `view`. */
export function suggestRecipes(o: {
	ask: SuggestRecipesInput;
	at: Date;
	view: DayView;
	/** every recipe they see, their own first */
	recipes: readonly Recipe[];
	foods: RecipeFoods;
	equipment: readonly Equipment[];
	about: (recipeId: string) => RecipeAbout;
	/** their lines from SUGGEST.recentDays before the day to as many after */
	near: readonly Pick<Entry, "day" | "recipeId">[];
	/** where they are: the meal of the clock */
	timeZone: string;
	format: FoodFormat;
}): RecipeSuggestions {
	const { ask, view } = o;
	const { day } = view;
	// another day starts at breakfast; today, at the meal of the clock
	const from =
		day === diaryDay(o.at, o.timeZone)
			? suggestMeal(o.at, o.timeZone)
			: "breakfast";
	const meal = ask.meal ?? nextMeal(view, from) ?? from;
	const budget = mealBudget(view, meal);
	const { maxMinutes } = ask;
	const exclude = new Set(ask.exclude ?? []);
	const candidates = o.recipes.flatMap((r): SuggestCandidate[] => {
		if (exclude.has(r.id)) return [];
		// the first way their kitchen allows in the time asked (an oven dish may have a quicker pan one)
		const method = r.methods.find(
			(m) =>
				canCookMethod(m, o.equipment) &&
				(maxMinutes === undefined ||
					m.prepMinutes + m.cookMinutes <= maxMinutes),
		);
		const card =
			method && recipeCard(r, o.foods, o.equipment, o.about(r.id), method.id);
		if (!method || !card) return [];
		const ingredients = methodIngredients(r, method).flatMap((i) => {
			const hit = o.foods(i.foodId)?.hit;
			return [i.label, hit?.aka, hit?.name].filter(
				(n): n is string => typeof n === "string",
			);
		});
		return [{ card, ingredients }];
	});
	const protein = new Map(o.recipes.map((r) => [r.id, r.protein]));
	return {
		day,
		meal,
		budget,
		...rankRecipes({
			day,
			meal,
			budget,
			candidates,
			have: (ask.have ?? []).map((h) => h.trim()).filter(Boolean),
			maxMinutes,
			format: o.format,
			limit: Math.min(
				SUGGEST.maxLimit,
				Math.max(1, Math.round(ask.limit ?? SUGGEST.limit)),
			),
			recent: o.near.flatMap((e) => {
				const p = e.recipeId ? protein.get(e.recipeId) : undefined;
				return p ? [{ protein: p, day: e.day }] : [];
			}),
		}),
	};
}
