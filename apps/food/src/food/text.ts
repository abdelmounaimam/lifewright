// Text normalisation for food search: the stored search_text, local ranking, the remote cache key.

import type { FoodState } from "./contract";

/** Lowercase, accents removed (NFD), ligatures spelled out, anything not a letter or digit to a
 * space, spaces collapsed: "Crème légère 12 %, Président" -> "creme legere 12 president". */
export function normalise(s: string): string {
	return s
		.toLowerCase()
		.replace(/œ/g, "oe")
		.replace(/æ/g, "ae")
		.replace(/ß/g, "ss")
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

/** The searchable text of a food: name then brand. */
export function searchText(name: string, brand?: string | null): string {
	return normalise(`${name} ${brand ?? ""}`);
}

/** The distinct normalised words of a query, in order, as typed. */
function queryWords(query: string): string[] {
	const out: string[] = [];
	for (const t of normalise(query).split(" "))
		if (t !== "" && !out.includes(t)) out.push(t);
	return out;
}

/** Words whose final s or x is not a plural mark, or whose singular would prefix match other
 * foods ("frai" finds "fraise", "pate" finds pâté). */
const INVARIABLE = new Set([
	"ananas",
	"anis",
	"brebis",
	"cassis",
	"frais",
	"gras",
	"mais",
	"noix",
	"panais",
	"pates",
	"pois",
	"radis",
	"souris",
	"asparagus",
	"citrus",
	"couscous",
	"hummus",
	"molasses",
	"octopus",
]);

/** "oeufs" -> "oeuf", "frites" -> "frite", "choux" -> "chou": a final s or x is dropped from words
 * of 5 letters or more (4 letter words like "noix" or "pois" are left alone). The singular is a
 * prefix of the plural, so the token still finds both "Oeuf cru" and "Oeufs brouillés". */
export function singular(word: string): string {
	if (word.length < 5 || INVARIABLE.has(word) || /\d/.test(word)) return word;
	const last = word[word.length - 1];
	if ((last === "s" || last === "x") && word[word.length - 2] !== "s")
		return word.slice(0, -1);
	return word;
}

/** The distinct search tokens of a query, in order, plurals reduced to their singular (singular). */
/** Linking words they say but food names leave out ("filet de poulet" is Ciqual's "Poulet, filet…"):
 * never required to match. Kept only when the query has nothing else. "sans" is not one: it negates. */
export const LINKING_WORDS = new Set([
	"de",
	"du",
	"des",
	"d",
	"la",
	"le",
	"les",
	"l",
	"a",
	"au",
	"aux",
	"en",
	"et",
	"un",
	"une",
	"of",
	"and",
	"with",
	"in",
	"from",
	"an",
	// never "the": it is also "thé" normalised ("thé sans sucre")
]);

export function queryTokens(query: string): string[] {
	const out: string[] = [];
	for (const w of queryWords(query)) {
		const t = singular(w);
		if (!out.includes(t)) out.push(t);
	}
	const meaningful = out.filter((t) => !LINKING_WORDS.has(t));
	return meaningful.length > 0 ? meaningful : out;
}

/** Cut words that name a piece of a food rather than the food ("filet de cabillaud", "pavé de
 * saumon"): a query that finds nothing with them is retried without them. */
export const CUT_WORDS = new Set([
	"filet",
	"pave",
	"escalope",
	"tranche",
	"morceau",
	"dos",
	"darne",
	"aiguillette",
	"cuisse",
	"blanc",
	"fillet",
	"breast",
	"thigh",
	"slice",
	"piece",
	"loin",
	"chunk",
]);

/** The key of the remote search cache: the normalised words as typed, in order, deduplicated
 * (no singular, since the remote search receives the query as typed). */
export const queryKey = (query: string) => queryWords(query).join(" ");

/** A word matched only inside the name's parentheses scores this, whole or prefix, no position bonus. */
export const WEAK_MATCH = 0.5;

/**
 * The normalised words that appear only inside parentheses of a name: "Pain blanc (par ex. :
 * baguette, boule…)" -> baguette, boule, par, ex. They describe or exemplify, they are not what the
 * food is, so "baguette" must not find the bread as strongly as a food named baguette. An unclosed
 * parenthesis runs to the end. Empty without parentheses.
 */
export function parentheticalWords(name: string): Set<string> {
	if (!name.includes("(")) return new Set();
	const inside: string[] = [];
	const outside = normalise(
		name.replace(/\(([^)]*)\)?/g, (_, inner: string) => {
			inside.push(inner);
			return " ";
		}),
	)
		.split(" ")
		.filter(Boolean);
	const out = new Set<string>();
	for (const w of normalise(inside.join(" ")).split(" "))
		if (w !== "" && !outside.includes(w)) out.add(w);
	return out;
}

