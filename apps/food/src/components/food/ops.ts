// Writes made of several calls (copy a whole day, take back a batch) and the inverse of each write,
// so every toast can offer Undo. Also the small decisions of the add flow and Today, kept here (plain
// TypeScript, no JSX) so node tests them: what a list row says, how recents and search results are
// grouped, where a saved meal goes, what a scan failure says, the order of a meal's lines.

import type { ScanResult } from "#/food/barcode";
import { firstLogDay, lastLogDay } from "#/food/bounds";
import {
	type BarcodeResult,
	type Day,
	type Entry,
	type Food,
	type FoodDetail,
	type FoodHit,
	type FoodService,
	type FoodSource,
	type FoodState,
	MEALS,
	type Meal,
	type QuantityUnit,
	type SavedMealView,
	type Serving,
} from "#/food/contract";
import {
	addDays,
	computedKcal,
	densityFor,
	type FoodFormat,
	NBSP,
	rankSavedMeals,
	resolveKcal,
} from "#/food/engine";
import { isWeighedFat } from "#/food/text";

/** Takes back entries just made: one deleteBatch per batch, deleteEntry for the others. */
export async function removeEntries(svc: FoodService, entries: Entry[]) {
	const batches = new Set<string>();
	const singles: string[] = [];
	for (const e of entries) {
		if (e.batchId) batches.add(e.batchId);
		else singles.push(e.id);
	}
	await Promise.all([
		...[...batches].map((b) => svc.deleteBatch(b)),
		...singles.map((id) => svc.deleteEntry(id)),
	]);
}

/** A meal's lines in the order they were logged (a restored line keeps its old createdAt, so it goes
 * back to its place). Ties keep the server's order. */
export function orderEntries(entries: readonly Entry[]): Entry[] {
	return entries
		.map((e, i) => ({ e, i }))
		.sort((a, b) => {
			const x = a.e.createdAt;
			const y = b.e.createdAt;
			return x < y ? -1 : x > y ? 1 : a.i - b.i;
		})
		.map((p) => p.e);
}

/** Undo of a delete: the server brings back the same line (same id, figures and place), even when the
 * food changed or is gone since (FoodService.restoreEntry). */
export function restoreEntry(svc: FoodService, e: Pick<Entry, "id">) {
	return svc.restoreEntry(e.id);
}

/** A day older than the server takes writes for (LOG_BOUNDS, a year back): Today shows it read only,
 * without any way to add, edit or move. */
export const readOnlyDay = (day: Day, today: Day) => day < firstLogDay(today);

/**
 * The days every day select offers (add, edit, move): tomorrow, today and the six days before, newest
 * first, plus the line's own day when it is older (so a select always shows its value). Never a day
 * the server refuses.
 */
