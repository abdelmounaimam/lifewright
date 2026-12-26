// Server side matching for log_food: a food name said aloud becomes one food,
// or a short list to choose from. The client model splits the sentence ("200 g de blanc de poulet au
// déjeuner" → query "blanc de poulet", 200, "g"); this file only matches.
//
// Order of the search, first tier that answers wins: a saved meal with a close name, my foods, recents,
// Ciqual (raw states first when they weigh raw), and Open Food Facts for an explicit brand, a barcode,
// or a name nothing local has ("Marmite": offered to choose, logged at once only on an exact name).
//
// THE AMBIGUITY RULE. Ciqual names a food "<food>, <cut or variety>, <state>": the words before the
// first comma (the head) say which food it is (a product or their own food has no such convention: its
// whole name is the head). Each candidate gets a score:
//   0.5  × the share of query words found in its name (prefix match, plural and accents ignored, a
//          few synonyms: "blanc" of poultry is Ciqual's "filet"). Ciqual names a food in French and
//          in English: the query is read in the language it matches best, whichever the person reads
// + 0.25 × the share of query words found in its head ("huile d'olive" is not a sardine "à l'huile
//          d'olive")
// + 0.25 × the share of the head's words the query covers ("banane" is "Banane, chair sans peau"
//          before "Banane plantain")
// − 0.1 × stateRank / 3  by the engine's order of states (src/food/text.ts: raw and dry, frozen,
//        drained or unknown, cooked when they weigh raw; the reverse when they weigh cooked), unless the
//        query names a state itself ("cuit", "cru")
// − 0.1  when the name carries a variant they did not say ("bio", "label rouge", "fermier"): the plain
//        food wins over its premium versions, which stay one word away ("poulet bio")
// + 0.1  when Ciqual marks it as the default version ("standard", "(aliment moyen)"): "pâtes" is
//        "Pâtes sèches, standard, crues" before "Pâtes sèches, aux oeufs, crues"; or when it is the plain
//        item: its head fully said, and every other word of its name one they said ("Yaourt ou lait
//        fermenté, nature" for "yaourt nature"). Counted once.
// + 0.2  when the name is exactly the query.
// + 0.1  when a word they said is matched through a synonym and Ciqual gives it as an example in
//        parentheses: "baguette" is "Pain blanc (par ex. : baguette, boule…)"
// Neutral in a name (never asked of the query): numbers and what they measure ("50 % de cacao
// environ", "0% MG", "40% de cacao et plus"), "environ", and the other side of an "ou" alternative
// ("Yaourt ou lait fermenté" is a yaourt for "yaourt"; "Riz thaï ou basmati" is a basmati for
// "basmati"). When a brand is given and the food has that brand, only the name's words are scored.
// Words inside parentheses are examples or notes, not the food: a query word found only there counts
// half and never makes a confident match ("Pain blanc (… baguette …)" is not found by its example
// alone). A Ciqual name whose first head word (the food itself: "Sandwich" of "Sandwich baguette")
// no query word matches is never confident either.
// Candidates with the same name, brand and values (the same food twice: a second create_food, a
// cached copy) count once, the one of the lowest tier kept.
// A candidate is confident when every query word is found and its score reaches CONFIDENT (0.7).
// A tier is decisive when its best candidate is confident; that candidate is logged only if it beats
// the runner up of the same tier by MARGIN (0.1); otherwise nothing is logged and the top three are
// offered. No tier decisive: the top three overall are offered. No candidate at all: not found.
// Two exceptions to the margin: candidates in a near tie that name the same food and differ only by
// state ("Riz thaï ou basmati, cru" and "Riz basmati, cuit") log the one in the state they weigh in
// (said back, with its undo); and their one food of the brand they named, with every word, is logged.
// A list to choose from: their foods first, then the state they weigh in, then the score, ties in
// search_foods order (the service's).
// A Ciqual food carrying portions is one of theirs (Ciqual has none at the source: they added "1 banana =
// 120 g"), so it counts in the "my foods" tier; so does any food in one of their saved meals (a scanned
// product they have never logged alone).

import type {
	Food,
	FoodHit,
	FoodService,
	FoodSource,
	LastUse,
	Meal,
	SavedMealView,
	Serving,
} from "#/food/contract";
import { foodDensity } from "#/food/engine/nutrients";
import {
	CONTAINER_AT_ONCE_KCAL,
	CONTAINER_SAID,
	CONTAINERS,
	type ContainerKind,
	type PortionKind,
	usualPortion,
} from "#/food/engine/portions";
import { everydayFood } from "#/food/everyday";
import {
	alternatives,
	BROADER,
	SYNONYMS,
	sameFoodRewrites,
} from "#/food/synonyms";
import {
	CUT_WORDS,
	isNegation,
	isStateWord,
	normalise,
	stateRank,
} from "#/food/text";
import { FoodError, isFoodError, isUnavailable } from "#/server/food/errors";

import { dec1Trim, trustedLabel } from "./present";
import { format } from "./service";

/** How a food is wanted: as they weigh (raw or cooked, their setting), or canned ("une boîte de thon"). */
export type WeighMode = "raw" | "cooked" | "canned";

export const MATCH = {
	confident: 0.7,
	margin: 0.1,
	queryWeight: 0.5,
	headQueryWeight: 0.25,
	headWeight: 0.25,
	stateBonus: 0.1,
	exactBonus: 0.2,
	variantPenalty: 0.1,
	defaultBonus: 0.1,
	usageWeight: 0.05,
	usageCap: 0.25,
	exampleBonus: 0.1,
	/** a query word found only inside parentheses counts this share of a word */
	parenShare: 0.5,
	choices: 3,
} as const;

const STOP = new Set([
	"de",
	"du",
	"des",
	"d",
	"la",
	"le",
	"les",
	"l",
	"au",
	"aux",
	"a",
	"en",
	"et",
	"un",
	"une",
	"mon",
	"ma",
	"mes",
	"of",
	// never "the": it is also "thé" normalised ("thé sans sucre")
	"an",
	"some",
	"my",
	"with",
	"in",
	"from",
]);

/** Sourcing variants of the same food (normalised): a premium version, not another food. */
const VARIANT_WORDS = new Set([
	"bio",
	"label",
	"fermier",
	"fermiere",
	"plein",
	"air",
	"aop",
	"igp",
	"organic",
	"free",
	"range",
]);
/** Ciqual's "prêt à boire", "infusé", "ready to drink" or "brewed" (normalised words): the drink, not its powder, grounds or
 * leaves ("Thé infusé" before "Thé, feuille"). */
const readyToDrink = (name: string[]) =>
	name.some(
		(w, i) =>
			w === "infuse" ||
			w === "brewed" ||
			(w === "pret" && name[i + 1] === "a" && name[i + 2] === "boire") ||
			(w === "ready" && name[i + 1] === "to" && name[i + 2] === "drink"),
	);
/** Words of a flavoured version (normalised, stemmed): unsaid, it comes after the plain one ("Thé
 * infusé" before "Boisson au thé, aromatisée"). */
const FLAVOUR_WORDS = new Set([
	"aromatise",
	"aromatisee",
	"arome",
	"parfum",
	"parfume",
	"parfumee",
	"flavoured",
	"flavored",
	"flavour",
	"flavor",
]);
/** Flavours after "au", "aux", "à la" ("aux fruits", "aux céréales", "à la vanille") or "sur lit de"
 * (normalised, stemmed): unsaid, a flavoured version comes after the plain one ("yaourt" is "Yaourt
 * ou lait fermenté, nature" before "..., aux fruits"). */
const FLAVOUR_AFTER = new Set([
	"fruit",
	"cereale",
	"chocolat",
	"copeau",
	"vanille",
	"caramel",
	"miel",
	"creme",
	"fraise",
	"framboise",
	"abricot",
	"peche",
	"citron",
	"coco",
]);
const FLAVOUR_LEAD = new Set(["au", "aux", "a", "la", "l", "with"]);
/** Sweetened (normalised, stemmed): a flavour too, unless a number measures it ("50 % de sucre"). */
const SWEET_WORDS = new Set(["sucre", "sucree", "sweetened"]);
/** The plain version of a food in Ciqual's words: "Yaourt ou lait fermenté, nature", "Thon, au
 * naturel, appertisé, égoutté". Unsaid, it still counts as said for the plain item. */
const PLAIN_DEFAULT = new Set(["nature", "naturel", "plain"]);
/** Words naming the dry form of a drink ("café moulu", "chocolat en poudre"). */
const DRY_FORMS = new Set([
	"moulu",
	"poudre",
	"soluble",
	"grain",
	"capsule",
	"dosette",
	"feuille",
	"sachet",
	"powder",
	"instant",
	"bean",
	"leave",
	"leaf",
	"bag",
]);
/** Words that say nothing about which food it is ("(aliment moyen)", "standard"). */
const NEUTRAL_WORDS = new Set([
	"aliment",
	"moyen",
	"standard",
	"preemballe",
	"pret",
	"boire",
	"ou",
	"environ",
	"food",
	"average",
	"regular",
	"prepacked",
	"ready",
	"drink",
	"or",
	"to",
	"approximately",
	"about",
]);
/** Words a measure is of, after a number: "50 % de cacao", "0% MG", "20 % de matières grasses". */
const MEASURED = new Set([
	"cacao",
	"mg",
	"matiere",
	"grasse",
	"mat",
	"gr",
	"sucre",
	"cocoa",
	"fat",
	"sugar",
]);
/** Cooking notes that do not make another food: "cuit à l'eau, sans sel ajouté" (stemmed words). */
const COOKING_NOTE = new Set([
	"san",
	"sel",
	"ajoute",
	"eau",
	"sale",
	"salee",
	"no",
	"without",
	"salt",
	"salted",
	"unsalted",
	"added",
	"water",
	"boiled",
]);
const isNumber = (w: string) => /^\d/.test(w);

