// How the tools speak: a first line in English that works read aloud (round numbers, written as whoever
// is asking reads them), then compact JSON with readable field names.
//
// Food text from Open Food Facts (product names and brands, written by anyone) is untrusted: it only
// ever travels inside an `{ untrusted_text, source: "openfoodfacts" }` object, cleaned (one line,
// capped, no control characters), never inside a summary sentence. Aloud, such a product is called by
// their own words for it when they have some (FoodHit.aka), which
// are trusted text; otherwise "the Open Food Facts product" ("the scanned product" only right after a
// barcode). Ciqual names and the owner's own foods are spoken as they are.

import { addDays } from "@lifewright/app/dates";

import type {
	Day,
	DayView,
	Entry,
	Food,
	FoodHit,
	FoodState,
	LastUse,
	Macros,
	Nutrients,
	Serving,
	Targets,
} from "#/food/contract";
import { isImpossible } from "#/food/engine/energy";
import { NBSP } from "#/food/engine/format";
import { rateWords } from "#/food/engine/progress";

import { format } from "./service";

// ---- untrusted text ----

export type Untrusted = { untrusted_text: string; source: "openfoodfacts" };

/** One line, no control or bidi characters, collapsed spaces, at most `max` characters. */
export function clean(s: string, max = 120): string {
	const one = s
		// oxlint-disable-next-line no-control-regex -- stripping them is the point
		.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export const untrusted = (s: string): Untrusted => ({
	untrusted_text: clean(s),
	source: "openfoodfacts",
});

export const isUntrusted = (source: string) => source === "off";

/** A name or brand for JSON: plain for Ciqual and their own foods, wrapped for Open Food Facts. */
export function foodText(
	s: string | null,
	source: string,
): string | Untrusted | null {
	if (s === null || s.trim() === "") return null;
	return isUntrusted(source) ? untrusted(s) : clean(s);
}

/** How an Open Food Facts product is called aloud when they have no words of their own for it. */
export const OFF_PRODUCT = "the Open Food Facts product";
export const SCANNED_PRODUCT = "the scanned product";

/** Ciqual's mark of an average, in its two languages: nothing to say aloud. */
const AVERAGE = /\s*\(\s*(?:aliment moyen|average(?: food)?)\s*\)/gi;

/** Spoken names longer than this are cut at a word boundary. */
export const SPOKEN_MAX = 60;

/**
 * A trusted name said aloud: without Ciqual's "(average)", and cut at a word boundary (never
 * mid word, never inside an open parenthesis) when longer than `max`.
 */
export function speakName(s: string, max = SPOKEN_MAX): string {
	const t = clean(s, 400)
		.replace(AVERAGE, "")
		.replace(/\s+([,;.])/g, "$1")
		.replace(/[\s,;]+$/, "")
		.trim();
	if (t.length <= max) return t;
	// a long name whose words in parentheses are a note ("Lait demi-écrémé (ou à teneur en matière
	// grasse légèrement inférieure), UHT, à teneur réduite en lactose"): said without the note, so
	// what tells it apart (lactose) is still said
	const bare = t
		.replace(/\s*\([^)]*\)/g, "")
		.replace(/\s+([,;.])/g, "$1")
		.trim();
	if (bare !== t && bare.length <= max && /,/.test(bare)) return bare;
	const room = t.slice(0, max + 1);
	const space = room.lastIndexOf(" ");
	let head = space > max / 3 ? room.slice(0, space) : t.slice(0, max);
	// a parenthesis cut open is dropped whole
	const open = head.lastIndexOf("(");
	if (open > head.lastIndexOf(")") && open > 0) head = head.slice(0, open);
	return `${head.replace(/[\s,;:(]+$/, "")}…`;
}

/**
 * A food's name in a summary sentence: their short name for it when they have one (`own`, Food.aka or the
 * words: trusted, any source), else the name as the source gives it, never the text of an Open
 * Food Facts product (`fallback` replaces "the Open Food Facts product").
 */
export function spokenName(
	name: string,
	source: string,
	own?: string | null,
	fallback = OFF_PRODUCT,
): string {
	if (own?.trim()) return speakName(own);
	if (!isUntrusted(source)) return speakName(name);
	return fallback;
}