export function logDays(today: Day, current?: Day): Day[] {
	const days = [1, 0, -1, -2, -3, -4, -5, -6].map((i) => addDays(today, i));
	if (
		current &&
		!days.includes(current) &&
		current >= firstLogDay(today) &&
		current <= lastLogDay(today)
	)
		days.push(current);
	return days.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/**
 * Where "Move to" starts for a meal: the next meal of the same day (Breakfast to Lunch, Lunch to
 * Snack, Snack to Dinner); Dinner goes to tomorrow's dinner, or to Snack when tomorrow is past the
 * diary's last day.
 */
export function moveTarget(
	meal: Meal,
	day: Day,
	today: Day,
): { day: Day; meal: Meal } {
	const i = MEALS.findIndex((m) => m.id === meal);
	if (i < MEALS.length - 1) return { day, meal: MEALS[i + 1].id };
	const next = addDays(day, 1);
	if (next <= lastLogDay(today)) return { day: next, meal };
	return { day, meal: MEALS[i - 1].id };
}

/**
 * Where a move to `d` lands: never past tomorrow. A step past it stays where it is (null: nothing to
 * do), a jump past it (a week swipe) stops at tomorrow.
 */
export function dayWithin(d: Day, from: Day, today: Day): Day | null {
	const last = lastLogDay(today);
	if (d <= last) return d;
	return from < last ? last : null;
}

/** Clears a meal (or the day without `meal`): the ids it took away, for Undo (restoreEntries). */
export async function clearEntries(
	svc: FoodService,
	day: Day,
	meal?: Meal,
): Promise<string[]> {
	const r = await svc.clearMeal(meal ? { day, meal } : { day });
	return r.ids;
}

/** Undo of a clear: the same lines back, same ids, figures and places. */
export function unclearEntries(svc: FoodService, ids: readonly string[]) {
	return ids.length ? svc.restoreEntries([...ids]) : Promise.resolve([]);
}

/** Undo of a move: each moved line goes back to its day and meal (only those lines: what was already in
 * the target meal stays there). */
export async function unmoveEntries(
	svc: FoodService,
	moved: readonly Entry[],
	day: Day,
	meal: Meal,
): Promise<Entry[]> {
	return Promise.all(
		moved.map((e) => svc.updateEntry({ id: e.id, day, meal })),
	);
}

/** Copies several meals of one day to another (same meal each), in MEALS order. */
export async function copyMeals(
	svc: FoodService,
	from: Day,
	to: Day,
	meals: readonly Meal[],
): Promise<Entry[]> {
	const out: Entry[] = [];
	for (const m of meals)
		out.push(
			...(await svc.copyMeal({
				fromDay: from,
				fromMeal: m,
				toDay: to,
				toMeal: m,
			})),
		);
	return out;
}

/** "Generic" for Ciqual, "Packaged" for Open Food Facts, "My food" for their own. */
export function sourceWord(source: FoodSource | "quick"): string {
	switch (source) {
		case "ciqual":
			return "Generic";
		case "off":
			return "Packaged";
		case "custom":
			return "My food";
		default:
			return "Quick add";
	}
}

/** The source line of a food or a logged line, the same in the add, edit and food sheets: "Generic",
 * "Generic · in your foods" (a generic food they keep, FoodsView.mine), "My food", "Quick add". */
export function sourceLine(source: FoodSource | "quick", mine = false): string {
	const word = sourceWord(source);
	return mine && (source === "ciqual" || source === "off")
		? `${word} · in your foods`
		: word;
}

/** A name often ends with the brand ("Greek yogurt 0%, Fage"): never say it twice. */
export function nameHasBrand(name: string, brand: string) {
	return name.toLowerCase().includes(brand.toLowerCase());
}

/** The brand a row's second line adds, or null when the name already says it. */
export const brandAfter = (name: string, brand: string | null | undefined) =>
	brand && !nameHasBrand(name, brand) ? brand : null;

/** "1 meal", "3 meals"; "1 item", "4 items". */
export const plural = (n: number, word: string) =>
	`${n} ${word}${n === 1 ? "" : "s"}`;

// ------------------------------------------------------------------ the add flow

/** "110 kcal · 23 g protein" for `amount` g or ml of a hit (protein is their main figure). */
function valuesFor(
	{ fmtKcal, fmtGrams }: FoodFormat,
	hit: FoodHit,
	amount: number,
): string {
	const kcal = fmtKcal(((hit.kcalPer100 ?? 0) * amount) / 100);
	return hit.proteinPer100 === null
		? kcal
		: `${kcal} · ${fmtGrams((hit.proteinPer100 * amount) / 100)} protein`;
}

/** The g or ml a serving label carries: "1 pot (125 g)" -> 125. */
function labelAmount(
	{ parseDecimal }: FoodFormat,
	label: string | null | undefined,
): number | null {
	const m = label?.match(/\((\d[\d.,\s]*?)\s*(?:g|ml)\)/);
	return m ? parseDecimal(m[1]) : null;
}

/**
 * What a food row's meta line says: always a quantity and its values, never a bare figure per 100 g
 * when a real portion is known. The last quantity they logged (what the + adds), else the food's
 * default portion, else per 100 g (or 100 ml).
 *   "200 g · 220 kcal · 46 g protein", "1 pot (125 g) · 90 kcal · 10 g protein",
 *   "110 kcal · 23 g protein per 100 g"
 */
export function hitMeta(format: FoodFormat, hit: FoodHit): string {
	if (hit.kcalPer100 === null) return "No values yet";
	const base = hit.basis === "100ml" ? "ml" : "g";
	const per = `per 100${NBSP}${base}`;
	const last = hit.lastUse;
	if (last) {
		const q = format.fmtQuantity(last.quantity, last.unit, last.servingLabel);
		let amount: number | null = null;
		if (last.unit === base) amount = last.quantity;
		// grams of a drink: ml = g ÷ density (oils 0.92, else 1)
		else if (last.unit === "g")
			amount = last.quantity / (densityFor(hit.name, hit.kcalPer100) ?? 1);
		else if (last.unit === "serving") {
			const one =
				hit.defaultServing?.id === last.servingId
					? hit.defaultServing.amount
					: labelAmount(format, last.servingLabel);
			amount = one === null ? null : last.quantity * one;
		}
		return amount === null
			? `${q} · ${valuesFor(format, hit, 100)} ${per}`
			: `${q} · ${valuesFor(format, hit, amount)}`;
	}
	const d = hit.defaultServing;
	// a food whose form starts empty never promises a portion the sheet will not use
	if (d && d.amount > 0 && !startsEmpty(hitStart(hit)))
		return `${d.label} · ${valuesFor(format, hit, d.amount)}`;
	return `${valuesFor(format, hit, 100)} ${per}`;
}

/** What `startsEmpty` needs to know about a food and how its form would open. */
export interface StartFacts {
	/** An Open Food Facts product, or a custom food with a barcode. */
	packaged: boolean;
	kcalPer100: number | null | undefined;
	name?: string;
	aka?: string | null;
	hasLastUse: boolean;
	/** The unit the suggestion opens on (core.server's suggestionFor). */
	suggestedUnit: QuantityUnit;
}

/**
 * Whether the quantity form starts empty (keypad open, Add waits for a number) instead of on a guess:
 * a packaged product, a dense food over 400 kcal per 100 g or a fat or sauce they
 * weigh, never logged, and not suggested by a portion. Food rows read the same
 * answer, so a row never says "1 serving (30 ml)" when the sheet opens empty.
 */
export function startsEmpty(f: StartFacts): boolean {
	const dense =
		(f.kcalPer100 ?? 0) > DENSE_KCAL ||
		(f.name !== undefined && isWeighedFat({ name: f.name, aka: f.aka }));
	return (
		(f.packaged || dense) && !f.hasLastUse && f.suggestedUnit !== "serving"
	);
}

/** A hit's start facts. The suggested unit mirrors core.server's suggestionFor: a weighed fat by
 * weight, else the default portion, else 100 g or ml. */
function hitStart(hit: FoodHit): StartFacts {
	const weighedFat = isWeighedFat({ name: hit.name, aka: hit.aka });
	return {
		packaged: hit.source === "off",
		kcalPer100: hit.kcalPer100,
		name: hit.name,
		aka: hit.aka,
		hasLastUse: hit.lastUse !== null,
		suggestedUnit: weighedFat
			? "g"
			: hit.defaultServing
				? "serving"
				: hit.basis === "100ml"
					? "ml"
					: "g",
	};
}

/** A recent hit, with how often it was eaten at the asked meal when the data layer says it. */
export type RecentHit = FoodHit & { mealUses?: number };

/**
 * Recents split in two: those eaten at this meal ("Recent at lunch"), then the others ("Recent"). When
 * the hits do not say which meal they come from, they all go under "Recent": the heading never claims
 * a meal it cannot vouch for.
 */
export function splitRecents(hits: readonly RecentHit[]): {
	atMeal: FoodHit[];
	other: FoodHit[];
} {
	const known = hits.some((h) => typeof h.mealUses === "number");
	if (!known) return { atMeal: [], other: [...hits] };
	return {
		atMeal: hits.filter((h) => (h.mealUses ?? 0) > 0),
		other: hits.filter((h) => !((h.mealUses ?? 0) > 0)),
	};
}

/** The search groups, in order: their own foods, what they logged lately, Ciqual, packaged products. */
export function searchGroups(
	localHits: readonly FoodHit[],
	remoteHits: readonly FoodHit[] = [],
): { label: string; hits: FoodHit[] }[] {
	return [
		{ label: "My foods", hits: localHits.filter((h) => h.origin === "mine") },
		{ label: "Recent", hits: localHits.filter((h) => h.origin === "recent") },
		{ label: "Generic", hits: localHits.filter((h) => h.origin === "ciqual") },
		{
			label: "Packaged",
			hits: [
				...localHits.filter(
					(h) => h.origin === "off_cache" || h.origin === "off_remote",
				),
				...remoteHits,
			],
		},
	];
}

/**
 * Saved meals in the order the add sheet lists them for a meal: ranked like recents (uses, uses at
 * this meal, fading over two weeks; engine rankSavedMeals). Never used ones keep the list's order,
 * those made for this meal first.
 */
export function savedForMeal<T extends SavedMealView>(
	meals: readonly T[],
	meal: Meal,
	now: Date,
): T[] {
	const own = [...meals].sort(
		(a, b) => Number(b.defaultMeal === meal) - Number(a.defaultMeal === meal),
	);
	return rankSavedMeals(own, meal, now);
}

/**
 * The meal a saved meal is added to: its own (a breakfast to Breakfast) when the sheet was opened from the
 * floating + and the meal was not picked by hand; otherwise the sheet's meal (a meal card's + binds
 * everything to that meal).
 */
export function savedMealTarget(
	m: Pick<SavedMealView, "defaultMeal">,
	sheetMeal: Meal,
	bound: boolean,
): Meal {
	return !bound && m.defaultMeal ? m.defaultMeal : sheetMeal;
}

/** What the form of a scanned product starts from: the last use, else the default portion, else 100. */
export function scanSuggestion(
	r: Extract<BarcodeResult, { status: "found" }>,
): FoodDetail["suggestion"] {
	if (r.lastUse)
		return {
			quantity: r.lastUse.quantity,
			unit: r.lastUse.unit,
			servingId: r.lastUse.servingId,
		};
	const serving = r.food.servings.find((s) => s.id === r.food.defaultServingId);
	if (serving) return { quantity: 1, unit: "serving", servingId: serving.id };
	return {
		quantity: 100,
		unit: r.food.basis === "100ml" ? "ml" : "g",
		servingId: null,
	};
}

export const STORE_CODE_TEXT =
	"Store barcode for a weighed item. Search by name instead.";

/** What a code that cannot be looked up says, one message per reason (barcode.ts parseScan). */
export function scanFailureText(
	reason: Extract<ScanResult, { ok: false }>["reason"],
): string {
	switch (reason) {
		case "store_code":
			return STORE_CODE_TEXT;
		case "empty":
			return "Type the number under the barcode.";
		case "not_a_barcode":
			return "A barcode has 8, 12, 13 or 14 digits.";
		case "bad_check_digit":
			return "One digit looks wrong. Check the number and try again.";
		case "unsupported_qr":
			return "This QR code has no product number. Scan the barcode instead.";
		case "not_consumer_unit":
			return "That’s the code of a carton. Scan one item’s barcode.";
		case "not_food":
			return "That’s a book or magazine code, not food.";
	}
}

/** The toast of a quick add: its name when they gave one, else the kcal ("Added 900 kcal to Snack"). */
export function quickAddToast(
	{ fmtKcal }: FoodFormat,
	e: Pick<Entry, "name" | "nutrients">,
	named: boolean,
	mealLabel: string,
): string {
	return `Added ${named ? e.name : fmtKcal(e.nutrients.kcal)} to ${mealLabel}`;
}

/**
 * The toast after editing a line: what changed, so Undo knows what it takes back. "Changed Chicken
 * breast: 180 → 200 g", "Changed Burger: 900 → 750 kcal"; a move alone says where it went (`moved`,
 * "Moved to lunch"), a move with a change adds it ("…, moved to lunch").
 */
export function editToast(
	{ fmtAmount, fmtEnergy, fmtKcal, fmtQuantity }: FoodFormat,
	before: Pick<
		Entry,
		| "source"
		| "name"
		| "quantity"
		| "unit"
		| "servingId"
		| "servingLabel"
		| "nutrients"
	>,
	after: Pick<
		Entry,
		"name" | "quantity" | "unit" | "servingId" | "servingLabel" | "nutrients"
	>,
	/** "Moved to yesterday" / "Moved to lunch" when the day or meal changed, else null */
	moved: string | null,
): string {
	let change: string | null = null;
	if (before.source === "quick") {
		const b = Math.round(before.nutrients.kcal);
		const a = Math.round(after.nutrients.kcal);
		if (b !== a)
			change = `Changed ${after.name}: ${fmtEnergy(b)} → ${fmtKcal(a)}`;
		else if (!moved || before.name !== after.name)
			change = `Changed ${after.name}`;
	} else if (
		before.quantity !== after.quantity ||
		before.unit !== after.unit ||
		before.servingId !== after.servingId
	) {
		const to = fmtQuantity(after.quantity, after.unit, after.servingLabel);
		// one unit of weight on both sides reads "180 → 200 g"; a portion change says both in full
		const from =
			before.unit === after.unit && (after.unit === "g" || after.unit === "ml")
				? fmtAmount(before.quantity)
				: fmtQuantity(before.quantity, before.unit, before.servingLabel);
		change = `Changed ${after.name}: ${from} → ${to}`;
	}
	if (change === null) return moved ?? "Saved";
	return moved
		? `${change}, ${moved.charAt(0).toLowerCase()}${moved.slice(1)}`
		: change;
}

/** Undo of an edit: the fields that changed, back to what `before` had (a quick add's figures in full,
 * an unknown macro back to unknown). */
export function undoEdit(svc: FoodService, before: Entry, after: Entry) {
	const portion =
		before.quantity !== after.quantity ||
		before.unit !== after.unit ||
		before.servingId !== after.servingId;
	return svc.updateEntry({
		id: before.id,
		...(after.day !== before.day ? { day: before.day } : {}),
		...(after.meal !== before.meal ? { meal: before.meal } : {}),
		...(before.source === "quick"
			? {
					name: before.name,
					kcal: before.nutrients.kcal,
					protein: before.proteinUnknown ? null : before.nutrients.protein,
					carbs: before.carbsFatUnknown ? null : before.nutrients.carbs,
					fat: before.carbsFatUnknown ? null : before.nutrients.fat,
				}
			: portion
				? {
						quantity: before.quantity,
						unit: before.unit,
						servingId: before.servingId,
					}
				: {}),
	});
}

/** The second line of a quick add row: never "Quick add" twice, protein when known. */
export function quickLine(
	{ fmtGrams }: FoodFormat,
	e: Pick<Entry, "name" | "estimated" | "proteinUnknown" | "nutrients">,
): string {
	const parts: string[] = [];
	if (e.estimated) parts.push("Estimate");
	else if (e.name !== "Quick add") parts.push("Quick add");
	parts.push(
		e.proteinUnknown
			? "no protein figure"
			: `${fmtGrams(e.nutrients.protein)} protein`,
	);
	const s = parts.join(" · ");
	return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "1 item without protein", "2 items without protein". */
export const withoutProtein = (n: number) =>
	`${plural(n, "item")} without protein`;

/**
 * Which macros of a quick add were never given: protein (proteinUnknown), carbs and fat together
 * (carbsFatUnknown, both stored as 0). A 0 they typed stays a 0. Other entries: none.
 */
export function quickUnknown(
	e: Pick<Entry, "source" | "proteinUnknown" | "carbsFatUnknown">,
): { protein: boolean; carbs: boolean; fat: boolean } {
	if (e.source !== "quick") return { protein: false, carbs: false, fat: false };
	const carbsFat = e.carbsFatUnknown === true;
	return { protein: e.proteinUnknown === true, carbs: carbsFat, fat: carbsFat };
}

/** Quick adds of a day without carbs and fat (both unknown), for Today's muted line. */
export function carbsFatUnknownCount(
	entries: readonly Pick<Entry, "source" | "carbsFatUnknown">[],
): number {
	return entries.filter((e) => e.source === "quick" && e.carbsFatUnknown)
		.length;
}

/** "1 quick add without carbs and fat", "2 quick adds without carbs and fat". */
export const withoutCarbsFat = (n: number) =>
	`${plural(n, "quick add")} without carbs and fat`;

// ------------------------------------------------------------------ the quantity form

/** States weighed on the scale: their form starts in grams, never "1 portion". */
const WEIGHED: ReadonlySet<FoodState> = new Set<FoodState>([
	"raw",
	"dry",
	"frozen",
	"drained",
]);

/** The most one line takes, in g, ml or portions (the server's MAX_QUANTITY and MAX_AMOUNT). */
export const MAX_LINE = 5000;
/** Above this many portions the form asks whether grams were meant. */
export const PORTION_HINT_ABOVE = 20;

const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * Where the quantity form starts: the suggestion, except for a weighed food (raw, dry, frozen,
 * drained) suggested by a portion they never chose themselves: then the portion's weight in grams (or ml),
 * so the weight they read on the scale is typed over grams, never multiplied by a 200 g portion.
 */
/** Above this many kcal per 100 g (oil, butter, cheese, cream, nuts), no 100 g guess either. */
export const DENSE_KCAL = 400;

export function formStart(
	food: Pick<Food, "state" | "basis" | "servings"> &
		Partial<Pick<Food, "source" | "barcode" | "name" | "aka">> & {
			per100?: Pick<Food["per100"], "kcal">;
		},
	detail: Pick<FoodDetail, "lastUse" | "suggestion">,
): Omit<FoodDetail["suggestion"], "quantity"> & { quantity: number | null } {
	const s = detail.suggestion;
	// no 100 g guess for a packaged, dense or weighed fat food they never logged (594 kcal of peanut butter,
	// 899 kcal of olive oil one tap away): the field starts empty, keypad open
	if (
		startsEmpty({
			packaged:
				food.source === "off" ||
				(food.source === "custom" && Boolean(food.barcode)),
			kcalPer100: food.per100?.kcal,
			name: food.name,
			aka: food.aka,
			hasLastUse: Boolean(detail.lastUse),
			suggestedUnit: s.unit,
		})
	)
		return { quantity: null, unit: s.unit, servingId: null };
	if (s.unit !== "serving" || !WEIGHED.has(food.state)) return s;
	const last = detail.lastUse;
	if (last?.unit === "serving" && last.servingId === s.servingId) return s;
	const serving = food.servings.find((x) => x.id === s.servingId);
	if (!serving || !(serving.amount > 0)) return s;
	return {
		quantity: tenth(s.quantity * serving.amount),
		unit: food.basis === "100ml" ? "ml" : "g",
		servingId: null,
	};
}

/** "portion" from "1 portion (200 g)", "slice of bread" from "1 slice of bread (30 g)". */
function servingWord(label: string): string {
	return (
		label
			.replace(/\s*\([^)]*\)\s*$/, "")
			.replace(/^\s*[\d.,]+\s*(?:×|x)?\s*/, "")
			.trim() || "portion"
	);
}

/** The serving's word for n of them: "portion", "portions", "slices of bread". */
export function servingNoun(label: string, n: number): string {
	const word = servingWord(label);
	if (n === 1) return word;
	const [first, ...rest] = word.split(" ");
	const many = /s$/i.test(first) ? first : `${first}s`;
	return [many, ...rest].join(" ");
}

/** The unit select's short text for a portion, so it fits at 360 px: "portion · 200 g". */
export function unitOptionLabel(
	{ fmtAmount }: FoodFormat,
	s: Pick<Serving, "label" | "amount">,
	base: "g" | "ml",
): string {
	return `${servingWord(s.label)} · ${fmtAmount(tenth(s.amount))}${NBSP}${base}`;
}

/**
 * The portion trap: "180" typed over "1 portion (200 g)" reads 180 portions. Above 20 portions the
 * form asks, with a one tap fix to the same number in grams: "180 portions?" / "Use 180 g".
 */
export function portionHint(
	{ fmtAmount }: FoodFormat,
	quantity: number | null,
	unit: QuantityUnit,
	servingLabel: string | null | undefined,
	base: "g" | "ml",
): { text: string; action: string } | null {
	if (unit !== "serving" || quantity === null || quantity <= PORTION_HINT_ABOVE)
		return null;
	const n = fmtAmount(quantity);
	return {
		text: `${n} ${servingNoun(servingLabel ?? "", quantity)}?`,
		action: `Use ${n}${NBSP}${base}`,
	};
}

/** Why a line cannot be added (the server would refuse it), or null when it can. */
export function lineProblem(
	{ fmtInt }: FoodFormat,
	quantity: number | null,
	amount: number | null,
	base: "g" | "ml",
): string | null {
	if (quantity === null || quantity <= 0) return "Enter a quantity above 0.";
	if (quantity > MAX_LINE || (amount !== null && amount > MAX_LINE))
		return `Over ${fmtInt(MAX_LINE)}${NBSP}${base} in one line. Check the quantity and unit.`;
	return null;
}

/**
 * The number the field keeps when the unit changes from a portion to g or ml: the converted amount,
 * unless it is out of range (180 portions are 36,000 g), then the number they typed (they meant 180 g).
 */
export function carriedQuantity(
	typed: number | null,
	converted: number | null,
): number | null {
	if (converted === null || converted > MAX_LINE) return typed;
	return tenth(converted);
}

/**
 * The one tap fix under "Label kcal don't match the macros": the kJ figure converted when the kcal
 * typed reads as kJ (label / computed between 3.8 and 4.5), else the kcal the macros give. Null when
 * the values are not there yet.
 */
export function kcalFix(values: {
	kcal: number | null;
	protein: number | null;
	carbs: number | null;
	fat: number | null;
	fiber?: number | null;
}): number | null {
	const computed = computedKcal(values);
	if (computed === null) return null;
	const r = resolveKcal(values);
	const v = r.origin === "kj_as_kcal" && r.kcal !== null ? r.kcal : computed;
	return Math.round(v);
}