/** Plural to singular, for both sides of a match: "crues" → "crue", "oeufs" → "oeuf". */
export const stem = (w: string) =>
	w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w;

const words = (s: string) =>
	normalise(s)
		.split(" ")
		.filter((w) => w !== "")
		.map(stem);

/** The query's words (stop words dropped), each with the spellings that count as it. */
export function queryAlternatives(query: string): string[][] {
	return words(query)
		.filter((w) => !STOP.has(w))
		.map((w) => [w, ...(SYNONYMS[w] ?? [])]);
}

export type Candidate = {
	hit: FoodHit;
	score: number;
	/** every query word found in the name */
	allWords: boolean;
	/** which food it is without its state (rateHit), to see two candidates differ only by state */
	key?: string;
	/** its place in the search's results (search_foods order), for ties and lists to choose from */
	pos?: number;
	/** the brand they named is this food's brand */
	branded?: boolean;
	/** they said its first word or half its words (rateHit): an own food is decisive only then */
	covers?: boolean;
	/** words of its name they did not say (rateHit): the plainest of near equal foods has the fewest */
	extra?: number;
	/** matched through a broader name of what they said (rateHit: "baguette" as "pain"): their own foods
	 * and recents never decide so ("Pain complet" is not a baguette) */
	broad?: boolean;
};

/**
 * What their own use adds inside a tier: 0.05 per doubling of the times they logged it, up to 0.25. One
 * accidental log (0.05) never beats a food used 28 times (0.24). It orders and separates candidates;
 * it never makes a weak match confident.
 */
export const usageBonus = (hit: Pick<FoodHit, "lastUse">) =>
	Math.min(
		MATCH.usageCap,
		MATCH.usageWeight * Math.log2(1 + (hit.lastUse?.count ?? 0)),
	);

const rank = (c: Candidate) => c.score + usageBonus(c.hit);
/** The rank in thousandths: two names worth the same score (0,908 and 0,908 reached by other sums)
 * are a tie, read in search_foods order, never in the order of a float rounding. */
const tieRank = (c: Candidate) => Math.round(rank(c) * 1000);

const isHeadWord = (w: string) =>
	!STOP.has(w) &&
	!isStateWord(w) &&
	!VARIANT_WORDS.has(w) &&
	!NEUTRAL_WORDS.has(w) &&
	!isNumber(w);

/**
 * The positions of a name's words that say nothing about which food it is: in the head, a number and
 * what it measures ("50 de cacao environ", "40 de cacao et plus"); anywhere, the unsaid side of an "ou"
 * alternative inside one comma segment (the word before "ou" against the words after it, up to the
 * comma). `segments` are [start, end) positions; `used` the words the query matched.
 */
function neutralPositions(
	name: string[],
	headLength: number,
	segments: [number, number][],
	used: ReadonlySet<number>,
): Set<number> {
	const out = new Set<number>();
	// in the head only: after the head, "0% MG" is another food ("Yaourt ..., nature, 0% MG")
	for (let i = 0; i < headLength; i++) {
		if (!isNumber(name[i] as string)) continue;
		out.add(i);
		let j = i + 1;
		while (j < name.length && STOP.has(name[j] as string)) j++;
		while (j < name.length && MEASURED.has(name[j] as string)) out.add(j++);
		if (name[j] === "environ") out.add(j++);
		if (name[j] === "et" && name[j + 1] === "plu") out.add(j + 1);
	}
	for (const [start, end] of segments)
		for (let i = start + 1; i < end; i++) {
			if (name[i] !== "ou" && name[i] !== "or") continue;
			const a = [i - 1];
			const b = Array.from({ length: end - i - 1 }, (_, k) => i + 1 + k);
			const said = (xs: number[]) => xs.some((x) => used.has(x));
			for (const x of said(b) && !said(a) ? a : b) out.add(x);
		}
	return out;
}

/** The name without its parenthesised parts ("Pain blanc (par ex. : baguette)" → "Pain blanc "). */
const outsideParens = (s: string) => s.replace(/\([^)]*(\)|$)/g, " ");
/** The parenthesised parts only. */
const insideParens = (s: string) =>
	[...s.matchAll(/\(([^)]*)(?:\)|$)/g)].map((m) => m[1]).join(" ");