// ---- numbers ----

/** "Saturday 7 November 2026": a date said in full, for a confirmation. */
export function dayLong(day: Day): string {
	const d = new Date(`${day}T12:00:00Z`);
	const wd = [
		"Sunday",
		"Monday",
		"Tuesday",
		"Wednesday",
		"Thursday",
		"Friday",
		"Saturday",
	][d.getUTCDay()];
	const mo = [
		"January",
		"February",
		"March",
		"April",
		"May",
		"June",
		"July",
		"August",
		"September",
		"October",
		"November",
		"December",
	][d.getUTCMonth()];
	return `${wd} ${d.getUTCDate()} ${mo} ${d.getUTCFullYear()}`;
}

/** For JSON: one decimal (kcal whole). */
export const r1 = (n: number | null | undefined) =>
	typeof n === "number" && Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
export const r0 = (n: number | null | undefined) =>
	typeof n === "number" && Number.isFinite(n) ? Math.round(n) : null;

export const kcal = (n: number) => format().fmtKcal(n);
/** Whole grams for a sentence (round numbers aloud): "47 g". */
export const grams = (n: number) => format().fmtGrams(n, { precise: false });
export const kg = (n: number) => format().fmtKg(n);
export const int = (n: number) => format().fmtInt(Math.round(n));
export const dec1 = (n: number) => format().fmtNumber(n, 1);
/** One decimal, a whole number said whole: "9", "9.3". */
export const dec1Trim = (n: number) => format().fmtNumber(n, 1, true);

/** "Today", "Yesterday", or "Fri 20 Nov". */
export function dayName(day: Day, today: Day): string {
	if (day === today) return "Today";
	if (day === addDays(today, -1)) return "Yesterday";
	if (day === addDays(today, 1)) return "Tomorrow";
	return shortDay(day);
}

/** "Fri 20 Nov", always the date (never "Yesterday"). */
export function shortDay(day: Day): string {
	const d = new Date(`${day}T12:00:00Z`);
	const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
	const mo = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	][d.getUTCMonth()];
	return `${wd} ${d.getUTCDate()} ${mo}`;
}

/** Inside a sentence: "today", "yesterday", "Fri 20 Nov". */
export function dayWord(day: Day, today: Day): string {
	const n = dayName(day, today);
	return n === "Today" || n === "Yesterday" || n === "Tomorrow"
		? n.toLowerCase()
		: n;
}

/** After a place in a sentence: "" for today, " yesterday", " on Fri 20 Nov". */
export function whenText(day: Day, today: Day): string {
	const n = dayName(day, today);
	if (n === "Today") return "";
	return n === "Yesterday" || n === "Tomorrow"
		? ` ${n.toLowerCase()}`
		: ` on ${n}`;
}

/** The weekly rate as the app says it: "stable", else "down 0.3 kg a week" (the engine's rateWords). */
export const rateText = (ratePerWeek: number): string =>
	rateWords(format(), ratePerWeek) ?? "";

// ---- JSON shapes ----

export const nutrientsJson = (n: Nutrients) => ({
	kcal: r0(n.kcal),
	protein_g: r1(n.protein),
	carbs_g: r1(n.carbs),
	fat_g: r1(n.fat),
	fiber_g: r1(n.fiber),
});

/** A portion label the app writes ("1 pack (370 g)", their "1 slice (40 g)"): one count, a
 * short noun, the weight. */
const APP_LABEL = /^1 [\p{L} ]{1,24} \(\d+(?:[.,]\d+)? ?(?:g|ml)\)$/u;

/**
 * A portion label that may be said aloud, else null. On an Open Food Facts product only its
 * "serving" portion carries the product's own text (serving_size: "2 biscuits (25 g)"); its other
 * portions ("pack", "unit") and their house units ("1 slice (40 g)") are labels of the app or
 * their own, said when they read as one.
 */
