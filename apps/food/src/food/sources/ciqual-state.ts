// Preparation state of a Ciqual food, read from its French name.
// Ciqual names read "<food>, <cut or variety>, <state or cooking>": "Poulet, filet sans peau cru",
// "Pâtes sèches, standard, crues", "Frites de pommes de terre, surgelées, préfrites, pour cuisson au four".
// They weigh raw, dry, frozen or drained, so a wrong chip is the costliest error: when unsure, no state.
//
// Order of the rules:
//   1. drained: "égoutté" (not "non égoutté")                      Haricot rouge, appertisé, égoutté
//   2. cooked:  cuit, bouilli, rôti, grillé, poêlé, sauté, frit, braisé, vapeur, au four, réchauffé...
//   3. frozen:  "surgelé" with no cooking word ("à cuire", "pour cuisson au four" and "préfrit" are not cooking)
//   4. dry:     pasta, rice, cereals and pulses that are raw or "sec/sèche", unless "frais/fraîche"
//               Pâtes sèches, standard, crues; Riz blanc, cru; Lentille verte, sèche
//   5. raw:     cru, crue, crus, crues
// Phrases that look like a state but are not one are removed first: "au lait cru" (cheese), "jambon cru" (cured
// ham), "pâte pressée cuite" (cheese making), "pain grillé" (toast is bread), "frites" as the food itself.
// Plain TypeScript with erasable syntax only: scripts/ciqual-import.mjs imports it with Node's type stripping.

import type { FoodState } from "../contract";

/** Ciqual sub groups where a raw or "sec" food is weighed dry. */
const DRY_GROUPS = new Set(["pâtes, riz et céréales", "légumineuses"]);

// a word: not preceded or followed by a letter (\b does not know accented letters)
const word = (alternatives: string) =>
	new RegExp(`(?<!\\p{L})(?:${alternatives})(?!\\p{L})`, "u");

const NOT_A_STATE = [
	/(?:au\s+)?lait\s+cru/gu,
	/jambon\s+cru(?:e|s|es)?/gu,
	/pâte\s+(?:pressée\s+)?(?:non\s+|demi-)?cuite/gu,
	/pain\s+grillé/gu,
	/^frites(?!\p{L})/gu,
];
const TO_BE_COOKED = [
	/à\s+cuire/gu,
	/pour\s+cuisson(?:\s+(?:au\s+four|micro-onde|en\s+friteuse|à\s+la\s+poêle))?/gu,
	/(?<!\p{L})pré(?:frit|cuit)(?:e|s|es)?(?!\p{L})/gu,
];

const DRAINED = /(?<!non\s)(?<!\p{L})égoutté(?:e|s|es)?(?!\p{L})/u;
const COOKED = word(
	[
		"cuit(?:e|s|es)?",
		"bouilli(?:e|s|es)?",
		"rôti(?:e|s|es)?",
		"grillé(?:e|s|es)?",
		"poêlé(?:e|s|es)?",
		"sauté(?:e|s|es)?",
		"frit(?:e|s|es)?",
		"braisé(?:e|s|es)?",
		"mijoté(?:e|s|es)?",
		"rissolé(?:e|s|es)?",
		"réchauffé(?:e|s|es)?",
		"à\\s+la\\s+vapeur",
		"au\\s+four",
		"en\\s+friteuse",
		"à\\s+l'étouffée",
	].join("|"),
);
const FROZEN = word("surgelé(?:e|s|es)?");
const RAW = word("cru(?:e|s|es)?");
const DRY = word("sec|secs|sèche|sèches");
const FRESH = word("frais|fraîche|fraîches");

export function ciqualState(
	name: string,
	group: string | null = null,
): FoodState {
	let s = name
		.normalize("NFC")
		.toLowerCase()
		.replace(/[’`]/g, "'")
		.replace(/\s+/g, " ")
		.trim();
	for (const re of NOT_A_STATE) s = s.replace(re, " ");
	for (const re of TO_BE_COOKED) s = s.replace(re, " ");
	if (DRAINED.test(s)) return "drained";
	if (COOKED.test(s)) return "cooked";
	if (FROZEN.test(s)) return "frozen";
	const raw = RAW.test(s);
	const dryGroup =
		group !== null && DRY_GROUPS.has(group.toLowerCase()) && !FRESH.test(s);
	if (dryGroup && (raw || DRY.test(s))) return "dry"; // not "Pâtes fraîches, aux oeufs, crues"
	if (raw && DRY.test(s)) return "dry"; // "Vermicelles de riz sèches, crues" when the group is unknown
	if (raw) return "raw";
	return null; // "à cuire" alone (a ready to cook dish, not frozen) has no reliable state
}