/** The score of the rule above, and whether every query word was found (a full, confident match). */
export function rateHit(
	alts: string[][],
	hit: Pick<FoodHit, "name" | "brand" | "state"> &
		Partial<Pick<FoodHit, "source">>,
	weighMode: WeighMode,
): {
	score: number;
	allWords: boolean;
	key: string;
	covers: boolean;
	extra: number;
	broad: boolean;
} {
	if (alts.length === 0)
		return {
			score: 0,
			allWords: false,
			key: "",
			covers: false,
			extra: 0,
			broad: false,
		};
	// the head is Ciqual's convention; a product's name ("Oven chips, extra thin, frozen") is all head
	const ciqualLike = hit.source === "ciqual" || hit.source === undefined;
	const plain = outsideParens(hit.name);
	const head =
		!ciqualLike || !plain.includes(",")
			? plain
			: plain.slice(0, plain.indexOf(","));
	const headLength = words(head).length;
	const name = words(plain);
	// the comma segments, as positions in `name` (an "ou" alternative stays inside its segment)
	const segments: [number, number][] = [];
	let at = 0;
	for (const part of plain.split(",")) {
		const n = words(part).length;
		segments.push([at, at + n]);
		at += n;
	}
	const brand = words(hit.brand ?? "");
	const paren = words(insideParens(hit.name));
	const parenFrom = name.length + brand.length;
	const all = [...name, ...brand, ...paren];
	// what the name says the food has not ("sans sucre ajouté", "non instantané": the words after a
	// negation, text.ts isNegation, up to the comma or a state, "Poulet, filet sans peau cru" is raw):
	// never one of their words, unless they said a negation themselves ("muesli sans sucre"), and never a
	// word of the name they did not say (extra)
	const notHad = new Set<number>();
	for (const [start, end] of segments) {
		const k = name.findIndex((w, i) => i >= start && i < end && isNegation(w));
		if (k < 0) continue;
		notHad.add(k);
		for (let i = k + 1; i < end && !isStateWord(name[i] as string); i++)
			notHad.add(i);
	}
	const saysNot = alts.some((a) => isNegation(a[0] as string));
	const negated = saysNot
		? new Set<number>()
		: new Set([...notHad].filter((i) => !isNegation(name[i] as string)));
	const used = new Set<number>();
	let found = 0;
	let inHead = 0;
	let weak = false;
	let example = false;
	let broad = false;
	for (const options of alts) {
		const matches = (w: string, j: number) =>
			!used.has(j) && !negated.has(j) && options.some((o) => w.startsWith(o));
		// a word in the head first, so "huile" of "Huile combinée, ... d'huile d'olive" counts there;
		// then the rest of the name and the brand; inside parentheses last
		let i = all.findIndex((w, j) => j < headLength && matches(w, j));
		if (i < 0) i = all.findIndex((w, j) => j < parenFrom && matches(w, j));
		if (i < 0) i = all.findIndex(matches);
		if (i < 0) continue;
		used.add(i);
		if (i >= parenFrom) {
			found += MATCH.parenShare;
			weak = true;
			continue;
		}
		found++;
		if (i < headLength) inHead++;
		// matched through a synonym, and the word they said is Ciqual's own example in parentheses
		const said = options[0] as string;
		const bySynonym = !(all[i] as string).startsWith(said);
		if (bySynonym && paren.some((w) => w.startsWith(said))) example = true;
		if (bySynonym && BROADER.has(said)) broad = true;
	}
	const neutral = neutralPositions(name, headLength, segments, used);
	const counts = (w: string, i: number) => isHeadWord(w) && !neutral.has(i);
	const headWords = name
		.slice(0, headLength)
		.map((w, i) => ({ w, i }))
		.filter(({ w, i }) => counts(w, i));
	const covered = headWords.filter(({ i }) => used.has(i)).length;
	const headShare = headWords.length ? covered / headWords.length : 0;
	// the food itself ("Sandwich" of "Sandwich baguette"): a Ciqual name must be matched on it
	const nounMissed =
		ciqualLike && headWords[0] !== undefined && !used.has(headWords[0].i);
	let score =
		MATCH.queryWeight * (found / alts.length) +
		MATCH.headQueryWeight * (inHead / alts.length) +
		MATCH.headWeight * headShare;
	// the engine's order of states (stateRank: raw and dry, frozen, drained or unknown, cooked when they
	// weigh raw), one third of the penalty per step: "saumon" is "Saumon, cru" before "Saumon,
	// appertisé, égoutté", which stays before "Saumon, cuit"
	const queryNamesState = alts.some((a) => a.some((o) => isStateWord(o)));
	if (!queryNamesState)
		score -= (MATCH.stateBonus * stateRank(hit.state, weighMode)) / 3;
	const unsaid = name.some((w, i) => VARIANT_WORDS.has(w) && !used.has(i));
	if (unsaid) score -= MATCH.variantPenalty;
	// a flavoured version they did not ask for comes after the plain one: "aromatisé", "sucré", "aux
	// fruits", "aux céréales", also on the unsaid side of an "ou" ("nature ou aux fruits")
	const flavoured = name.some(
		(w, i) =>
			!used.has(i) &&
			!notHad.has(i) &&
			(FLAVOUR_WORDS.has(w) ||
				(SWEET_WORDS.has(w) && !neutral.has(i)) ||
				(FLAVOUR_AFTER.has(w) &&
					(FLAVOUR_LEAD.has(name[i - 1] as string) ||
						(name[i - 1] === "de" && name[i - 2] === "lit")))),
	);
	if (flavoured) score -= MATCH.variantPenalty;
	// the default version: "standard", "(aliment moyen)", or the plain colour ("Riz blanc" before
	// "Riz rouge" and "Riz complet")
	const full = [...name, ...paren];
	// the plain item: its head all said, and every other word of the name one they said ("Yaourt ou
	// lait fermenté, nature" for "yaourt nature", not "..., nature, sucré")
	const tail = name
		.map((w, i) => ({ w, i }))
		.filter(({ w, i }) => i >= headLength && counts(w, i));
	// "nature" or "naturel" unsaid counts as said: it is the plain version ("yaourt" is "Yaourt ou lait
	// fermenté, nature")
	const plainSaid = ({ w, i }: { w: string; i: number }) =>
		used.has(i) || PLAIN_DEFAULT.has(w);
	const plainItem =
		ciqualLike &&
		headLength < name.length &&
		headWords.length > 0 &&
		headShare === 1 &&
		tail.length > 0 &&
		tail.every(plainSaid);
	if (
		full.includes("standard") ||
		full.includes("average") ||
		name.includes("blanc") ||
		(full.includes("aliment") && full.includes("moyen")) ||
		plainItem
	)
		score += MATCH.defaultBonus;
	// "nature" is the default version itself, not only a plain item: it comes before Ciqual's averages
	// ("..., nature, sans précision sur teneur ... (aliment moyen)", "..., nature ou aux fruits (aliment
	// moyen)"), said or not, unless a flavour is in the name
	if (
		plainItem &&
		!flavoured &&
		tail.some(({ w }) => w === "nature" || w === "plain")
	)
		score += MATCH.defaultBonus;
	if (example) score += MATCH.exampleBonus;
	// a drink as they drink it: "café" is "Café, non instantané, ..., prêt à boire" before the ground
	// coffee or the soluble powder, unless they name the dry form
	if (readyToDrink(name) && !alts.some((a) => a.some((o) => DRY_FORMS.has(o))))
		score += MATCH.defaultBonus;
	const bare = name.filter((w) => !STOP.has(w)).join(" ");
	if (bare === alts.map((a) => a[0]).join(" ")) score += MATCH.exactBonus;
	// which food it is, without its state or cooking notes: "riz basmati" for both "Riz thaï ou
	// basmati, cru" and "Riz basmati, cuit, sans sel ajouté"
	// (nor what it has not: "Pomme de terre, sans peau, crue" is the potato of "Pomme de terre, cuite")
	const key = name
		.filter((w, i) => counts(w, i) && !COOKING_NOTE.has(w) && !notHad.has(i))
		.join(" ");
	// how much of the name they said: its first word (after a cut: "Blanc de dinde" is a dinde), or at
	// least half of its words (an own food is decisive only so: "raisin" is not their "Muesli raisin")
	const own = name.map((w, i) => ({ w, i })).filter(({ w }) => !STOP.has(w));
	const saidOwn = own.filter(({ i }) => used.has(i)).length;
	const lead = own.find(({ w }) => !CUT_WORDS.has(w)) ?? own[0];
	const covers =
		own.length > 0 &&
		((lead !== undefined && used.has(lead.i)) || saidOwn * 2 >= own.length);
	// the words of the name they did not say, beyond states, notes and neutral words: the plainest of
	// near equal foods has the fewest ("Jus d'orange, frais" before "..., à base de concentré")
	const extra = name.filter(
		(w, i) =>
			counts(w, i) &&
			!COOKING_NOTE.has(w) &&
			!used.has(i) &&
			!notHad.has(i) &&
			!PLAIN_DEFAULT.has(w),
	).length;
	return {
		score: Math.round(score * 1000) / 1000,
		allWords: found === alts.length && !weak && !nounMissed,
		key,
		covers,
		extra,
		broad,
	};
}

export const scoreHit = (
	alts: string[][],
	hit: Pick<FoodHit, "name" | "brand" | "state"> &
		Partial<Pick<FoodHit, "source">>,
	weighMode: WeighMode,
) => rateHit(alts, hit, weighMode).score;

const TIER: Record<FoodHit["origin"], number> = {
	mine: 0,
	recent: 1,
	ciqual: 2,
	off_cache: 3,
	off_remote: 3,
};

export type Decision =
	/** `exact`: an Open Food Facts product whose name is exactly what they said (their words, so said aloud);
	 * `byState`: chosen over the same food in another state because they weigh in this one */
	| {
			kind: "found";
			hit: FoodHit;
			how: FoodHit["origin"];
			exact?: boolean;
			byState?: { weighMode: WeighMode; others: FoodHit[] };
			/** the plainest of foods with near equal values, logged; `close`: the others (said back) */
			close?: FoodHit[];
	  }
	| { kind: "choose"; candidates: FoodHit[] }
	| { kind: "none" };

/** The same food twice (same name, brand, basis and values): one key. */
const sameFood = (h: FoodHit) =>
	[
		normalise(h.name),
		normalise(h.brand ?? ""),
		h.basis,
		h.kcalPer100 === null ? "" : Math.round(h.kcalPer100 * 10),
		h.proteinPer100 === null ? "" : Math.round(h.proteinPer100 * 10),
	].join("|");

/** Candidates of the same food counted once: the lowest tier kept, then the one they use most. */
export function mergeSame(scored: Candidate[]): Candidate[] {
	const kept = new Map<string, Candidate>();
	for (const c of scored) {
		const k = sameFood(c.hit);
		const prev = kept.get(k);
		if (
			!prev ||
			TIER[c.hit.origin] < TIER[prev.hit.origin] ||
			(TIER[c.hit.origin] === TIER[prev.hit.origin] && rank(c) > rank(prev))
		)
			kept.set(k, c);
	}
	return [...kept.values()];
}

/**
 * The order a list to choose from is read in: their own foods first, then the engine's order of states
 * (raw and dry before cooked when they weigh raw), then the score. "riz basmati" offers "Riz thaï ou
 * basmati, cru" first, so "le premier" is the raw one.
 */
function offered(
	list: Candidate[],
	stateOrder: ((h: FoodHit) => number) | undefined,
): FoodHit[] {
	const top = list.slice(0, MATCH.choices);
	const mine = (c: Candidate) => (TIER[c.hit.origin] === 0 ? 0 : 1);
	// then the score, whose ties are in search_foods order (decide's byScore): both tools read the
	// same foods the same way
	return top
		.map((c, i) => ({ c, i }))
		.sort(
			(a, b) =>
				mine(a.c) - mine(b.c) ||
				(stateOrder ? stateOrder(a.c.hit) - stateOrder(b.c.hit) : 0) ||
				a.i - b.i,
		)
		.map(({ c }) => c.hit);
}

/**
 * A near tie of the same food in different states ("Riz thaï ou basmati, cru" and "Riz basmati, cuit,
 * sans sel ajouté"): the one in the state they weigh in (stateOrder 0), when it is the only one; else
 * null. Without stateOrder (the query names a state) never.
 */
export function stateOnly(
	tied: Candidate[],
	stateOrder: ((h: FoodHit) => number) | undefined,
): { pick: Candidate; others: Candidate[] } | null {
	if (!stateOrder || tied.length < 2) return null;
	const [first] = tied;
	if (!first?.key || tied.some((c) => c.key !== first.key)) return null;
	const weighed = tied.filter((c) => stateOrder(c.hit) === 0);
	if (weighed.length !== 1 || !weighed[0]) return null;
	const others = tied.filter((c) => c !== weighed[0]);
	// the others in another state, known: not the same food twice with no state
	if (
		others.some(
			(c) => c.hit.state === null || c.hit.state === weighed[0]?.hit.state,
		)
	)
		return null;
	return { pick: weighed[0], others };
}

/** Two values per 100 within this share are the same number for them. */
export const CLOSE_SHARE = 0.05;
/** The share for foods of the same base (sameBase: "Riz blanc, cuit" 155 kcal and "Riz basmati,
 * cuit" 148, "Riz blanc étuvé, cuit" 146): the same food to them, a few kcal apart. */
export const CLOSE_SHARE_SAME_BASE = 0.1;
/** Under these, a difference is noise whatever its share: 0.3 g of protein, 2 kcal. */
const CLOSE_PROTEIN_G = 0.5;
const CLOSE_KCAL = 2;
/** Drinks under this many kcal per 100 (and under 1 g of protein) are all "nothing" to them: three
 * coffees at 2 to 6 kcal, teas at 0 to 5. */