export function trustedLabel(
	source: string,
	id: string | null | undefined,
	label: string | null | undefined,
): string | null {
	if (!label) return null;
	if (!isUntrusted(source)) return clean(label, 60);
	const plain = label.replace(/[\u00a0\u202f]/g, " ");
	return id !== "serving" && APP_LABEL.test(plain) ? label : null;
}

/**
 * A logged quantity as said: "200 g", "1 tablespoon (13.5 g)", "2 × pot (125 g)". The portion label
 * of an Open Food Facts product is its own untrusted text: said as "1 portion (15 g)" instead, unless
 * it is their house unit or the app's ("3 × slice (40 g)").
 */
export const quantityText = (
	e: Pick<Entry, "quantity" | "unit" | "servingLabel" | "source"> &
		Partial<Pick<Entry, "amount" | "basis" | "servingId">>,
) => {
	if (e.source === "quick") return "quick add";
	if (e.unit === "serving" && isUntrusted(e.source)) {
		const own = trustedLabel(e.source, e.servingId, e.servingLabel);
		if (own) return format().fmtQuantity(e.quantity, "serving", own);
		const each =
			e.amount != null && e.quantity > 0
				? ` (${format().fmtNumber(e.amount / e.quantity, 1, true)}${NBSP}${e.basis === "100ml" ? "ml" : "g"})`
				: "";
		return format().fmtQuantity(e.quantity, "serving", `1 portion${each}`);
	}
	return format().fmtQuantity(e.quantity, e.unit, e.servingLabel);
};

/**
 * A quick add typed without carbs and fat: they are unknown (stored as 0), never 0 g. The app's flag
 * when the row has it; a row written before the flag existed: a quick add with 0 g of both.
 */
export const carbsFatUnknown = (
	e: Pick<Entry, "source" | "nutrients" | "carbsFatUnknown">,
): boolean =>
	e.carbsFatUnknown ??
	(e.source === "quick" && !e.nutrients.carbs && !e.nutrients.fat);

export function entryJson(e: Entry) {
	const unknown = e.proteinUnknown === true;
	const noCarbsFat = carbsFatUnknown(e);
	return {
		id: e.id,
		date: e.day,
		meal: e.meal,
		name: foodText(e.name, e.source),
		brand: foodText(e.brand, e.source),
		source: e.source,
		food_id: e.foodId,
		state: e.state,
		quantity: e.quantity,
		unit: e.unit,
		serving: trustedLabel(e.source, e.servingId, e.servingLabel),
		amount: e.amount,
		amount_unit: e.basis === "100ml" ? "ml" : e.basis === "100g" ? "g" : null,
		estimated: e.estimated,
		...nutrientsJson(e.nutrients),
		// a quick add typed without protein: unknown, not 0 g
		protein_g: unknown ? null : r1(e.nutrients.protein),
		protein_unknown: unknown,
		// a quick add typed without carbs and fat: unknown, not 0 g
		...(noCarbsFat ? { carbs_g: null, fat_g: null } : {}),
		carbs_fat_unknown: noCarbsFat,
		saved_meal_id: e.savedMealId,
		recipe_id: e.recipeId,
		// the lines logged together (a saved meal, a recipe): edit_entry undo_batches takes them out
		batch_id: e.batchId,
	};
}

export const lastUseText = (u: LastUse | null) =>
	u ? format().fmtQuantity(u.quantity, u.unit) : null;

export function hitJson(h: FoodHit, servings?: Serving[]) {
	return {
		food_id: h.id,
		name: foodText(h.name, h.source),
		brand: foodText(h.brand, h.source),
		source: h.source,
		origin: h.origin,
		// their own words for it (aka): trusted, said aloud for an Open Food Facts row
		own_words: h.aka ? clean(h.aka, 60) : null,
		state: h.state,
		per: h.basis === "100ml" ? "100 ml" : "100 g",
		kcal_per_100: r0(h.kcalPer100),
		protein_per_100: r1(h.proteinPer100),
		complete: h.complete,
		last_use: h.lastUse
			? {
					quantity: h.lastUse.quantity,
					unit: h.lastUse.unit,
					serving_id: h.lastUse.servingId,
					times: h.lastUse.count,
				}
			: null,
		units: servingsJson(h, servings),
	};
}

