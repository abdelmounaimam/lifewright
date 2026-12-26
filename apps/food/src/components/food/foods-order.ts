// The order of the Foods tab: saved meals by use (most logged in the last 30 days first, then the
// most recently used, then by name), and "Most logged" without the foods already in "My foods".

import type { FoodHit, SavedMealView } from "#/food/contract";
import { normalise, queryTokens } from "#/food/text";

export function byUse(meals: readonly SavedMealView[]): SavedMealView[] {
	return [...meals].sort(
		(a, b) =>
			b.uses - a.uses ||
			(b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "") ||
			a.name.localeCompare(b.name),
	);
}

/** "Most logged" minus what "My foods" already shows (the data layer filters too: this keeps the
 *  screen right whatever it receives). */
export function frequentNotMine(
	frequent: readonly FoodHit[],
	mine: readonly FoodHit[],
): FoodHit[] {
	const ids = new Set(mine.map((h) => h.id));
	return frequent.filter((h) => !ids.has(h.id));
}

/** A row as the Foods tab shows it: their short name (aka) when they have one, the source name in the
 *  food sheet only. The brand goes when their name already says it ("Skyr nature, Danone"). */
export function asShown(h: FoodHit): FoodHit {
	if (!h.aka) return h;
	const says = h.brand && normalise(h.aka).includes(normalise(h.brand));
	return { ...h, name: h.aka, brand: says ? null : h.brand };
}

/** Every word of the query, accents and case ignored, must start a word of the text ("bla" finds
 *  "Fromage blanc", "creme" finds "Crème légère"). An empty query keeps everything. */
export function matchesQuery(
	query: string,
	...texts: (string | null | undefined)[]
): boolean {
	const tokens = queryTokens(query);
	if (tokens.length === 0) return true;
	const words = normalise(texts.filter(Boolean).join(" ")).split(" ");
	return tokens.every((t) => words.some((w) => w.startsWith(t)));
}

/** The Foods tab's search: filters saved meals (by name and the foods inside) and food rows (their
 *  name, the source name, the brand) locally. */
export function filterFoods(
	query: string,
	lists: { meals: readonly SavedMealView[]; foods: readonly FoodHit[] },
) {
	return {
		meals: lists.meals.filter((m) =>
			matchesQuery(
				query,
				m.name,
				...(m.lines ?? []).flatMap((l) => [l.food.aka, l.food.name]),
			),
		),
		foods: lists.foods.filter((h) =>
			matchesQuery(query, h.aka, h.name, h.brand),
		),
	};
}
