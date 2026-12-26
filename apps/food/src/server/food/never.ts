// What someone never eats, read against every name the app knows: which dishes of the book have it, and
// which of their words nothing here knows, so that Settings and the assistant say it (engine/never.ts).

import type { Recipe } from "#/food/contract";
import { neverIn, neverUnknown } from "#/food/engine/never";
import { bookFor } from "#/food/recipes/book";
import { CIQUAL } from "#/food/sources/ciqual";

/** The names of a recipe that ships with the app, in both languages: they may have said theirs in either. */
const wordsOf = (r: Recipe) => [
	r.name,
	...r.extras,
	...[...r.ingredients, ...r.methods.flatMap((m) => m.adjust ?? [])].map(
		(i) => i.label ?? "",
	),
];
const FOOD_NAMES = new Map(
	CIQUAL.foods.map((f) => [`ciqual:${f.code}`, [f.name, f.nameEn ?? ""]]),
);
const SHIPPED = [...bookFor("fr"), ...bookFor("en")];

/** The book without the dishes that have something they never eat. */
export function withoutNever(
	book: readonly Recipe[],
	neverEat: readonly string[],
): readonly Recipe[] {
	if (neverEat.length === 0) return book;
	const words = new Map<string, string[]>();
	for (const r of [...SHIPPED, ...book])
		words.set(r.id, [...(words.get(r.id) ?? []), ...wordsOf(r)]);
	return book.filter(
		(r) =>
			neverIn(neverEat, [
				...(words.get(r.id) ?? []),
				...[
					...r.ingredients,
					...r.methods.flatMap((m) => m.adjust ?? []),
				].flatMap((i) => FOOD_NAMES.get(i.foodId) ?? []),
			]) === null,
	);
}

let names: string[] | null = null;
const read = new Map<string, readonly string[]>();

/** Their words that name nothing the app knows: no dish is left out for them. */
export function unknownNever(neverEat: readonly string[]): readonly string[] {
	if (neverEat.length === 0) return [];
	const key = neverEat.join("\n");
	let out = read.get(key);
	if (!out) {
		names ??= [...[...FOOD_NAMES.values()].flat(), ...SHIPPED.flatMap(wordsOf)];
		out = neverUnknown(neverEat, names);
		if (read.size >= 500) read.clear();
		read.set(key, out);
	}
	return out;
}