/** The units log_food accepts for a food: its base unit, then each portion. */
export function servingsJson(
	f: Pick<FoodHit, "basis" | "source">,
	servings?: Serving[],
) {
	const base = f.basis === "100ml" ? "ml" : "g";
	if (!servings) return [base];
	return [
		base,
		...servings.map((s) =>
			// a portion label of an Open Food Facts product is its own text: wrapped like the name
			isUntrusted(f.source)
				? { id: s.id, amount: s.amount, label: untrusted(s.label) }
				: { id: s.id, amount: s.amount, label: clean(s.label, 60) },
		),
	];
}

/** An Open Food Facts product with no words of their own, in a list read to them (its name is in the JSON). */
export const PACKAGED_PRODUCT = "a packaged product";

/** A hit in a sentence: "Poulet, filet, sans peau, cru (110 kcal, 23 g protein per 100 g)". */
export function hitSpoken(h: FoodHit, withValues = true): string {
	const name = spokenName(h.name, h.source, h.aka, PACKAGED_PRODUCT);
	if (!withValues || h.kcalPer100 === null) return name;
	const per = h.basis === "100ml" ? `100${NBSP}ml` : `100${NBSP}g`;
	const p =
		h.proteinPer100 === null ? "" : `, ${grams(h.proteinPer100)} protein`;
	return `${name} (${kcal(h.kcalPer100)}${p} per ${per})`;
}

/**
 * The foods of a list to choose from, as read to them, each with its kcal per 100: "Poulet, filet, sans
 * peau, cru (110 kcal per 100 g)", "a packaged product, 97 kcal per 100 g". Names that read the same
 * once cut ("Frites de pommes de terre, surgelées, préfrites, pour…" twice) say what differs instead:
 * their first part, then what is not shared ("Frites de pommes de terre, …pour cuisson au four").
 */
export function choicesSpoken(hits: FoodHit[]): string[] {
	const said = hits.map((h) => hitSpoken(h, false));
	return hits.map((h, i) => {
		const name = said[i] as string;
		const twins = hits.filter((_, j) => said[j] === name);
		const own = h.aka?.trim() ? h.aka : isUntrusted(h.source) ? null : h.name;
		const shown =
			twins.length > 1 && own !== null
				? whatDiffers(
						own,
						twins.flatMap((t) =>
							t.aka?.trim() ? [t.aka] : isUntrusted(t.source) ? [] : [t.name],
						),
					)
				: name;
		if (h.kcalPer100 === null) return shown;
		const per = `${kcal(h.kcalPer100)} per 100${NBSP}${h.basis === "100ml" ? "ml" : "g"}`;
		return shown === PACKAGED_PRODUCT
			? `${shown}, ${per}`
			: `${shown} (${per})`;
	});
}

/** "Frites de pommes de terre, …pour cuisson au four": the first part of a name, then the parts the
 * others do not share (comma separated parts). The whole name, cut, when nothing is shared. */
function whatDiffers(name: string, all: string[]): string {
	const parts = (s: string) =>
		clean(s, 400)
			.replace(AVERAGE, "")
			.split(/\s*,\s*/)
			.filter(Boolean);
	const mine = parts(name);
	const others = all.map(parts);
	let shared = 0;
	while (
		shared < mine.length - 1 &&
		others.every((o) => o[shared] === mine[shared])
	)
		shared++;
	if (shared === 0) return speakName(name);
	const rest = mine.slice(shared).join(", ");
	return speakName(
		shared === 1 ? `${mine[0]}, ${rest}` : `${mine[0]}, …${rest}`,
		SPOKEN_MAX + 20,
	);
}

export function targetsJson(t: Targets) {
	return {
		kcal: t.kcal,
		protein_g: t.protein,
		carbs_g: t.carbs,
		fat_g: t.fat,
	};
}

// ---- the day ----

/**
 * "Today: 1,310 of 2,100 kcal, 84 of 120 g protein. 790 kcal and 36 g protein left."
 * Over a target, neutral: "2,240 of 2,100 kcal ... 140 kcal over, 9 g protein left."
 * Track only, or no targets: "Today: 1,310 kcal, 84 g protein."
 * A past day, nothing left or over: "Yesterday: 1,980 of 2,100 kcal, 111 of 120 g protein."
 * Left and over come from the rounded figures, so the sentence adds up.
 */