/** Words that say what a food has not: "sans sucre ajouté", "without sugar", "no salt", "Coffee, non
 * instant". */
const NEGATIONS = new Set(["sans", "without", "no", "non"]);

/**
 * Whether a normalised word says what a food has not ("sans", "without", "no", "non"). The one list
 * for the catalog search and the MCP resolver, which also passes its singular forms ("san").
 */
export const isNegation = (w: string): boolean =>
	NEGATIONS.has(w) || NEGATIONS.has(`${w}s`);

/** Normalised words naming a preparation state, singular or plural, masculine or feminine ("cuit",
 * "crues", "grillée", "raw"). "frite" is not one: it is the food ("Frites"). */
const STATE_WORD =
	/^(crue?s?|cuite?s?|grillee?s?|grilled|poelee?s?|rotie?s?|bouillie?s?|braisee?s?|sautee?s?|frits?|surgelee?s?|appertisee?s?|egouttee?s?|seche?s?|secs?|vapeur|raw|cooked|frozen|dry|dried|boiled|fried|roasted|baked|steamed|poached|braised|sauteed|canned|drained)$/;

/** Whether a normalised word names a preparation state. A state also ends what a negation covers:
 * "Poulet, filet sans peau cru" is a raw fillet without skin. Catalog search and MCP resolver. */
export const isStateWord = (w: string): boolean => STATE_WORD.test(w);

/**
 * The normalised words a name says it has not: after "sans", "without" or "no", up to the next comma,
 * parenthesis or state word ("Muesli pomme noisette sans sucre ajouté" -> sucre, ajoute; "Riz, cuit,
 * sans sel ajouté" -> sel, ajoute; "Poulet, filet sans peau cru" -> peau). A word also said outside
 * such a span is not counted ("Sucre, sans colorant" keeps sucre). Empty without a negation word.
 */
export function negatedWords(name: string): Set<string> {
	const out = new Set<string>();
	const said = new Set<string>();
	for (const part of name.split(/[,()]/)) {
		let negated = false;
		for (const w of normalise(part).split(" ")) {
			if (w === "") continue;
			if (isNegation(w)) {
				negated = true;
				continue;
			}
			if (isStateWord(w)) negated = false;
			(negated ? out : said).add(w);
		}
	}
	for (const w of said) out.delete(w);
	return out;
}

/** Whether a query says a negation itself ("muesli sans sucre"): then a name's negated words match. */
export const saysNegation = (tokens: readonly string[]) =>
	tokens.some((t) => isNegation(t));

/** What the search knows of a table's words (sources/ciqual.ts: CIQUAL_VOCABULARY). */
export interface Vocabulary {
	/** Number of names of the table that contain this normalised word, 0 when unknown. */
	frequency(word: string): number;
	/** The share of `word` among the table's words that start with `token`, by frequency (0 to 1). */
	completionShare(token: string, word: string): number;
}

/** A prefix match scores 1 plus up to this × its completion share: "poul" completes to "poulet" in
 * 69 Ciqual names and to "poulpe" in 2, so chicken gets almost all of it. Below 1, a prefix never
 * beats a whole word (2). */
export const COMMON_COMPLETION = 0.75;