export const NEAR_ZERO_KCAL = 10;

/** The first word of a name that says which food it is ("riz" of "Riz basmati, cuit"). */
const baseWord = (name: string) =>
	words(outsideParens(name)).find((w) => !STOP.has(w)) ?? "";

/** Foods of the same base: the same first word and the same state ("Riz blanc, cuit" and "Riz
 * basmati, cuit"; never "Riz, cru" against "Riz, cuit"). */
export function sameBase(hits: Pick<FoodHit, "name" | "state">[]): boolean {
	const [first] = hits;
	if (!first) return false;
	const base = baseWord(first.name);
	return (
		base !== "" &&
		hits.every((h) => baseWord(h.name) === base && h.state === first.state)
	);
}

/**
 * Whether foods give the same numbers: the same basis, kcal per 100 within `share` (CLOSE_SHARE) of
 * the largest, and protein per 100 within that share too, of the largest protein or of the energy (a
 * gram of protein is 4 kcal: almonds at 21.4 and 18.8 g in 631 kcal differ by 1.6 % of the food).
 * Drinks that are all near zero (NEAR_ZERO_KCAL) give the same numbers.
 */
export function sameNumbers(hits: FoodHit[], share = CLOSE_SHARE): boolean {
	const spread = (xs: (number | null)[]) => {
		if (xs.some((x) => x === null)) return null;
		const ns = xs as number[];
		return { hi: Math.max(...ns), d: Math.max(...ns) - Math.min(...ns) };
	};
	const k = spread(hits.map((h) => h.kcalPer100));
	const p = spread(hits.map((h) => h.proteinPer100));
	if (hits.length < 2 || !k || !p) return false;
	if (hits.some((h) => h.basis !== hits[0]?.basis)) return false;
	if (k.hi < NEAR_ZERO_KCAL && p.hi < 2 * CLOSE_PROTEIN_G) return true;
	return (
		k.d <= Math.max(CLOSE_KCAL, share * k.hi) &&
		p.d <= Math.max(CLOSE_PROTEIN_G, share * p.hi, (share * k.hi) / 4)
	);
}

/**
 * A near tie of foods that give the same numbers ("Amande, émondée" 615 kcal and "Amande, avec peau"
 * 631; three orange juices at 45 kcal; within 10 % for foods of the same base, sameBase: "Riz blanc,
 * cuit" and "Riz basmati, cuit"): asking would only make them pick a name. The plainest is
 * logged: the state they weigh in first ("Haricot vert, surgelé, cru" before "..., cuit"), then the
 * fewest words they did not say, then the shortest name. The others are said back. Null when the
 * numbers differ or fewer than two foods have every word they said.
 */
export function plainestOf(
	tied: Candidate[],
	weighMode: WeighMode,
): { pick: Candidate; others: Candidate[] } | null {
	const full = tied.filter((c) => c.allWords);
	const hits = full.map((c) => c.hit);
	const share = sameBase(hits) ? CLOSE_SHARE_SAME_BASE : CLOSE_SHARE;
	if (full.length < 2 || !sameNumbers(hits, share)) return null;
	const plainLength = (c: Candidate) => outsideParens(c.hit.name).trim().length;
	const [pick, ...others] = [...full].sort(
		(a, b) =>
			stateRank(a.hit.state, weighMode) - stateRank(b.hit.state, weighMode) ||
			(a.extra ?? 0) - (b.extra ?? 0) ||
			plainLength(a) - plainLength(b) ||
			tieRank(b) - tieRank(a) ||
			(a.pos ?? 0) - (b.pos ?? 0),
	);
	return pick ? { pick, others } : null;
}

/**
 * The rule at the top of this file, on hits already scored. `stateOrder` orders a list to choose
 * from (stateRank, unless the query names a state).
 */
export function decide(
	scored: Candidate[],
	allowOff: boolean,
	stateOrder?: (h: FoodHit) => number,
	weighMode: WeighMode = "raw",
): Decision {
	const pool = mergeSame(scored).filter(
		(c) => allowOff || TIER[c.hit.origin] < 3,
	);
	// inside a tier, their own use counts too (usageBonus); confidence stays on the name alone; a tie in
	// search_foods order
	const byScore = (a: Candidate, b: Candidate) =>
		tieRank(b) - tieRank(a) || (a.pos ?? 0) - (b.pos ?? 0);
	// in thousandths: 0,975 − 0,875 must count as the full margin
	const near = (a: Candidate, b: Candidate) =>
		Math.round((rank(a) - rank(b)) * 1000) < MATCH.margin * 1000;
	if (pool.length === 0) return { kind: "none" };
	for (const tier of [0, 1, 2, 3]) {
		const list = pool.filter((c) => TIER[c.hit.origin] === tier).sort(byScore);
		// their one food of the brand they named, with every word they said: no question
		const branded = list.filter((c) => c.allWords && c.branded);
		if (tier === 0 && branded.length === 1 && branded[0])
			return { kind: "found", hit: branded[0].hit, how: branded[0].hit.origin };
		// their own food decides only when they said its first word or half its name ("sucre" is not their
		// muesli, "pomme" not their "Muesli pomme noisette"): else the generic food is looked for
		const best = list.find(
			(c) =>
				c.allWords &&
				c.score >= MATCH.confident &&
				(tier !== TIER.mine || c.covers !== false) &&
				(tier > TIER.recent || c.broad !== true),
		);
		if (!best) continue;
		const second = list.find((c) => c !== best);
		if (second && near(best, second)) {
			// the same food in several states; else the same among the plainest names of the tie (the
			// fewest words they did not say: "Pomme de terre, sans peau, crue", "..., appertisée, égouttée"
			// and "..., cuite (aliment moyen)" without "Pomme de terre nouvelle ou primeur, crue")
			const tied = list.filter((c) => c.allWords && near(best, c));
			const fewest = Math.min(...tied.map((c) => c.extra ?? 0));
			const byState =
				stateOnly(tied, stateOrder) ??
				stateOnly(
					tied.filter((c) => (c.extra ?? 0) === fewest),
					stateOrder,
				);
			if (byState)
				return {
					kind: "found",
					hit: byState.pick.hit,
					how: byState.pick.hit.origin,
					byState: { weighMode, others: byState.others.map((c) => c.hit) },
				};
			// generic foods (recents, Ciqual) that give the same numbers: the plainest, the others said
			// back; their own foods and packaged products are theirs to choose
			const plainest =
				tier === TIER.recent || tier === TIER.ciqual
					? plainestOf(
							list.filter((c) => near(best, c)),
							weighMode,
						)
					: null;
			if (plainest)
				return {
					kind: "found",
					hit: plainest.pick.hit,
					how: plainest.pick.hit.origin,
					close: plainest.others.map((c) => c.hit),
				};
			const rest = pool.filter((c) => !list.includes(c)).sort(byScore);
			const theirs = rest.filter((c) => TIER[c.hit.origin] === 0);
			return {
				kind: "choose",
				candidates: offered(
					[...theirs, ...list, ...rest.filter((c) => !theirs.includes(c))],
					stateOrder,
				),
			};
		}
		// a generic food whose other state was there too: said back, the state they weigh in (their own
		// foods and recents are their habit, not a choice made for them)
		const others =
			stateOrder && tier === TIER.ciqual
				? pool.filter(
						(c) =>
							c !== best &&
							c.allWords &&
							c.key === best.key &&
							c.hit.state !== null &&
							c.hit.state !== best.hit.state,
					)
				: [];
		if (others.length && stateOrder?.(best.hit) === 0 && best.hit.state)
			return {
				kind: "found",
				hit: best.hit,
				how: best.hit.origin,
				byState: { weighMode, others: others.map((c) => c.hit) },
			};
		return { kind: "found", hit: best.hit, how: best.hit.origin };
	}
	// no tier is sure: their own foods are offered first (the service found them by their full text,
	// a word of the brand, or of its category), then the best names; the same in a near tie above
	const mine = (c: Candidate) => (TIER[c.hit.origin] === 0 ? 0 : 1);
	return {
		kind: "choose",
		candidates: offered(
			[...pool].sort((a, b) => mine(a) - mine(b) || byScore(a, b)),
			stateOrder,
		),
	};
}

/** Whether the brand they said is this food's brand: "Siggi" for "Siggi's", "St Hubert" for "St-Hubert". */
export function brandMatches(said: string, brand: string | null): boolean {
	if (!brand) return false;
	const a = normalise(said).replace(/ /g, "");
	const b = normalise(brand).replace(/ /g, "");
	return a.length >= 2 && b.length >= 2 && (b.startsWith(a) || a.startsWith(b));
}

/** Container words of canned food, in a query or a unit ("boîte", "conserve", "tin"). */
const CANNED_WORDS = ["boite", "conserve", "tin", "canned", "tinned"];
const CANNED_SAID =
	/(^|[^\p{L}])(bo[iî]tes?|conserves?|tins?|tinned|canned)($|[^\p{L}])/iu;