export function dayLine(v: DayView, today: Day): string {
	const label = dayName(v.day, today);
	if (v.entryCount === 0)
		return `${label}: nothing logged${v.day >= today ? " yet" : ""}.`;
	const eaten = Math.round(v.totals.kcal);
	const prot = Math.round(v.totals.protein);
	const tk = v.trackOnly ? null : v.targets.kcal;
	const tp = v.trackOnly ? null : v.targets.protein;
	const kcalPart =
		tk === null ? kcal(eaten) : `${int(eaten)} of ${kcal(Math.round(tk))}`;
	const protPart =
		tp === null
			? `${grams(prot)} protein`
			: `${int(prot)} of ${grams(Math.round(tp))} protein`;
	let s = `${label}: ${kcalPart}, ${protPart}.`;
	// a past day is over: what they ate against the targets, nothing "left"
	if (!v.isToday && v.day < today)
		return s + unknownProteinText(v.proteinUnknownCount);
	const kLeft = tk === null ? null : Math.round(tk) - eaten;
	const pLeft = tp === null ? null : Math.round(tp) - prot;
	const kText =
		kLeft === null
			? null
			: kLeft >= 0
				? { left: true, t: kcal(kLeft) }
				: { left: false, t: `${kcal(-kLeft)} over` };
	const pText =
		pLeft === null
			? null
			: pLeft > 0
				? { left: true, t: `${grams(pLeft)} protein` }
				: { left: false, t: "protein target reached" };
	if (kText && pText) {
		if (kText.left && pText.left) s += ` ${kText.t} and ${pText.t} left.`;
		else
			s += ` ${kText.t}${kText.left ? " left" : ""}, ${pText.t}${pText.left ? " left" : ""}.`;
	} else if (kText) s += ` ${kText.t}${kText.left ? " left" : ""}.`;
	else if (pText) s += ` ${pText.t}${pText.left ? " left" : ""}.`;
	s += unknownProteinText(v.proteinUnknownCount);
	return s;
}

/** " 1 item without protein." (quick adds typed without it), or nothing. */
export const unknownProteinText = (count: number | undefined) =>
	count && count > 0
		? ` ${int(count)} ${count === 1 ? "item" : "items"} without protein.`
		: "";

/**
 * A day's status for JSON: "in_progress" for today while it does not count in the averages (not
 * marked complete), even when its lines already pass the complete rule; else the engine's status.
 * Never "complete" and "not counted" at once.
 */
export function statusJson(
	v: Pick<DayView, "status" | "isToday" | "countsInAverages">,
): DayView["status"] | "in_progress" {
	return v.isToday && !v.countsInAverages ? "in_progress" : v.status;
}

export function dayJson(v: DayView) {
	return {
		date: v.day,
		is_today: v.isToday,
		totals: nutrientsJson(v.totals),
		targets: v.trackOnly ? null : targetsJson(v.targets),
		left: v.trackOnly
			? null
			: { kcal: r0(v.left.kcal), protein_g: r1(v.left.protein) },
		status: statusJson(v),
		marked_complete: v.markedComplete,
		// whether this day is in the averages of get_summary (today only once marked complete)
		counts_in_averages: v.countsInAverages,
		protein_unknown_count: v.proteinUnknownCount,
		track_only: v.trackOnly,
		weight_kg: v.weight?.kg ?? null,
		meals: v.meals.map((m) => ({
			meal: m.meal,
			kcal: r0(m.totals.kcal),
			protein_g: r1(m.totals.protein),
			entries: m.entries.map(entryJson),
		})),
		copyable_from_yesterday: v.copyableFromYesterday,
	};
}

/** The short day block that ends every write: the line and the totals. */
export const dayAfterJson = (v: DayView) => ({
	date: v.day,
	totals: nutrientsJson(v.totals),
	targets: v.trackOnly ? null : targetsJson(v.targets),
	left: v.trackOnly
		? null
		: { kcal: r0(v.left.kcal), protein_g: r1(v.left.protein) },
	status: statusJson(v),
	counts_in_averages: v.countsInAverages,
	protein_unknown_count: v.proteinUnknownCount,
});

