// Their own words for the Open Food Facts products a sentence names. A product's name is untrusted text
// and never said aloud; a layer on the product may hold their own words for it
// (FoodHit.aka: "oven fries"), trusted, so the voice line can say
// "140 g oven fries" instead of "the Open Food Facts product", and they can hear a wrong match.

import type { FoodService } from "#/food/contract";

import { clean } from "./present";

/** Local searches at most per sentence, for products not found among their foods and saved meals. */
const MAX_SEARCHES = 6;

type Named = { foodId: string | null; name: string; source: string };

/**
 * foodId → their words, for the Open Food Facts foods among `items` (others need none). `known` is
 * what the caller already has (the hit a query matched). Read from their foods and saved meals, then
 * one local search per product left, by its name, to read the hit's aka.
 */
export async function ownWords(
	svc: FoodService,
	items: readonly Named[],
	known: ReadonlyMap<string, string> = new Map(),
): Promise<Map<string, string>> {
	const out = new Map(known);
	const missing = () =>
		items.filter(
			(i): i is Named & { foodId: string } =>
				i.source === "off" && i.foodId !== null && !out.has(i.foodId),
		);
	if (missing().length === 0) return out;
	const foods = await svc.foods();
	for (const h of [
		...foods.mine,
		...foods.savedMeals.flatMap((m) => m.lines.map((l) => l.food)),
	])
		if (h.aka?.trim() && !out.has(h.id)) out.set(h.id, h.aka);
	const seen = new Set<string>();
	for (const it of missing().slice(0, MAX_SEARCHES)) {
		if (seen.has(it.foodId)) continue;
		seen.add(it.foodId);
		const hits = await svc
			.search({ query: clean(it.name, 60), remote: false, limit: 10 })
			.catch(() => []);
		const h = hits.find((x) => x.id === it.foodId);
		if (h?.aka?.trim()) out.set(h.id, h.aka);
	}
	return out;
}
