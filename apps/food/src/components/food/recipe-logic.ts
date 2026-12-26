// The small decisions of the recipe screens (the book, a recipe's page, its log sheet), kept here as
// plain TypeScript so node tests them: which recipes a meal filter keeps and under which heading, what
// is missing from their kitchen and how it is said, the quantities of "Cook for", the lines a row and a
// page show, the meal and day the log sheet starts on, and its toast.

import { addDays, isDay } from "@lifewright/app/dates";

import { lastLogDay } from "#/food/bounds";
import {
	type Day,
	type DayView,
	EQUIPMENT,
	type Equipment,
	MEALS,
	type Meal,
	type Nutrients,
	type RecipeAbout,
	type RecipeMethod,
	type RecipeRating,
	type RecipeSuggestions,
	type RecipeTag,
} from "#/food/contract";
import { type FoodFormat, NBSP } from "#/food/engine";

// ------------------------------------------------------------------ the book's filter

export const MEAL_FILTERS = [
	{ value: "all", label: "All" },
	{ value: "breakfast", label: "Breakfast" },
	{ value: "main", label: "Lunch and dinner" },
	{ value: "snack", label: "Snack" },
] as const;
export type MealFilter = (typeof MEAL_FILTERS)[number]["value"];
/** The groups of the book, in the order its headings come (every filter but "All"). */
export type MealGroup = Exclude<MealFilter, "all">;
export const MEAL_GROUPS: readonly MealGroup[] = ["breakfast", "main", "snack"];

export const isMealFilter = (x: unknown): x is MealFilter =>
	MEAL_FILTERS.some((f) => f.value === x);

/** The group a meal belongs to: lunch and dinner share one. */
export const groupOfMeal = (m: Meal): MealGroup =>
	m === "breakfast" ? "breakfast" : m === "snack" ? "snack" : "main";

export const groupLabel = (g: MealGroup): string =>
	MEAL_FILTERS.find((f) => f.value === g)?.label ?? g;

/** Whether a recipe that fits these meals shows under the filter. */
export function inFilter(meals: readonly Meal[], filter: MealFilter): boolean {
	return filter === "all" || meals.some((m) => groupOfMeal(m) === filter);
}

/** The heading a recipe goes under when the book shows everything: its first meal's group (a recipe
 * that fits breakfast and snack is listed once, under Breakfast). */
export function recipeGroup(meals: readonly Meal[]): MealGroup {
	const first = meals[0];
	return first ? groupOfMeal(first) : "main";
}

/** The book grouped for "All": each group with its recipes in book order, empty groups left out. */
export function groupRecipes<T extends { meals: readonly Meal[] }>(
	cards: readonly T[],
): { group: MealGroup; cards: T[] }[] {
	return MEAL_GROUPS.map((group) => ({
		group,
		cards: cards.filter((c) => recipeGroup(c.meals) === group),
	})).filter((g) => g.cards.length > 0);
}

/** The book's order: what they keep first, then their own, then the rest; what is not for them last. */
export function orderCards<T extends Pick<RecipeAbout, "own" | "rating">>(
	cards: readonly T[],
): T[] {
	const rank = (c: T) =>
		c.rating === "keep" ? 0 : c.rating === "drop" ? 3 : c.own ? 1 : 2;
	return [...cards].sort((a, b) => rank(a) - rank(b));
}

/** What their layer says of a recipe, as quiet chips. */
export function aboutChips(c: Pick<RecipeAbout, "own" | "rating">): string[] {
	return [
		...(c.own ? ["Yours"] : []),
		...(c.rating === "keep" ? ["Kept"] : []),
		...(c.rating === "drop" ? ["Not for me"] : []),
	];
}

// ------------------------------------------------------------------ the ideas of Today

/** Why an idea is proposed, as one line: "Uses your chicken · high in protein". Its time is on the line
 * above already; empty when that was the only reason. */