const CANNED_SAID_ALL =
	/(^|[^\p{L}])((en|de|d'|in) ?)?(bo[iî]tes?|conserves?|tins?|tinned|canned)(?=$|[^\p{L}])/giu;
/** Whether a unit names a container of canned food ("boîte", "1 conserve", "tin"). */
export const saysCanned = (unit: string | null | undefined) =>
	normalise(unit ?? "")
		.split(" ")
		.map(stem)
		.some((w) => CANNED_WORDS.includes(w));
/** A canned candidate: drained, or "canned", "appertisé" or "en conserve" in one of its names. */
const isCanned = (h: Pick<FoodHit, "name" | "state" | "otherName">) =>
	h.state === "drained" ||
	/appertis|conserve|canned/i.test(`${h.name} ${h.otherName ?? ""}`);

type Rating = ReturnType<typeof rateHit>;
/** Every word found first, then the score. */
const isBetter = (a: Rating, b: Rating) =>
	a.allWords === b.allWords ? a.score > b.score : a.allWords;
const better = (a: Rating, b: Rating) => (isBetter(b, a) ? b : a);

/** Ciqual candidates read to see whether they gave them portions. */
const PROMOTE_READS = 5;

/** Search the service for a query, the synonyms too, scored and deduplicated (lowest tier kept). */
export async function findFood(
	svc: FoodService,
	said: {
		query: string;
		brand?: string | null;
		weighMode: "raw" | "cooked";
		/** a container of canned food was said ("une boîte de thon", "thon en conserve") */
		canned?: boolean;
	},
): Promise<{ decision: Decision; offUnavailable: boolean }> {
	// "thon en boîte", "haricots en conserve": the canned food, the container words left out
	const inQuery = CANNED_SAID.test(said.query);
	const canned = Boolean(said.canned) || inQuery;
	const q = {
		...said,
		query: inQuery
			? said.query.replace(CANNED_SAID_ALL, " ").replace(/\s+/g, " ").trim() ||
				said.query
			: said.query,
		weighMode: (canned ? "canned" : said.weighMode) as WeighMode,
	};
	const full = q.brand ? `${q.query} ${q.brand}` : q.query;
	const alts = queryAlternatives(full);
	// a food of the brand they named is scored on its name alone: the brand is settled
	const nameAlts = queryAlternatives(q.query);
	// a phrase that names one food another way ("lait sans lactose": Ciqual's "à teneur réduite en
	// lactose") rates a name as their words do
	const rewrites = (s: string) => sameFoodRewrites(s).map(queryAlternatives);
	const fullRewrites = rewrites(full);
	const nameRewrites = rewrites(q.query);
	const ofBrand = (h: FoodHit) =>
		Boolean(q.brand) && brandMatches(q.brand ?? "", h.brand);
	let offUnavailable = false;
	const hits = new Map<string, FoodHit>();
	const keep = (found: FoodHit[]) => {
		for (const h of found) {
			const prev = hits.get(h.id);
			if (!prev || TIER[h.origin] < TIER[prev.origin]) hits.set(h.id, h);
		}
	};
	// local first (their foods, recents, Ciqual, the cache), for the query and its synonym rewrites
	for (const query of alternatives(full).slice(0, 4))
		keep(await svc.search({ query, remote: false, limit: 25 }));
	// Open Food Facts once, only for a brand; when it does not answer, the local results stand
	if (q.brand) {
		try {
			keep(await svc.search({ query: full, remote: true, limit: 25 }));
		} catch (err) {
			// rate limited counts as not answering here: the local results stand
			if (
				!isUnavailable(err) &&
				!(isFoodError(err) && err.code === "rate_limited")
			)
				throw err;
			offUnavailable = true;
		}
	}
	// a food in one of their saved meals is one of theirs, wherever it comes from
	const inMeals = new Set(
		(await svc.foods()).savedMeals.flatMap((m) => m.items.map((i) => i.foodId)),
	);
	const score = (): Candidate[] => {
		const rated = [...hits.values()]
			.map((h, pos) => ({
				hit: inMeals.has(h.id) ? { ...h, origin: "mine" as const } : h,
				pos,
			}))
			.filter(({ hit }) => hit.complete)
			.map(({ hit, pos }) => {
				const branded = ofBrand(hit);
				const said = branded ? nameAlts : alts;
				const phrases = [said, ...(branded ? nameRewrites : fullRewrites)];
				const rate = (name: string) =>
					phrases
						.map((w) => rateHit(w, { ...hit, name }, q.weighMode))
						.reduce(better);
				return {
					hit,
					pos,
					branded,
					said,
					shown: rate(hit.name),
					other: hit.otherName ? rate(hit.otherName) : null,
				};
			});
		// Ciqual names a food in two languages: the query is read in the one it matches best, the same
		// for every food, so that the names compared are in one language; a food that has every word only
		// in the other language is read in that one
		const named = rated.flatMap((r) =>
			r.other ? [{ shown: r.shown, other: r.other }] : [],
		);
		const inOther =
			named.length > 0 &&
			isBetter(
				named.map((r) => r.other).reduce(better),
				named.map((r) => r.shown).reduce(better),
			);
		return rated.map(({ hit, pos, branded, said, shown, other }) => {
			const [first, second] =
				other && inOther ? [other, shown] : [shown, other];
			const own = second?.allWords && !first.allWords ? second : first;
			// their short name and their own search words ("chips" for a product with another name) rate as
			// names of their own
			const personal = [hit.aka, hit.ownWords]
				.filter((n): n is string => Boolean(n?.trim()))
				.map((name) =>
					rateHit(said, { ...hit, name, source: "custom" }, q.weighMode),
				);
			const best = personal.reduce((a, b) => (b.score > a.score ? b : a), own);
			// their words lead with the food: a query word matching their lead word covers it, as its name's
			// first word would
			const covers =
				best.covers || personal.some((r) => r.allWords && r.covers);
			return { hit, pos, branded, ...best, covers };
		});
	};
	let scored = score();
	// nothing of theirs or generic has every word they said ("Marmite"): packaged products, the cache then
	// Open Food Facts, offered to choose; one is logged without asking only when its name is exactly
	// what they said and no other product has that name
	if (!q.brand && !scored.some((c) => c.allWords && TIER[c.hit.origin] < 3)) {
		try {
			keep(await svc.search({ query: q.query, remote: true, limit: 25 }));
		} catch (err) {
			if (
				!isUnavailable(err) &&
				!(isFoodError(err) && err.code === "rate_limited")
			)
				throw err;
			offUnavailable = true;
		}
		scored = score();
		const packaged = mergeSame(scored)
			.filter((c) => TIER[c.hit.origin] === 3 && c.allWords)
			.sort((a, b) => rank(b) - rank(a));
		if (packaged.length) {
			const said = normalise(q.query);
			const exact = packaged.filter((c) => normalise(c.hit.name) === said);
			if (exact.length === 1 && exact[0])
				return {
					decision: {
						kind: "found",
						hit: exact[0].hit,
						how: exact[0].hit.origin,
						exact: true,
					},
					offUnavailable,
				};
			return {
				decision: {
					kind: "choose",
					candidates: [...exact, ...packaged.filter((c) => !exact.includes(c))]
						.slice(0, MATCH.choices)
						.map((c) => c.hit),
				},
				offUnavailable,
			};
		}
	}
	// a Ciqual food with portions is one of theirs (see the top of the file): read the best few
	const generic = scored
		.filter((c) => c.hit.origin === "ciqual" && c.allWords)
		.sort((a, b) => b.score - a.score)
		.slice(0, PROMOTE_READS);
	for (const c of generic) {
		const detail = await svc.food(c.hit.id).catch(() => null);
		if (detail?.food.servings.length) c.hit = { ...c.hit, origin: "mine" };
	}
	const namesState = alts.some((a) => a.some((o) => isStateWord(o)));
	// a can said: only the canned foods, when there are some with every word they said
	if (canned && scored.some((c) => c.allWords && isCanned(c.hit)))
		scored = scored.filter((c) => isCanned(c.hit));
	const decision = decide(
		scored,
		Boolean(q.brand),
		namesState ? undefined : (h) => stateRank(h.state, q.weighMode),
		q.weighMode,
	);
	// a word that means one food to everyone ("banana", "egg"), and nothing of theirs has it: that food
	const usual =
		q.brand || canned ? null : everydayFood(q.query, said.weighMode);
	const food = usual ? hits.get(usual) : undefined;
	if (
		food?.complete &&
		!scored.some((c) => c.allWords && TIER[c.hit.origin] < TIER.ciqual) &&
		!(decision.kind === "found" && decision.hit.id === usual)
	)
		return {
			decision: { kind: "found", hit: food, how: food.origin },
			offUnavailable,
		};
	return { decision, offUnavailable };
}

// ---- saved meals ----

const MEAL_WORDS: [string[], Meal][] = [
	[["petit dej", "petit dejeuner", "breakfast", "matin"], "breakfast"],
	[["dejeuner", "dej", "lunch", "midi"], "lunch"],
	[["collation", "gouter", "snack", "encas"], "snack"],
	[["diner", "dinner", "soir"], "dinner"],
];

/** The meal a phrase names ("mon petit déj habituel" → breakfast), if any. */
export function mealOf(phrase: string): Meal | null {
	const n = ` ${normalise(phrase)} `;
	// "petit dej" before "dej": the first list is breakfast
	for (const [say, meal] of MEAL_WORDS)
		if (say.some((s) => n.includes(` ${s} `))) return meal;
	return null;
}

/** Words that say "the one I always have" without naming it ("habituel", "comme d'hab", "usual"). */
const HABIT = ["habituel", "habituelle", "habitude", "hab", "usual", "usually"];

/** Whether a phrase only says "my usual" ("mon petit déj habituel", "comme d'hab"). */
export const saysUsual = (phrase: string) =>
	normalise(phrase)
		.split(" ")
		.some((w) => HABIT.includes(w));

export type MealDecision =
	| { kind: "found"; meal: SavedMealView }
	/** `byMeal`: chosen by the meal the phrase names, so their use of each can settle it */
	| { kind: "choose"; candidates: SavedMealView[]; byMeal?: boolean }
	| { kind: "none" };

/** The saved meal for a meal they name takes their habit when it clearly leads: twice the next one. */
export const HABIT_LEAD = 2;

/** A word that can be a saved meal's code: it has a digit ("A1", "D2") or one or two letters ("G"). */
const isCode = (w: string) => /\d/.test(w) || w.length <= 2;
/** The word after a code that makes a variant of another meal: "A1 sans lait" is an A1. */
const VARIANT_MARK = new Set(
	[
		"sans",
		"avec",
		"without",
		"with",
		"no",
		"extra",
		"double",
		"demi",
		"half",
		"light",
	].map((w) => stem(w)),
);

/**
 * A saved meal by id, by its code ("E1", "G"), by its name, or by the meal it is for ("my usual
 * breakfast": the one they log most at that meal, `usesByMeal`, ties broken by the list's order). `strict` (a food query in grams) only takes a close name: every query word
 * in the name, and the query covering half the name.
 *
 * A code said alone wins at once over every other name: "G" is "G Tartine dinde", "A1" is "A1
 * Faisselle, banane, lait". When several meals start with that code, the plain one beats its
 * variants ("A1 sans lait"), then the shortest name.
 */
export function findSavedMeal(
	meals: SavedMealView[],
	query: string,
	strict = false,
	opts: {
		/** how many times they logged each saved meal at the meal asked (id → count); default usesByMeal */
		uses?: ReadonlyMap<string, number>;
		/** the meal of the hour, for "comme d'hab" that names no meal */
		now?: Meal | null;
	} = {},
): MealDecision {
	const byId = meals.find((m) => m.id === query);
	if (byId) return { kind: "found", meal: byId };
	const q = words(query).filter((w) => !STOP.has(w));
	if (q.length === 0) return { kind: "none" };
	const nameWords = (m: SavedMealView) =>
		words(m.name).filter((w) => !STOP.has(w));
	const code = q[0] as string;
	if (q.length === 1 && isCode(code)) {
		const coded = meals.filter((m) => nameWords(m)[0] === code);
		const plain = coded.filter((m) => !VARIANT_MARK.has(nameWords(m)[1] ?? ""));
		const [pick] = (plain.length ? plain : coded)
			.map((m, i) => ({ m, i }))
			.sort((a, b) => a.m.name.length - b.m.name.length || a.i - b.i);
		if (pick) return { kind: "found", meal: pick.m };
	}
	const scored: { meal: SavedMealView; score: number }[] = [];
	for (const meal of meals) {
		const n = nameWords(meal);
		if (n.join(" ") === q.join(" ")) {
			scored.push({ meal, score: 2 });
			continue;
		}
		const used = new Set<number>();
		let found = 0;
		for (const w of q) {
			const i = n.findIndex((x, j) => !used.has(j) && x.startsWith(w));
			if (i >= 0) {
				used.add(i);
				found++;
			}
		}
		if (found < q.length) continue;
		const cover = used.size / n.length;
		if (strict && cover < 0.5) continue;
		scored.push({ meal, score: 1 + cover });
	}
	scored.sort((a, b) => b.score - a.score);
	const [best, second] = scored;
	if (best && (!second || best.score - second.score >= 0.25))
		return { kind: "found", meal: best.meal };
	if (best)
		return {
			kind: "choose",
			candidates: scored.slice(0, MATCH.choices).map((s) => s.meal),
		};
	if (strict) return { kind: "none" };
	const meal = mealOf(query) ?? (saysUsual(query) ? (opts.now ?? null) : null);
	if (meal) {
		const used = (m: SavedMealView) =>
			opts.uses?.get(m.id) ??
			(m.usesByMeal ? (m.usesByMeal[meal] ?? 0) : (m.uses ?? 0));
		const order = new Map(meals.map((m, i) => [m.id, i]));
		const forMeal = meals
			.filter((m) => m.defaultMeal === meal)
			.sort(
				(a, b) =>
					used(b) - used(a) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
			);
		const [first, next] = forMeal;
		if (first && !next) return { kind: "found", meal: first };
		// "my usual breakfast": the one they log most when it clearly leads; on a tie (none
		// logged yet) the list's order
		if (
			first &&
			next &&
			(used(first) === used(next) || used(first) >= HABIT_LEAD * used(next))
		)
			return { kind: "found", meal: first };
		if (forMeal.length > 1)
			return {
				kind: "choose",
				candidates: forMeal.slice(0, MATCH.choices),
				byMeal: true,
			};
	}
	return { kind: "none" };
}

// ---- units ----

const MASS: Record<string, { unit: "g" | "ml"; factor: number }> = {
	g: { unit: "g", factor: 1 },
	gr: { unit: "g", factor: 1 },
	gramme: { unit: "g", factor: 1 },
	gram: { unit: "g", factor: 1 },
	kg: { unit: "g", factor: 1000 },
	kilo: { unit: "g", factor: 1000 },
	ml: { unit: "ml", factor: 1 },
	millilitre: { unit: "ml", factor: 1 },
	milliliter: { unit: "ml", factor: 1 },
	cl: { unit: "ml", factor: 10 },
	dl: { unit: "ml", factor: 100 },
	l: { unit: "ml", factor: 1000 },
	litre: { unit: "ml", factor: 1000 },
	liter: { unit: "ml", factor: 1000 },
};

/** The stop words of a unit: the food's, but "l" is a litre there, not the article of "l'huile". */
const UNIT_STOP = new Set([...STOP].filter((w) => w !== "l"));

/** Portion words said in French or English → words found in serving ids and labels. */
const PORTION: [string[], string[]][] = [
	[
		[
			"cuillere soupe",
			"cuil soupe",
			"c soupe",
			"cas",
			"c s",
			"cs",
			"tablespoon",
			"tbsp",
			"tbs",
		],
		["tablespoon", "tbsp", "cuillere soupe"],
	],
	[
		[
			"cuillere cafe",
			"cuil cafe",
			"c cafe",
			"cac",
			"c c",
			"cc",
			"teaspoon",
			"tsp",
		],
		["teaspoon", "tsp", "cuillere cafe"],
	],
	[
		["tranche", "slice"],
		["slice", "tranche"],
	],
	[
		["bol", "bowl"],
		["bowl", "bol"],
	],
	[
		["verre", "glass"],
		["glass", "verre"],
	],
	[["pot", "yaourt"], ["pot"]],
	[
		["morceau", "piece", "unite", "each", "medium"],
		["piece", "unit", "medium", "each", "morceau"],
	],
];
const SERVING_WORDS = new Set(["serving", "portion", "part"]);
/** Containers: a portion whose weight changes from one food to the next, so with no portion of that
 * name its weight is asked (with the last weight they logged), never guessed. Said back in English. */
const CONTAINER_WORDS: Record<string, string> = {
	pot: "pot",
	jar: "pot",
	tasse: "cup",
	cup: "cup",
	mug: "cup",
	expresso: "espresso",
	espresso: "espresso",
	verre: "glass",
	glass: "glass",
	canette: "can",
	can: "can",
	bol: "bowl",
	bowl: "bowl",
	part: "portion",
	// a can of food (tuna, beans): its drained weight differs from one can to the next
	boite: "tin",
	conserve: "tin",
	tin: "tin",
};
/** Synonyms that rename the food itself ("steak" of beef, "blanc" of chicken) rather than translate a
 * word: a unit said with them is not the food's piece ("1 steak" of minced beef is not their 200 g
 * portion), so its weight is asked. */
const NOT_A_PIECE_SYNONYM = new Set([
	"steak",
	"blanc",
	"escalope",
	"breast",
	"thigh",
	"baguette",
	"minced",
	"ground",
	"cuit",
	"cuite",
	"raw",
	"cooked",
	"dry",
	"frozen",
]);
/** A spoon said without its size ("cuillère", normalised and singular). */
const SPOON_ALONE = new Set(["cuillere", "spoon", "cuiller"]);
/** Words of a tablespoon portion's id or label. */
const TBSP_WORDS = ["tbsp", "tablespoon", "cuillere soupe", "c soupe", "cas"];
/** A spoon with no portion of that name: the standard measures, in ml (read through the density). */
const SPOON_ML = { tbsp: 15, tsp: 5 } as const;
/** Whether the unit says this word or phrase as whole words ("cas", never inside "casserole"). */
const saysPhrase = (joined: string, w: string) =>
	` ${joined} `.includes(` ${w} `);
const saysSpoon = (joined: string, kind: 0 | 1) =>
	(PORTION[kind] as [string[], string[]])[0].some((w) => saysPhrase(joined, w));
/** Words for one piece of a food, with the word said back when its weight is asked. */
const PIECE_WORDS: Record<string, string> = {
	tranche: "slice",
	slice: "slice",
	pot: "pot",
	part: "portion",
};
/** Words for one piece of the food itself ("une pièce", "1 unité"): PORTION's last row. */
const PIECE_SAID = (PORTION[PORTION.length - 1] as [string[], string[]])[0];
/** A portion under this many grams is a piece (a slice of ham, a pot), not a plate. */
const SMALL_PORTION = 60;

/** Under this many kcal per 100 ml, a 100 ml food is a drink, measured in ml; above, cream and oil,
 * weighed in grams like everything else. */
export const DRINK_KCAL_BELOW = 100;

/** The unit they measure a food in: ml for a drink, g for everything else (cream and oil too). */
export const measuredIn = (food: Pick<Food, "basis" | "per100">): "g" | "ml" =>
	food.basis === "100ml" && food.per100.kcal < DRINK_KCAL_BELOW ? "ml" : "g";

type PortionFood = Pick<
	Food,
	"name" | "basis" | "per100" | "servings" | "source"
> &
	Partial<Pick<Food, "density">>;

/**
 * Each portion with its weight, in the unit they measure the food in, and the id log_food takes:
 * "1 tablespoon (13.5 g) (id tbsp)", "serving (30 g) (id serving)" for a product's own portion
 * (its label is the product's text). Never ml for a food they weigh in grams.
 */
export function portionsText(food: PortionFood): string {
	const unit = measuredIn(food);
	const factor = food.basis === "100ml" && unit === "g" ? foodDensity(food) : 1;
	return food.servings
		.map((sv) => {
			const n = fmt(sv.amount * factor);
			const amount = `${n}\u00a0${unit}`;
			const label = trustedLabel(food.source, sv.id, sv.label);
			// the product's own portion: its id (the unit log_food takes) and its weight
			if (label === null) return `${sv.id} (${amount})`;
			const plain = label.replace(/[\u00a0\u202f]/g, " ");
			// a label that already says its weight in that unit is said as is; one in the other unit
			// ("1 pack (200 ml)" of cream they weigh) has it replaced
			if (plain.includes(`(${n} ${unit})`)) return `${label} (id ${sv.id})`;
			const bare = plain.replace(/\s*\([^)]*\d[^)]*(?:g|ml)\)\s*$/, "");
			return `${bare} (${amount}, id ${sv.id})`;
		})
		.join(", ");
}

