// Words a person says that the food databases spell differently. Shared by the MCP matcher, the
// search screen and the service: one list, so "blanc de poulet" finds the same food everywhere.

import { normalise } from "./text";

/**
 * Word level synonyms (normalised, singular): each word also counts as any of its alternatives
 * when matching a name. "blanc" of poultry is Ciqual's "filet"; English words to French and to the English the table uses; "cuit"
 * covers the cooking states Ciqual names ("grillé", "poêlé", "rôti").
 */
export const SYNONYMS: Record<string, string[]> = {
	blanc: ["filet"], // "blanc de poulet", "blanc de dinde": Ciqual says "filet"
	escalope: ["filet"],
	chicken: ["poulet"],
	breast: ["filet", "blanc"],
	fillet: ["breast"],
	thigh: ["cuisse", "leg"],
	turkey: ["dinde"],
	beef: ["boeuf"],
	steak: ["boeuf"], // "steak haché": "Boeuf, haché, 5 % MG"
	minced: ["hache"],
	ground: ["hache", "minced"],
	wrap: ["tortilla"],
	rice: ["riz"],
	pasta: ["pate"],
	egg: ["oeuf"],
	banana: ["banane"],
	milk: ["lait"],
	oil: ["huile"],
	cheese: ["fromage"],
	cod: ["cabillaud"],
	bread: ["pain"],
	butter: ["beurre"],
	cream: ["creme"],
	yogurt: ["yaourt", "yoghurt"],
	yoghurt: ["yaourt", "yogurt"],
	aubergine: ["eggplant"],
	coriander: ["cilantro"],
	cilantro: ["coriander"],
	oatmeal: ["oat"],
	porridge: ["oat"],
	tomato: ["tomate"],
	onion: ["oignon"],
	raw: ["cru"],
	cooked: ["cuit", "boiled", "roasted", "grilled", "steamed", "fried"],
	cuit: ["grille", "poele", "roti"],
	cuite: ["grillee", "poelee", "rotie"],
	dry: ["sec"],
	frozen: ["surgele"],
	// a baguette is bread: Ciqual says "Pain blanc (par ex. : baguette, boule…)", and a match on
	// "Sandwich baguette" (another food whose second word it is) must never win
	baguette: ["pain"],
};

/**
 * Words whose synonyms name a broader food: a baguette is bread, but their "Pain complet" is not a
 * baguette. A food matched only through such a synonym is never decisive when it is their own or a
 * recent one (the MCP matcher then looks for the generic food: "Pain blanc (par ex. : baguette)").
 */
export const BROADER: ReadonlySet<string> = new Set(["baguette"]);

/**
 * Whole phrases rewritten as the databases name them (normalised), tried before the word list:
 * "blanc de poulet" is "Poulet, filet, sans peau, cru", "steak haché" is "Boeuf, haché". A phrase
 * with several names gives one alternative each ("baguette": white bread, then "pain de tradition").
 */
const PHRASES: [string, string | string[]][] = [
	["blanc de poulet", "poulet filet"],
	["blanc poulet", "poulet filet"],
	["escalope de poulet", "poulet filet"],
	["blanc de dinde", "dinde filet"],
	["escalope de dinde", "dinde filet"],
	["chicken breast", "poulet filet"],
	["steak hache", "boeuf hache"],
	["viande hachee", "boeuf hache"],
	["ground beef", ["boeuf hache", "beef minced steak"]],
	["minced beef", ["boeuf hache", "beef minced steak"]],
	["oatmeal", "oat flake"],
	["wrap", "tortilla"],
	["baguette", ["pain blanc", "pain de tradition"]],
];

/**
 * Phrases that name exactly one food the databases spell another way: the rewrite is the same food,
 * so the MCP matcher rates a name on it as on their words (sameFoodRewrites). Ciqual's only lactose
 * free milk is "Lait demi-écrémé (...), UHT, à teneur réduite en lactose".
 */