export function reasonsLine(reasons: readonly string[]): string {
	const s = reasons.filter((r) => !r.startsWith("ready in")).join(" · ");
	return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Whether Today shows the ideas it was given: for the day shown, and a meal with nothing logged. */
export const showsIdeas = (
	ideas: Pick<RecipeSuggestions, "day" | "meal"> | null,
	view: Pick<DayView, "day" | "meals">,
): boolean =>
	ideas !== null &&
	ideas.day === view.day &&
	view.meals.some((m) => m.meal === ideas.meal && m.entries.length === 0);

// ------------------------------------------------------------------ rating

/** The toast of a rating: what it changes. */
export function ratingToast(name: string, rating: RecipeRating | null): string {
	if (rating === "keep") return `${name} is suggested first`;
	if (rating === "drop") return `${name} won’t be suggested`;
	return `${name} is suggested like the others`;
}

// ------------------------------------------------------------------ their kitchen

const ARTICLE: Record<Equipment, string> = {
	pan: "a pan",
	pot: "a pot",
	microwave: "a microwave",
	oven: "an oven",
	air_fryer: "an air fryer",
};

/** What a method needs that their kitchen lacks, in the EQUIPMENT order. Without their kitchen (Settings
 * did not load), everything it needs. */
export function missingEquipment(
	needed: readonly Equipment[],
	have: readonly Equipment[] | null,
): Equipment[] {
	return EQUIPMENT.map((e) => e.id).filter(
		(e) => needed.includes(e) && !(have ?? []).includes(e),
	);
}

/** "an oven", "a pan and an oven", "a pan, a pot or an oven". */
export function equipmentWords(
	list: readonly Equipment[],
	join: "and" | "or",
): string {
	const words = list.map((e) => ARTICLE[e]);
	if (words.length <= 1) return words[0] ?? "";
	return `${words.slice(0, -1).join(", ")} ${join} ${words[words.length - 1]}`;
}

/** What a recipe or a method they cannot cook says: "Needs an oven", "Needs a pan and an oven". */
export function needsLine(missing: readonly Equipment[]): string {
	return missing.length
		? `Needs ${equipmentWords(missing, "and")}`
		: "Needs other equipment";
}

/** The quiet line under the book's switch when it hides recipes: "4 more need an oven or an air fryer"
 * (what each hidden recipe's method needs and their kitchen lacks, together). Null when none is hidden. */
export function hiddenLine(
	hidden: readonly { equipment: readonly Equipment[] }[],
	have: readonly Equipment[] | null,
): string | null {
	if (hidden.length === 0) return null;
	const all = new Set<Equipment>();
	for (const h of hidden)
		for (const e of missingEquipment(h.equipment, have)) all.add(e);
	const missing = EQUIPMENT.map((e) => e.id).filter((e) => all.has(e));
	const verb = hidden.length === 1 ? "needs" : "need";
	return missing.length
		? `${hidden.length} more ${verb} ${equipmentWords(missing, "or")}`
		: `${hidden.length} more ${verb} other equipment`;
}

// ------------------------------------------------------------------ figures and lines

/** "40 min", "1 h", "1 h 15 min". */
export function minutesText(n: number): string {
	const m = Math.max(0, Math.round(n));
	if (m < 60) return `${m}${NBSP}min`;
	const h = Math.floor(m / 60);
	const rest = m % 60;
	return rest ? `${h}${NBSP}h ${rest}${NBSP}min` : `${h}${NBSP}h`;
}

/** A book row's line, per serving with the card's method: "834 kcal · 65 g protein · 40 min". */
export function cardLine(
	{ fmtKcal, fmtGrams }: FoodFormat,
	card: { perServing: Pick<Nutrients, "kcal" | "protein">; minutes: number },
): string {
	return `${fmtKcal(card.perServing.kcal)} · ${fmtGrams(card.perServing.protein, { precise: false })} protein · ${minutesText(card.minutes)}`;
}

/** "Prep 15 min · Cook 25 min"; a method without cooking says only its prep. */
export function timeLine(
	m: Pick<RecipeMethod, "prepMinutes" | "cookMinutes">,
): string {
	const prep = `Prep ${minutesText(m.prepMinutes)}`;
	return m.cookMinutes > 0
		? `${prep} · Cook ${minutesText(m.cookMinutes)}`
		: prep;
}

const TAG_CHIP: Record<RecipeTag, string> = {
	box: "Keeps for a lunch box",
	no_cook: "No cooking",
	vegetarian: "Vegetarian",
};

/** The quiet chips of a row: what helps choosing, in a fixed order. */
export function tagChips(tags: readonly RecipeTag[]): string[] {
	return (["box", "no_cook", "vegetarian"] as const)
		.filter((t) => tags.includes(t))
		.map((t) => TAG_CHIP[t]);
}

/** The untracked extras on one line: "Also: curry, cumin, garlic, salt". Null without any. */
export function extrasLine(extras: readonly string[]): string | null {
	if (extras.length === 0) return null;
	const words = extras.map((x) =>
		x ? x.charAt(0).toLowerCase() + x.slice(1) : x,
	);
	return `Also: ${words.join(", ")}`;
}

// ------------------------------------------------------------------ Cook for

/** The "Cook for" stepper: 1 to 8 servings. */
export const COOK_FOR = { min: 1, max: 8 } as const;

/** An ingredient's quantity for `cookFor` servings, from the recipe's quantity for `servings`: whole
 * grams (or ml), never 0 for something the recipe uses. */
export function scaledQuantity(
	quantity: number,
	servings: number,
	cookFor: number,
): number {
	if (!(quantity > 0) || !(servings > 0)) return 0;
	return Math.max(1, Math.round((quantity * cookFor) / servings));
}

/** "320 g", "200 ml". */
export const quantityText = (
	{ fmtInt }: FoodFormat,
	q: number,
	unit: "g" | "ml",
) => `${fmtInt(q)}${NBSP}${unit}`;

/** "1 serving", "4 servings". */
export const servingsText = (n: number) =>
	`${n} ${n === 1 ? "serving" : "servings"}`;

// ------------------------------------------------------------------ logging

/** The portions stepper of the log sheet: halves from 0.5 to 4. */
export const PORTIONS = { min: 0.5, max: 4, step: 0.5 } as const;

/** "1 portion", "1.5 portions", "0.5 portions". */
export const portionsText = ({ fmtAmount }: FoodFormat, p: number) =>
	`${fmtAmount(p)} ${p === 1 ? "portion" : "portions"}`;

/** The meal the log sheet starts on: the one they came for (the add sheet's), else the meal the clock
 * suggests when the recipe fits it, else the recipe's first meal. Every meal stays selectable. */
export function defaultLogMeal(
	meals: readonly Meal[],
	suggested: Meal,
	carried?: Meal,
): Meal {
	if (carried) return carried;
	if (meals.includes(suggested)) return suggested;
	return meals[0] ?? suggested;
}

/** The days the log sheet offers: Today and Tomorrow (the server takes writes up to tomorrow), plus
 * the day they came for when it is another one the diary takes. Oldest first. */
export function logDayOptions(today: Day, carried?: Day): Day[] {
	const days = [today, addDays(today, 1)].filter((d) => d <= lastLogDay(today));
	if (carried && !days.includes(carried) && carried <= lastLogDay(today))
		days.unshift(carried);
	return days.sort();
}

/** The toast once logged: "Logged 1 portion of Cottage pie to dinner". */
export function logToast(
	format: FoodFormat,
	portions: number,
	name: string,
	mealWord: string,
) {
	return `Logged ${portionsText(format, portions)} of ${name} to ${mealWord}`;
}

// ------------------------------------------------------------------ the addresses

/** The meal and day the add sheet was opened for, carried from the book to a recipe's log sheet. */
export interface LogFor {
	meal?: Meal;
	day?: Day;
}

const isMeal = (x: unknown): x is Meal => MEALS.some((m) => m.id === x);

/** /recipes/<id>?meal=dinner&day=2026-12-09: what the address may carry, anything else dropped. */
export function logForSearch(s: Record<string, unknown>): LogFor {
	return {
		...(isMeal(s.meal) ? { meal: s.meal } : {}),
		...(typeof s.day === "string" && isDay(s.day) ? { day: s.day } : {}),
	};
}

/** The book's address: the meal filter (absent: the group of the meal they came for, else All) and
 * all=1 when "Only what I can cook" is off (on by default). */
export interface BookSearch extends LogFor {
	filter?: MealFilter;
	all?: 1;
}

export function bookSearch(s: Record<string, unknown>): BookSearch {
	return {
		...logForSearch(s),
		...(isMealFilter(s.filter) ? { filter: s.filter } : {}),
		...(s.all === 1 || s.all === "1" ? { all: 1 as const } : {}),
	};
}

/** The filter the book shows for its address. */
export const shownFilter = (s: BookSearch): MealFilter =>
	s.filter ?? (s.meal ? groupOfMeal(s.meal) : "all");