export type ResolvedQuantity = {
	quantity: number;
	unit: "g" | "ml" | "serving";
	servingId: string | null;
	/** Said back to them when the unit was converted ("200 g read as 200 ml, 1 g = 1 ml"). */
	note: string | null;
};

function servingText(s: Serving): string {
	return normalise(`${s.id} ${s.label}`).split(" ").map(stem).join(" ");
}

/**
 * A quantity and the unit they said ("g", "ml", "kg", "cl", "tablespoon", "1 banana", "pot",
 * "serving") on this food: its base unit, or one of its portions. g on a 100 ml food stays in g (the
 * engine reads it through the food's density: 1 g = 1 ml, oils 0.92 g per ml) and the conversion is
 * said; ml on a 100 g food counts 1 ml = 1 g, and says so.
 */
export function resolveQuantity(
	food: Pick<
		Food,
		"name" | "basis" | "per100" | "servings" | "defaultServingId" | "source"
	> &
		Partial<Pick<Food, "density" | "aka" | "id" | "otherName">>,
	quantity: number,
	rawUnit: string | null | undefined,
	speak: (f: { name: string; source: FoodSource }) => string,
	/** their last use of the food: its weight is offered when a container's weight is asked */
	lastUse?: LastUse | null,
): ResolvedQuantity {
	const base: "g" | "ml" = food.basis === "100ml" ? "ml" : "g";
	// dots are abbreviations, not word breaks: "c. à s." is "c à s", "c.a.s." is "cas"
	const unitText = normalise((rawUnit ?? "").replace(/\.(?=\S)/g, ""));
	if (unitText === "")
		return { quantity, unit: base, servingId: null, note: null };
	const unitWords = unitText
		.split(" ")
		.filter((w) => w !== "" && !UNIT_STOP.has(w) && !/^\d/.test(w))
		.map(stem);
	// a unit of articles only ("de") names no portion: never the default one
	const servingWord =
		unitWords.length > 0 && unitWords.every((w) => SERVING_WORDS.has(w));
	const joined = unitWords.join(" ");
	const mass = MASS[joined];
	if (mass) {
		const q = quantity * mass.factor;
		if (mass.unit === base)
			return { quantity: q, unit: base, servingId: null, note: null };
		if (base === "ml") {
			const density = foodDensity(food);
			const ml = q / density;
			return {
				quantity: q,
				unit: "g",
				servingId: null,
				note:
					density !== 1
						? `${fmt(q)} g counted as ${fmt(ml)} ml (${format().fmtAmount(density)} g per ml)`
						: `${fmt(q)} g counted as ${fmt(q)} ml (1 g = 1 ml)`,
			};
		}
		// ml on a food weighed in grams: through its density too (15 ml of oil is 13.8 g)
		const density = foodDensity(food);
		const g = Math.round(q * density * 10) / 10;
		return {
			quantity: g,
			unit: "g",
			servingId: null,
			note:
				density !== 1
					? `${fmt(q)} ml counted as ${fmt(g)} g (${format().fmtAmount(density)} g per ml)`
					: `${fmt(q)} ml counted as ${fmt(q)} g (1 ml = 1 g)`,
		};
	}
	const servings = food.servings;
	const pick = (s: Serving | undefined): ResolvedQuantity | null =>
		s ? { quantity, unit: "serving", servingId: s.id, note: null } : null;
	// "serving", "portion": the default portion, or the only one
	if (servingWord) {
		const s =
			servings.find((x) => x.id === food.defaultServingId) ??
			(servings.length === 1 ? servings[0] : undefined);
		const r = pick(s);
		if (r) return r;
	}
	// "cuillère" alone is a tablespoon when the food has one ("1.5 cuillère d'huile"), said back
	if (SPOON_ALONE.has(joined)) {
		const tbsp = servings.find((x) => {
			const t = ` ${servingText(x)} `;
			return TBSP_WORDS.some((w) => t.includes(` ${w}`));
		});
		if (tbsp)
			return {
				quantity,
				unit: "serving",
				servingId: tbsp.id,
				note: `"${joined}" read as a tablespoon: ${trustedLabel(food.source, tbsp.id, tbsp.label) ?? tbsp.id}`,
			};
	}
	// a portion named in its id or label ("tablespoon", "pot")
	const looked = new Set(unitWords);
	for (const [say, find] of PORTION)
		if (say.some((w) => saysPhrase(joined, w)))
			for (const f of find) looked.add(f);
	const byLabel = servings.find((s) => {
		const t = servingText(s);
		return [...looked].some((w) => w.length > 1 && ` ${t} `.includes(` ${w}`));
	});
	const labelled = pick(byLabel);
	if (labelled) return labelled;
	// a spoon the food has no portion for ("3 c. à café de miel"): the standard spoon, 15 ml or 5 ml,
	// through the food's density, said as an estimate
	const spoon =
		SPOON_ALONE.has(joined) || saysSpoon(joined, 0)
			? "tbsp"
			: saysSpoon(joined, 1)
				? "tsp"
				: null;
	if (spoon) {
		const ml = quantity * SPOON_ML[spoon];
		const read = SPOON_ALONE.has(joined)
			? `"${joined}" read as a tablespoon, `
			: "";
		const said = `${read}estimate (1 ${spoon} counted as ${SPOON_ML[spoon]} ml)`;
		if (measuredIn(food) === "ml")
			return { quantity: ml, unit: "ml", servingId: null, note: said };
		const density = foodDensity(food);
		const g = Math.round(ml * density * 10) / 10;
		const per =
			density !== 1 ? ` (${format().fmtAmount(density)} g per ml)` : "";
		return {
			quantity: g,
			unit: "g",
			servingId: null,
			note: `${said}: ${fmt(quantity)} ${spoon} = ${fmt(g)} g${per}`,
		};
	}
	// a piece word with no portion of that name ("2 tranches de dinde"): its one small portion; with
	// none, the refusal below asks the weight of one, never a guess
	const piece = unitWords.map((w) => PIECE_WORDS[w]).find(Boolean);
	if (piece) {
		const small = servings.filter((s) => s.amount < SMALL_PORTION);
		if (small.length === 1) return pick(small[0]) as ResolvedQuantity;
		// none of theirs: the usual slice or pot of a common food ("un pot de yaourt nature": 125 g)
		const kind: PortionKind | null =
			piece === "slice" ? "slice" : piece === "pot" ? "pot" : null;
		const usual = kind ? usualQuantity(food, quantity, kind) : null;
		if (usual) return usual;
	}
	// the food itself as a unit ("1 banana", "2 oeufs"): its piece, or its only portion. The word
	// must be in its name or their name for it (aka), as said or translated ("banana"); a synonym that
	// renames the food ("steak" for beef) does not count
	const nameWords = [food.name, food.otherName, food.aka].flatMap((n) =>
		words(n ?? ""),
	);
	// (a word of 3 letters or more: the "c" of "c. à s." is not the "c" of "Casino")
	const namesFood = unitWords.some(
		(w) =>
			w.length >= 3 &&
			[w, ...(NOT_A_PIECE_SYNONYM.has(w) ? [] : (SYNONYMS[w] ?? []))].some(
				(o) => nameWords.some((n) => n.startsWith(o)),
			),
	);
	// "une pièce", "1 unité": a piece, as the food's name is
	const saysPiece = PIECE_SAID.some((w) => saysPhrase(joined, w));
	if (namesFood || saysPiece) {
		const s =
			servings.find((x) =>
				["piece", "unit", "medium", "each"].includes(x.id),
			) ?? (namesFood && servings.length === 1 ? servings[0] : undefined);
		const r = pick(s);
		if (r) return r;
		// no unit of theirs: the usual piece of a common food ("une pomme": 150 g, said as an estimate)
		const usual = usualQuantity(food, quantity, "piece");
		if (usual) return usual;
	}
	// in the unit they measure it in: grams for cream or oil, though their basis is 100 ml
	const unit = measuredIn(food);
	const per = unit === "g" ? "grams" : "ml";
	const container = unitWords.map((w) => CONTAINER_WORDS[w]).find(Boolean);
	const known = servings.length ? ` Its portions: ${portionsText(food)}.` : "";
	const last = lastWeight(lastUse, unit);
	const lastText = last ? ` Last time ${last}.` : "";
	// a drink container ("une canette", "un verre de coca zéro", "une tasse de café"): a can (330 ml)
	// and an espresso (40 ml) at once; a cup, a glass or a bowl at once for a drink near zero kcal,
	// else its volume is asked with the usual one offered. Always said as an estimate.
	const drink = unitWords
		.map((w) => CONTAINER_SAID[w])
		.find((k): k is ContainerKind => Boolean(k));
	if (
		drink &&
		(CONTAINERS[drink].fixed || food.per100.kcal < CONTAINER_AT_ONCE_KCAL)
	)
		return containerQuantity(food, quantity, drink);
	// a container ("pot", "verre", "bol"): its weight, the last one they logged offered, and how to stop
	// being asked (only the app saves a house unit)
	if (container) {
		const times =
			quantity === 1 ? "" : ` (${fmt(quantity)} × the weight of one)`;
		const save = last
			? `"You can save 1 ${container} = ${last} in the app (food sheet, Save as a unit)."`
			: `"You can save 1 ${container} = N ${unit} in the app (food sheet, Save as a unit).", N being their answer`;
		// a drink's container: its usual volume offered ("A glass is usually 200 ml"), never logged
		// without them (a glass of juice is 90 kcal, give or take a third)
		const c = drink ? CONTAINERS[drink] : null;
		const usual =
			c && food.per100.kcal < DRINK_KCAL_BELOW
				? ` A ${c.word} is usually ${fmt(c.ml)}\u00a0ml (${unit === "g" ? `about ${fmt(Math.round(c.ml * foodDensity(food)))}\u00a0g, ` : ""}${format().fmtNumber(Math.round((c.ml * food.per100.kcal) / 100), 0, true)}\u00a0kcal).`
				: "";
		throw new FoodError(
			"invalid",
			`How many ${per} per ${container} of ${speak(food)}?${usual}${lastText} Ask them, then call again in ${unit}${times}.${known} Once logged, tell them once: ${save}`,
		);
	}
	// a word that is no unit nor portion word, and not the food's name ("1 steak" of minced beef):
	// its weight is asked, never their default portion
	const portionWord =
		Boolean(piece) ||
		SPOON_ALONE.has(joined) ||
		servingWord ||
		PORTION.some(([say]) => say.some((w) => saysPhrase(joined, w)));
	if (!portionWord && !namesFood)
		throw new FoodError(
			"invalid",
			`How many ${per} per ${(rawUnit ?? "").replace(/\s+/g, " ").trim().slice(0, 40)} of ${speak(food)}?${lastText} Ask them, then call again in ${unit}.${known}`,
		);
	if (piece && servings.length === 0)
		throw new FoodError(
			"invalid",
			`How many ${per} per ${piece} of ${speak(food)}?${lastText} Ask them, then call again in ${unit}.`,
		);
	const listed = servings.length
		? `, or one of its portions: ${portionsText(food)}`
		: ` (it has no portion: ask them for the ${per})`;
	throw new FoodError(
		"invalid",
		`"${(rawUnit ?? "").slice(0, 40)}" is not a unit of ${speak(food)}. Use ${unit}${listed}.${lastText}`,
	);
}