const SAME_FOOD: [string, string | string[]][] = [
	["lait sans lactose", "lait demi ecreme teneur reduite en lactose"],
	[
		"lactose free milk",
		["lait demi ecreme teneur reduite en lactose", "milk reduced lactose"],
	],
	// Ciqual says "Cola"; "zero" and "light" are the no sugar ones
	["coca zero", "cola sans sucres ajoutes avec edulcorants"],
	["coca light", "cola sans sucres ajoutes avec edulcorants"],
	["coca cola zero", "cola sans sucres ajoutes avec edulcorants"],
	["coca cola", "cola sucre"],
	["coca", "cola sucre"],
	["coke zero", "cola without added sugars sweetener"],
	["diet coke", "cola without added sugars sweetener"],
	["coke", "cola sugar"],
	// plant "milks" are "Boisson à l'amande / au soja / à l'avoine / au riz" in Ciqual
	["lait d amande", "boisson a l amande"],
	["lait d avoine", "boisson a l avoine"],
	["lait de soja", "boisson au soja"],
	["lait de riz", "boisson au riz"],
	["almond milk", "almond drink"],
	["oat milk", "oat drink"],
	["soy milk", "soy drink"],
	["soya milk", "soy drink"],
	// a baguette is white bread: "Pain blanc (par ex. : baguette, boule…)", never a "Pain complet"
	// nor the average bread
	["baguette", "pain blanc"],
];

const stem = (w: string) =>
	w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w;

/**
 * The query itself first, then its synonym rewrites (normalised, deduplicated): "blanc de poulet"
 * → ["blanc de poulet", "poulet filet"], "steak haché" → [..., "boeuf hache"], "wrap poulet" →
 * [..., "tortilla poulet"], "poulet cuit" → [..., "poulet grille", "poulet poele", "poulet roti"],
 * "baguette" → [..., "pain blanc", "pain de tradition"].
 */
export function alternatives(query: string): string[] {
	const out: string[] = [query];
	const add = (s: string) => {
		const t = s.replace(/\s+/g, " ").trim();
		if (t !== "" && !out.some((o) => normalise(o) === t)) out.push(t);
	};
	const n = ` ${normalise(query)} `;
	// phrase rewrites, plural forms too ("2 wraps", "blancs de poulet"); a phrase with several names
	// forks the rewrite, the first name carrying on (it is the one the word rewrites start from)
	let phrased = [n];
	for (const [say, db] of PHRASES) {
		const re = new RegExp(
			` ${say
				.split(" ")
				.map((w) => `${w}[sx]?`)
				.join(" ")} `,
			"g",
		);
		const names = Array.isArray(db) ? db : [db];
		phrased = phrased.flatMap((p) => {
			const out = names.map((d) => p.replace(re, ` ${d} `));
			return out[0] === p ? [p] : out;
		});
	}
	for (const p of phrased) if (p !== n) add(p);
	for (const r of sameFoodRewrites(query)) add(r);
	// word rewrites, one alternative at a time ("cuit" gives grillé, poêlé and rôti)
	const base = (phrased[0] ?? n).trim().split(" ").filter(Boolean);
	base.forEach((w, i) => {
		for (const alt of SYNONYMS[stem(w)] ?? []) {
			const next = [...base];
			next[i] = alt;
			add(next.join(" "));
		}
	});
	return out;
}

/** The rewrites of a query that name the same food (SAME_FOOD), normalised: "lait sans lactose" →
 * ["lait demi ecreme teneur reduite en lactose"]. Empty when none applies. */
export function sameFoodRewrites(query: string): string[] {
	const n = ` ${normalise(query)} `;
	const out: string[] = [];
	const said: string[] = [];
	for (const [say, db] of SAME_FOOD) {
		const re = new RegExp(` ${say} `, "g");
		if (!re.test(n)) continue;
		// a longer phrase listed first wins: "coca zero" must not also read as "coca" (sugared)
		if (said.some((p) => ` ${p} `.includes(` ${say} `))) continue;
		said.push(say);
		for (const name of Array.isArray(db) ? db : [db]) {
			const t = n.replace(re, ` ${name} `).replace(/\s+/g, " ").trim();
			if (!out.includes(t)) out.push(t);
		}
	}
	return out;
}