/** A name that already says its state, in French or English (letter boundaries, not \b: "égoutté"). */
const STATE_SAID =
	/(?<!\p{L})(cru|crue|cuit|cuite|sec|sèche|surgelée?|égouttée?|appertisée?|raw|cooked|dry|dried|frozen|drained|canned|boiled|roasted|grilled|steamed)s?(?!\p{L})/iu;

/** A state for a sentence: ", raw" (nothing when unknown). */
export const stateText = (s: FoodState) => (s ? `, ${s}` : "");

/**
 * The food of a line without its quantity: "Poulet, filet, sans peau, cru", their words for a
 * product ("oven fries"), else "the Open Food Facts product".
 */
export function lineName(e: Entry, own?: string | null): string {
	if (e.source === "quick") return speakName(e.name);
	return spokenName(e.name, e.source, own);
}

/** "200 g Poulet, filet, sans peau, cru", "140 g frites mccain", "1 pot of the Open Food Facts product". */
export function lineSpoken(
	e: Entry,
	own?: string | null,
	fallback = OFF_PRODUCT,
): string {
	if (e.source === "quick")
		return `${speakName(e.name)}${e.estimated ? " (estimate)" : ""}`;
	const q = quantityText(e);
	if (isUntrusted(e.source) && !own?.trim()) return `${q} of ${fallback}`;
	const name = spokenName(e.name, e.source, own);
	// Ciqual names carry their state ("..., cru"); their short name or a custom food may not
	const st =
		e.state && !STATE_SAID.test(name) && !isUntrusted(e.source)
			? stateText(e.state)
			: "";
	return `${q} ${name}${st}`;
}

/** JSON names of the four macros. */
const MACRO_JSON = {
	kcal: "kcal",
	protein: "protein_g",
	carbs: "carbs_g",
	fat: "fat_g",
} as const satisfies Record<keyof Macros, string>;

/**
 * The macros an incomplete food does not have (Food.missingMacros; stored as 0 until completed). A
 * food incomplete without that list: its zeros are the unknown ones.
 */
export function unknownMacros(
	f: Pick<Food, "complete" | "per100" | "missingMacros">,
): (keyof Macros)[] {
	if (f.complete) return [];
	if (f.missingMacros) return f.missingMacros;
	return (Object.keys(MACRO_JSON) as (keyof Macros)[]).filter(
		(k) => !f.per100[k],
	);
}

/** Values per 100 for JSON: null for a macro the source does not give, never a 0 that reads as known. */
export function per100Json(
	f: Pick<Food, "complete" | "per100" | "missingMacros">,
) {
	const out: Record<string, number | null> = nutrientsJson(f.per100);
	for (const k of unknownMacros(f)) out[MACRO_JSON[k]] = null;
	return out;
}

/** Why a food cannot be logged yet: after its name, or "this product". */
export const noValues = (f: Pick<Food, "per100">, scanned = false) => {
	const how = `with create_food (from the label${scanned ? ", with the barcode" : ""}).`;
	return isImpossible(f.per100)
		? `cannot be used: the values Open Food Facts has for it are not possible. Give the right ones ${how}`
		: `has no complete nutrition values yet. Add them ${how}`;
};

/** A whole food for JSON (search by barcode, create_food). */
export function foodJson(f: Food) {
	return {
		food_id: f.id,
		name: foodText(f.name, f.source),
		brand: foodText(f.brand, f.source),
		source: f.source,
		barcode: f.barcode,
		state: f.state,
		per: f.basis === "100ml" ? "100 ml" : "100 g",
		per_100: per100Json(f),
		complete: f.complete,
		// the macros the label must give before it can be logged (create_food)
		missing: f.complete ? [] : unknownMacros(f),
		...(isImpossible(f.per100) ? { impossible_values: true } : {}),
		energy_check: f.energyCheck,
		units: servingsJson(f, f.servings),
		default_serving_id: f.defaultServingId,
	};
}