/**
 * `quantity` of a drink container (portions.ts CONTAINERS: 1 can is 330 ml), said as an estimate:
 * "estimate (1 can counted as 330 ml)". In ml on a 100 ml food, else in grams through the density.
 */
export function containerQuantity(
	food: Pick<Food, "basis" | "per100"> & Partial<Pick<Food, "density">>,
	quantity: number,
	kind: ContainerKind,
): ResolvedQuantity {
	const c = CONTAINERS[kind];
	return volumeQuantity(food, quantity, c.ml, c.word);
}

/** `quantity` × a volume of `ml` (one cup, one glass), in the food's unit, said as an estimate. */
function volumeQuantity(
	food: Pick<Food, "basis" | "per100"> & Partial<Pick<Food, "density">>,
	quantity: number,
	ml: number,
	word: string,
): ResolvedQuantity {
	const total = Math.round(quantity * ml * 10) / 10;
	const said = `estimate (1 ${word} counted as ${fmt(ml)}\u00a0ml)`;
	const note =
		quantity === 1
			? said
			: `${said}: ${format().fmtNumber(quantity, 2, true)} × ${fmt(ml)}\u00a0ml = ${fmt(total)}\u00a0ml`;
	if (food.basis === "100ml")
		return { quantity: total, unit: "ml", servingId: null, note };
	const density = foodDensity(food);
	const g = Math.round(total * density * 10) / 10;
	return {
		quantity: g,
		unit: "g",
		servingId: null,
		note: density !== 1 ? `${note} (${fmt(g)}\u00a0g)` : note,
	};
}