/**
 * How well a food's search text matches the query words; null when it does not match.
 * Every query word must be the prefix of a word of the text ("poul cru" finds "poulet filet cru").
 * A word scores 2 when whole (or the plural of the query word) and 1 when only a prefix, plus up to 1 for an early position and 0.5
 * on the first word. No query words: everything matches with score 0.
 * With the food's raw `name`, a word found only inside its parentheses is weak (WEAK_MATCH, not a
 * head match): "baguette" still finds "Pain blanc (par ex. : baguette, boule…)", far below a food
 * whose name says baguette. The stored search text has no parentheses, so pass the name to get this.
 * With a `vocab` (the Ciqual table's words): a prefix match adds COMMON_COMPLETION × the share of
 * its completion ("poul cru" puts chicken before "Poulpe, cru"), and when the token is itself a
 * word of the table, its feminine forms are whole too ("cru" is whole in "crue" and "crues").
 * With the name too, a word the name says it has not ("sans sucre ajouté": negatedWords) never
 * matches, unless the query says a negation itself: "sucre" does not find a muesli without sugar.
 * `negationOf` reads the negated words from another name than `name` (their own search words for a
 * food: no parentheses to weaken, but the food's own "sans ..." still holds).
 */
export function scoreMatch(
	tokens: readonly string[],
	text: string,
	name?: string | null,
	vocab?: Vocabulary,
	negationOf: string | null | undefined = name,
): number | null {
	if (tokens.length === 0) return 0;
	const words = text.split(" ").filter(Boolean);
	const weak = name ? parentheticalWords(name) : null;
	const negated =
		negationOf && !saysNegation(tokens) ? negatedWords(negationOf) : null;
	let score = 0;
	for (const token of tokens) {
		const isWord = vocab !== undefined && vocab.frequency(token) > 0;
		let best = -1;
		for (let i = 0; i < words.length; i++) {
			const w = words[i] as string;
			if (!w.startsWith(token)) continue;
			if (negated?.has(w)) continue;
			if (weak?.has(w)) {
				if (WEAK_MATCH > best) best = WEAK_MATCH;
				continue;
			}
			// a whole word, or its plural: "oeuf" is whole in "oeufs"; with a vocab, "cru" in "crue(s)"
			const whole =
				w === token ||
				w === `${token}s` ||
				w === `${token}x` ||
				(isWord && (w === `${token}e` || w === `${token}es`));
			const prefix = whole
				? 0
				: 1 + (vocab ? COMMON_COMPLETION * vocab.completionShare(token, w) : 0);
			const s =
				(whole ? 2 : prefix) + Math.max(0, 1 - i / 8) + (i === 0 ? 0.5 : 0);
			if (s > best) best = s;
		}
		if (best < 0) return null;
		score += best;
	}
	return score;
}

/** Words that do not make a food a variant: its state or cooking ("cru", "dur", "poché"), "viande"
 * (the meat as a whole, not a cut), and Ciqual's generic markers ("entier", "nature", "(aliment
 * moyen)", "sans précision", "standard"). */
const PLAIN_WORDS = new Set([
	"cru",
	"crue",
	"crus",
	"crues",
	"cuit",
	"cuite",
	"cuits",
	"cuites",
	"dur",
	"poche",
	"viande",
	"entier",
	"entiere",
	"nature",
	"aliment",
	"moyen",
	"sans",
	"precision",
	"standard",
	"raw",
	"cooked",
	"average",
	"food",
	"meat",
	"plain",
	"regular",
	"boiled",
	"poached",
	"hard",
]);

/** What a plain item adds to its score: under the gap between a whole word and a prefix (1), above a
 * state bonus step (0.25), so it orders foods of equal relevance only. */
export const PLAIN_BONUS = 0.4;

/**
 * PLAIN_BONUS when the food's name is the query and nothing else but plain words (PLAIN_WORDS):
 * "oeuf" puts "Oeuf cru", "Oeuf dur" before "Oeuf d'oie, cru"; "poulet" puts "Poulet, viande crue"
 * before "Poulet, pilon cru"; "pain" puts "Pain (aliment moyen)" first. A name word counts as the
 * query when a query token starts it ("poul" covers "poulet"). 0 otherwise, and without a name.
 */
export function plainBonus(
	tokens: readonly string[],
	name: string | null | undefined,
): number {
	if (!name || tokens.length === 0) return 0;
	const words = normalise(name).split(" ").filter(Boolean);
	if (words.length === 0) return 0;
	let named = false;
	for (const w of words) {
		if (tokens.some((t) => w.startsWith(t))) {
			named = true;
			continue;
		}
		if (!PLAIN_WORDS.has(w)) return 0;
	}
	return named ? PLAIN_BONUS : 0;
}