/** "125 g", the weight of their last use in the unit they measure the food in, or null (none, or by a
 * portion: its label carries its own weight). */
function lastWeight(
	last: LastUse | null | undefined,
	unit: "g" | "ml",
): string | null {
	if (!last || last.unit !== unit) return null;
	return `${fmt(last.quantity)}\u00a0${unit}`;
}

/** "13.5", "1,000": one decimal at most, thousands grouped, in their language (format.ts). */
const fmt = (n: number) => dec1Trim(n);

/**
 * `quantity` of a food's usual portion (portions.ts: 1 apple is 150 g, 1 pot of plain yoghurt 125 g,
 * 1 baguette 250 g) in grams, said as an estimate: "estimate (1 apple counted as 150 g)", "estimate
 * (1 baguette counted as 250 g): 0.25 × 250 g = 62.5 g". Only for a food they have no unit of that
 * kind for (the callers try their first); null when the table has none.
 */
export function usualQuantity(
	food: Partial<Pick<Food, "id" | "basis" | "per100" | "density">>,
	quantity: number,
	kind: PortionKind,
): ResolvedQuantity | null {
	const u = usualPortion(food.id, kind);
	if (!u) return null;
	// a drink's usual container ("un café": 1 cup, 150 ml)
	if (u.unit === "ml")
		return volumeQuantity(
			{
				basis: food.basis ?? "100g",
				per100: food.per100 ?? ({ kcal: 0 } as Food["per100"]),
				density: food.density,
			},
			quantity,
			u.grams,
			u.word,
		);
	const total = Math.round(quantity * u.grams * 10) / 10;
	const said = `estimate (1 ${u.word} counted as ${fmt(u.grams)}\u00a0g)`;
	return {
		quantity: total,
		unit: "g",
		servingId: null,
		note:
			quantity === 1
				? said
				: `${said}: ${format().fmtNumber(quantity, 2, true)} × ${fmt(u.grams)}\u00a0g = ${fmt(total)}\u00a0g`,
	};
}

/** A number said without a unit under this is a count of pieces or portions, never grams. */
export const BARE_COUNT_BELOW = 10;

/** The food's piece ("1 banana (90 g)"), else its default portion, else null. */
export function pieceOf(
	food: Pick<Food, "servings" | "defaultServingId">,
): Serving | null {
	return (
		food.servings.find((s) =>
			["piece", "unit", "medium", "each"].includes(s.id),
		) ??
		food.servings.find((s) => s.id === food.defaultServingId) ??
		null
	);
}

/**
 * A quantity said without a unit: a small number (under 10) is a count of the food's piece or
 * default portion ("1 banane" is one banana, never 1 g), else of its usual piece (usualQuantity:
 * "1 pomme" is 150 g, an estimate); null when it has none of these, so the caller asks for the unit. A larger number is in the food's base unit (g, or ml for drinks).
 */
export function bareQuantity(
	food: Pick<Food, "basis" | "servings" | "defaultServingId"> &
		Partial<Pick<Food, "id">>,
	quantity: number,
): ResolvedQuantity | null {
	if (quantity >= BARE_COUNT_BELOW)
		return {
			quantity,
			unit: food.basis === "100ml" ? "ml" : "g",
			servingId: null,
			note: null,
		};
	const s = pieceOf(food);
	// no piece of theirs: the usual one of a common food ("une pomme", "un quart de baguette")
	if (!s) return usualQuantity(food, quantity, "piece");
	return {
		quantity,
		unit: "serving",
		servingId: s.id,
		note: `${fmt(quantity)} with no unit counted as ${fmt(quantity)} × ${s.label}`,
	};
}