/**
 * Order of states at equal relevance, lower first. The one place this order
 * lives: catalog search and the MCP use it too (stateBonus).
 *   weighing raw:    raw, dry 0 · frozen 1 · drained, unknown 2 · cooked 3
 *   weighing cooked: cooked 0 · drained 1 (canned food is cooked in the can) · frozen, unknown 2 · raw, dry 3
 *   a container said ("une boîte de thon", "canned"): drained 0 · cooked 1 · frozen, unknown 2 · raw, dry 3
 * "saumon 150 g" offers "Saumon, élevage, cru" before "Saumon, appertisé, égoutté".
 */
export function stateRank(
	state: FoodState,
	weighMode: "raw" | "cooked" | "canned",
): number {
	if (weighMode === "canned") {
		if (state === "drained") return 0;
		if (state === "cooked") return 1;
		if (state === "raw" || state === "dry") return 3;
		return 2;
	}
	if (weighMode === "raw") {
		if (state === "raw" || state === "dry") return 0;
		if (state === "frozen") return 1;
		if (state === "cooked") return 3;
		return 2;
	}
	if (state === "cooked") return 0;
	if (state === "drained") return 1;
	if (state === "raw" || state === "dry") return 3;
	return 2;
}

/** stateRank as a score bonus for rankers that add points: +0.25, +0.125, 0, −0.25. */
export function stateBonus(
	state: FoodState,
	weighMode: "raw" | "cooked",
): number {
	return [0.25, 0.125, 0, -0.25][stateRank(state, weighMode)] as number;
}

export interface Rankable {
	/** searchText(name, brand) */
	text: string;
	state: FoodState;
	/** The raw name, when known: words only inside its parentheses match weakly (scoreMatch). */
	name?: string | null;
}

/**
 * Local search: the items matching every query word, best first. Order: relevance, then the state
 * preferred by weighMode, then the plain item (plainBonus: "Poulet, viande crue" before "Poulet, pilon
 * cru"), then fewer words (the generic "Riz blanc, cru" before longer variants),
 * then the order given (so callers can put "mine" and recents first). Pass the table's `vocab`
 * (CIQUAL_VOCABULARY on the server) so common completions of a prefix win (scoreMatch).
 */
export function rankMatches<T extends Rankable>(
	query: string,
	items: readonly T[],
	weighMode: "raw" | "cooked" = "raw",
	vocab?: Vocabulary,
): T[] {
	const tokens = queryTokens(query);
	const scored: {
		item: T;
		score: number;
		state: number;
		plain: number;
		words: number;
		i: number;
	}[] = [];
	items.forEach((item, i) => {
		const score = scoreMatch(tokens, item.text, item.name, vocab);
		if (score === null) return;
		scored.push({
			item,
			score: Math.round(score * 1e6) / 1e6,
			state: stateRank(item.state, weighMode),
			plain: plainBonus(tokens, item.name),
			words: item.text.split(" ").filter(Boolean).length,
			i,
		});
	});
	return scored
		.sort(
			(a, b) =>
				b.score - a.score ||
				a.state - b.state ||
				b.plain - a.plain ||
				a.words - b.words ||
				a.i - b.i,
		)
		.map((x) => x.item);
}

/** Fats and sauces they weigh: never a spoon or a label serving as their default, but
 * the weight they last put on the scale; with no history, grams (the form starts empty for these). */
const WEIGHED_FAT =
	/\b(huile|beurre|creme|fromage|emmental|comte|parmesan|mozzarella|feta|sauce|mayonnaise|margarine|pesto|oil|butter|cream|cheese|mayo|dressing|ghee)\b/;
export function isWeighedFat(food: {
	name: string;
	aka?: string | null;
}): boolean {
	// fromage blanc and cottage cheese are dairy eaten by the pot, not fats; peanut butter has its own
	// spoon, and ice cream its scoop
	const text = normalise(`${food.name} ${food.aka ?? ""}`).replace(
		/\bfromage (blanc|frais)\b|\b(cottage|cream|curd) cheese\b|\b(peanut|nut|almond) butter\b|\bice cream\b/g,
		"",
	);
	return WEIGHED_FAT.test(text);
}
