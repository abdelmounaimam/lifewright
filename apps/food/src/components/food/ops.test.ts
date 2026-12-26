// The small decisions of the add flow and Today.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lastLogDay } from "#/food/bounds";
import type {
	Entry,
	Food,
	FoodHit,
	FoodService,
	SavedMealView,
} from "#/food/contract";
import { zeroNutrients } from "#/food/engine";
import { FORMAT } from "#/food/engine/test-kit";

import {
	brandAfter,
	carbsFatUnknownCount,
	carriedQuantity,
	clearEntries,
	dayWithin,
	editToast,
	formStart,
	hitMeta,
	kcalFix,
	lineProblem,
	logDays,
	moveTarget,
	orderEntries,
	portionHint,
	quickAddToast,
	quickLine,
	quickUnknown,
	readOnlyDay,
	restoreEntry,
	STORE_CODE_TEXT,
	savedForMeal,
	savedMealTarget,
	scanFailureText,
	scanSuggestion,
	searchGroups,
	servingNoun,
	sourceLine,
	splitRecents,
	startsEmpty,
	unclearEntries,
	undoEdit,
	unitOptionLabel,
	unmoveEntries,
	withoutCarbsFat,
	withoutProtein,
} from "./ops";

const clean = (s: string) => s.replaceAll(/[  ]/g, " ");

const hit = (over: Partial<FoodHit> = {}): FoodHit => ({
	id: "ciqual:1",
	source: "ciqual",
	name: "Poulet, filet, cru",
	brand: null,
	basis: "100g",
	kcalPer100: 110,
	proteinPer100: 23,
	imageUrl: null,
	complete: true,
	state: "raw",
	lastUse: null,
	origin: "ciqual",
	...over,
});

const entry = (over: Partial<Entry> = {}): Entry => ({
	id: "e1",
	day: "2026-11-20",
	meal: "lunch",
	foodId: "ciqual:1",
	name: "Poulet",
	brand: null,
	source: "ciqual",
	state: "raw",
	estimated: false,
	quantity: 200,
	unit: "g",
	servingId: null,
	servingLabel: null,
	amount: 200,
	basis: "100g",
	nutrients: { ...zeroNutrients(), kcal: 220, protein: 46 },
	createdAt: "2026-11-20T12:00:00.000Z",
	savedMealId: null,
	recipeId: null,
	batchId: null,
	...over,
});

describe("hitMeta: a quantity and its values, protein included", () => {
	it("no last use, no portion: per 100 g, kcal and protein", () => {
		assert.equal(
			clean(hitMeta(FORMAT, hit())),
			"110 kcal · 23 g protein per 100 g",
		);
	});
	it("a drink says per 100 ml", () => {
		assert.match(
			clean(hitMeta(FORMAT, hit({ basis: "100ml" }))),
			/per 100 ml$/,
		);
	});
	it("the default portion when they never logged it", () => {
		const h = hit({
			defaultServing: {
				id: "custom:1",
				label: "1 portion (200 g)",
				amount: 200,
			},
		});
		assert.equal(
			clean(hitMeta(FORMAT, h)),
			"1 portion (200 g) · 220 kcal · 46 g protein",
		);
	});
	it("the last quantity they logged, with its own values (what the + adds)", () => {
		const h = hit({
			lastUse: {
				quantity: 150,
				unit: "g",
				servingId: null,
				at: "2026-11-20T12:00:00Z",
				count: 3,
			},
		});
		assert.equal(clean(hitMeta(FORMAT, h)), "150 g · 165 kcal · 35 g protein");
	});
	it("a last use by portion reads the grams from the label", () => {
		const h = hit({
			lastUse: {
				quantity: 2,
				unit: "serving",
				servingId: "pot",
				servingLabel: "1 pot (125 g)",
				at: "2026-11-20T12:00:00Z",
				count: 1,
			},
		});
		assert.match(clean(hitMeta(FORMAT, h)), /· 275 kcal · 58 g protein$/);
	});
	it("grams of a drink count as ml (oil by its density)", () => {
		const use = {
			quantity: 92,
			unit: "g" as const,
			servingId: null,
			at: "",
			count: 1,
		};
		const oil = hit({
			name: "Huile d'olive",
			basis: "100ml",
			kcalPer100: 828,
			proteinPer100: 0,
			lastUse: use,
		});
		assert.equal(clean(hitMeta(FORMAT, oil)), "92 g · 828 kcal · 0 g protein");
	});
	it("a food whose form starts empty says per 100 g, not its portion", () => {
		const cream = hit({
			name: "Crème légère",
			basis: "100ml",
			kcalPer100: 147,
			proteinPer100: 2.5,
			defaultServing: { id: "s", label: "1 serving (30 ml)", amount: 30 },
		});
		assert.equal(
			clean(hitMeta(FORMAT, cream)),
			"147 kcal · 2.5 g protein per 100 ml",
		);
		const sauce = hit({
			name: "Sauce tahini",
			kcalPer100: 435,
			proteinPer100: 1,
			defaultServing: { id: "s", label: "1 serving (100 g)", amount: 100 },
		});
		assert.match(clean(hitMeta(FORMAT, sauce)), /^435 kcal · .* per 100 g$/);
		// a dense packaged product with a portion opens on that portion: the row keeps it
		const bar = hit({
			source: "off",
			name: "Barre céréales",
			kcalPer100: 450,
			defaultServing: { id: "s", label: "1 bar (25 g)", amount: 25 },
		});
		assert.match(clean(hitMeta(FORMAT, bar)), /^1 bar \(25 g\) · /);
	});
	it("startsEmpty: one answer for rows and the form", () => {
		const base = {
			packaged: false,
			kcalPer100: 110,
			name: "Poulet",
			hasLastUse: false,
			suggestedUnit: "g" as const,
		};
		assert.equal(startsEmpty(base), false);
		assert.equal(startsEmpty({ ...base, packaged: true }), true);
		assert.equal(startsEmpty({ ...base, kcalPer100: 500 }), true);
		assert.equal(startsEmpty({ ...base, name: "Beurre doux" }), true);
		assert.equal(
			startsEmpty({ ...base, packaged: true, hasLastUse: true }),
			false,
		);
		assert.equal(
			startsEmpty({ ...base, packaged: true, suggestedUnit: "serving" }),
			false,
		);
	});
	it("no values yet", () => {
		assert.equal(hitMeta(FORMAT, hit({ kcalPer100: null })), "No values yet");
	});
	it("no protein figure: kcal only", () => {
		assert.equal(
			clean(hitMeta(FORMAT, hit({ proteinPer100: null }))),
			"110 kcal per 100 g",
		);
	});
});

describe("recents and search groups", () => {
	it("splits recents at this meal from the others when the hits say it", () => {
		const r = splitRecents([
			{ ...hit({ id: "a" }), mealUses: 2 },
			{ ...hit({ id: "b" }), mealUses: 0 },
		]);
		assert.deepEqual(
			r.atMeal.map((h) => h.id),
			["a"],
		);
		assert.deepEqual(
			r.other.map((h) => h.id),
			["b"],
		);
	});
	it("without meal counts, nothing claims the meal: all under Recent", () => {
		const r = splitRecents([hit({ id: "a" }), hit({ id: "b" })]);
		assert.equal(r.atMeal.length, 0);
		assert.equal(r.other.length, 2);
	});
	it("my foods and recents are separate groups, in that order", () => {
		const g = searchGroups([
			hit({ id: "r", origin: "recent" }),
			hit({ id: "m", origin: "mine" }),
			hit({ id: "c", origin: "ciqual" }),
			hit({ id: "o", origin: "off_cache" }),
		]);
		assert.deepEqual(
			g.map((x) => [x.label, x.hits.map((h) => h.id)]),
			[
				["My foods", ["m"]],
				["Recent", ["r"]],
				["Generic", ["c"]],
				["Packaged", ["o"]],
			],
		);
	});
});

describe("savedMealTarget", () => {
	it("from the floating +, untouched: the saved meal's own meal", () => {
		assert.equal(
			savedMealTarget({ defaultMeal: "breakfast" }, "snack", false),
			"breakfast",
		);
	});
	it("a meal card's + or a meal picked by hand wins", () => {
		assert.equal(
			savedMealTarget({ defaultMeal: "breakfast" }, "snack", true),
			"snack",
		);
	});
	it("a saved meal without a usual meal goes to the sheet's", () => {
		assert.equal(
			savedMealTarget({ defaultMeal: null }, "dinner", false),
			"dinner",
		);
	});
});

describe("scan", () => {
	it("every parse failure has its own message, store codes say to search by name", () => {
		const reasons = [
			"empty",
			"not_a_barcode",
			"bad_check_digit",
			"unsupported_qr",
			"not_consumer_unit",
			"not_food",
			"store_code",
		] as const;
		const texts = reasons.map(scanFailureText);
		assert.equal(new Set(texts).size, reasons.length);
		assert.equal(scanFailureText("store_code"), STORE_CODE_TEXT);
		assert.match(STORE_CODE_TEXT, /Search by name/);
	});
	it("a found product starts from the last use, else its default portion, else 100", () => {
		const food = {
			id: "off:1",
			basis: "100g",
			servings: [{ id: "serving", label: "1 pot (125 g)", amount: 125 }],
			defaultServingId: "serving",
		} as unknown as Food;
		assert.deepEqual(scanSuggestion({ status: "found", food, lastUse: null }), {
			quantity: 1,
			unit: "serving",
			servingId: "serving",
		});
		assert.deepEqual(
			scanSuggestion({
				status: "found",
				food: { ...food, defaultServingId: null },
				lastUse: null,
			}),
			{ quantity: 100, unit: "g", servingId: null },
		);
		assert.deepEqual(
			scanSuggestion({
				status: "found",
				food,
				lastUse: {
					quantity: 200,
					unit: "g",
					servingId: null,
					at: "",
					count: 1,
				},
			}),
			{ quantity: 200, unit: "g", servingId: null },
		);
	});
});

describe("quick add copy", () => {
	it("an unnamed quick add toasts its kcal", () => {
		const e = entry({
			name: "Quick add",
			nutrients: { ...zeroNutrients(), kcal: 900 },
		});
		assert.equal(
			clean(quickAddToast(FORMAT, e, false, "Snack")),
			"Added 900 kcal to Snack",
		);
		assert.equal(
			quickAddToast(FORMAT, { ...e, name: "Burger" }, true, "Snack"),
			"Added Burger to Snack",
		);
	});
	it("the row never says Quick add twice, and says protein", () => {
		assert.equal(
			clean(
				quickLine(
					FORMAT,
					entry({
						name: "Quick add",
						nutrients: { ...zeroNutrients(), protein: 30 },
					}),
				),
			),
			"30 g protein",
		);
		assert.equal(
			clean(
				quickLine(
					FORMAT,
					entry({
						name: "Burger",
						nutrients: { ...zeroNutrients(), protein: 30 },
					}),
				),
			),
			"Quick add · 30 g protein",
		);
		assert.equal(
			quickLine(
				FORMAT,
				entry({ name: "Quick add", estimated: true, proteinUnknown: true }),
			),
			"Estimate · no protein figure",
		);
		assert.equal(
			quickLine(FORMAT, entry({ name: "Quick add", proteinUnknown: true })),
			"No protein figure",
		);
	});
	it("items without protein", () => {
		assert.equal(withoutProtein(1), "1 item without protein");
		assert.equal(withoutProtein(2), "2 items without protein");
	});
});

describe("Undo after delete brings the same line back", () => {
	it("calls restoreEntry with the deleted line's id, never recreates it", async () => {
		const calls: string[] = [];
		const svc = {
			restoreEntry: async (id: string) => {
				calls.push(id);
				return entry({ id });
			},
			logFood: async () => assert.fail("must not recreate"),
			quickAdd: async () => assert.fail("must not recreate"),
		} as unknown as FoodService;
		const back = await restoreEntry(
			svc,
			entry({ id: "q", foodId: null, source: "quick", proteinUnknown: true }),
		);
		assert.deepEqual(calls, ["q"]);
		assert.equal(back.id, "q");
	});
	it("a restored line sorts at its old createdAt", () => {
		const a = entry({ id: "a", createdAt: "2026-11-20T08:00:00Z" });
		const b = entry({ id: "b", createdAt: "2026-11-20T09:00:00Z" });
		const c = entry({ id: "c", createdAt: "2026-11-20T10:00:00Z" });
		assert.deepEqual(
			orderEntries([a, c, b]).map((e) => e.id),
			["a", "b", "c"],
		);
	});
	it("keeps the server order when times tie", () => {
		const t = "2026-11-20T08:00:00Z";
		assert.deepEqual(
			orderEntries([
				entry({ id: "x", createdAt: t }),
				entry({ id: "y", createdAt: t }),
			]).map((e) => e.id),
			["x", "y"],
		);
	});
});

const chicken = {
	state: "raw" as const,
	basis: "100g" as const,
	servings: [{ id: "portion", label: "1 portion (200 g)", amount: 200 }],
};

describe("the portion trap", () => {
	it("a raw food suggested by its portion starts in grams of that portion", () => {
		assert.deepEqual(
			formStart(chicken, {
				lastUse: null,
				suggestion: { quantity: 1, unit: "serving", servingId: "portion" },
			}),
			{ quantity: 200, unit: "g", servingId: null },
		);
	});
	it("keeps a portion they chose themselves, and cooked foods", () => {
		const s = { quantity: 1, unit: "serving" as const, servingId: "portion" };
		const last = {
			quantity: 1,
			unit: "serving" as const,
			servingId: "portion",
			at: "2026-11-20T12:00:00Z",
			count: 3,
		};
		assert.deepEqual(formStart(chicken, { lastUse: last, suggestion: s }), s);
		assert.deepEqual(
			formStart(
				{ ...chicken, state: "cooked" },
				{ lastUse: null, suggestion: s },
			),
			s,
		);
	});
	it("asks above 20 portions, with grams as the fix", () => {
		assert.equal(
			portionHint(FORMAT, 20, "serving", "1 portion (200 g)", "g"),
			null,
		);
		assert.equal(portionHint(FORMAT, 180, "g", null, "g"), null);
		const h = portionHint(FORMAT, 180, "serving", "1 portion (200 g)", "g");
		assert.equal(h?.text, "180 portions?");
		assert.equal(clean(h?.action ?? ""), "Use 180 g");
	});
	it("says why a line is out of range", () => {
		assert.equal(lineProblem(FORMAT, 200, 200, "g"), null);
		assert.equal(lineProblem(FORMAT, 0, 0, "g"), "Enter a quantity above 0.");
		assert.equal(
			clean(lineProblem(FORMAT, 180, 36000, "g") ?? ""),
			"Over 5,000 g in one line. Check the quantity and unit.",
		);
	});
	it("portion to g keeps the typed number when the conversion is out of range", () => {
		assert.equal(carriedQuantity(180, 36000), 180);
		assert.equal(carriedQuantity(2, 400), 400);
		assert.equal(carriedQuantity(2, null), 2);
	});
});

describe("short unit labels", () => {
	it("portion · 200 g", () => {
		assert.equal(
			clean(
				unitOptionLabel(
					FORMAT,
					{ label: "1 portion (200 g)", amount: 200 },
					"g",
				),
			),
			"portion · 200 g",
		);
		assert.equal(
			clean(
				unitOptionLabel(FORMAT, { label: "1 pot (125 g)", amount: 125 }, "g"),
			),
			"pot · 125 g",
		);
		assert.equal(servingNoun("1 slice of bread (30 g)", 3), "slices of bread");
	});
});

describe("saved meals ranked for a meal", () => {
	const meal = (
		id: string,
		over: Partial<SavedMealView> = {},
	): SavedMealView => ({
		id,
		name: id,
		defaultMeal: null,
		items: [],
		updatedAt: "2026-11-01T00:00:00Z",
		uses: 0,
		usesByMeal: {},
		lastUsedAt: null,
		lines: [],
		totals: zeroNutrients(),
		...over,
	});
	it("used ones first, then the meal's own, then the order given", () => {
		const now = new Date("2026-11-21T12:00:00Z");
		const r = savedForMeal(
			[
				meal("a"),
				meal("b", { defaultMeal: "lunch" }),
				meal("c", {
					uses: 3,
					usesByMeal: { lunch: 3 },
					lastUsedAt: "2026-11-20T12:00:00Z",
				}),
			],
			"lunch",
			now,
		);
		assert.deepEqual(
			r.map((m) => m.id),
			["c", "b", "a"],
		);
	});
});

describe("the diary stops at tomorrow", () => {
	const today = "2026-11-21";
	it("tomorrow is the last day", () => {
		assert.equal(lastLogDay(today), "2026-11-22");
	});
	it("a step up to tomorrow goes, a step past it stays put", () => {
		assert.equal(dayWithin("2026-11-22", "2026-11-21", today), "2026-11-22");
		assert.equal(dayWithin("2026-11-23", "2026-11-22", today), null);
	});
	it("a week swipe past tomorrow stops at tomorrow", () => {
		assert.equal(dayWithin("2026-11-25", "2026-11-18", today), "2026-11-22");
	});
	it("the past is open", () => {
		assert.equal(dayWithin("2026-11-01", "2026-11-08", today), "2026-11-01");
	});
});

describe("clear and move have their Undo", () => {
	it("clearing a meal keeps its ids, Undo restores exactly those", async () => {
		const calls: unknown[] = [];
		const svc = {
			clearMeal: async (q: unknown) => {
				calls.push(["clear", q]);
				return { ids: ["a", "b"] };
			},
			restoreEntries: async (ids: string[]) => {
				calls.push(["restore", ids]);
				return ids.map((id) => entry({ id }));
			},
		} as unknown as FoodService;
		const ids = await clearEntries(svc, "2026-11-20", "lunch");
		await unclearEntries(svc, ids);
		assert.deepEqual(calls, [
			["clear", { day: "2026-11-20", meal: "lunch" }],
			["restore", ["a", "b"]],
		]);
	});
	it("clearing the day sends no meal", async () => {
		let asked: unknown;
		const svc = {
			clearMeal: async (q: unknown) => {
				asked = q;
				return { ids: [] };
			},
			restoreEntries: async () => assert.fail("nothing to restore"),
		} as unknown as FoodService;
		const ids = await clearEntries(svc, "2026-11-20");
		assert.deepEqual(asked, { day: "2026-11-20" });
		assert.deepEqual(await unclearEntries(svc, ids), []);
	});
	it("Undo of a move sends back only the moved lines", async () => {
		const updates: unknown[] = [];
		const svc = {
			updateEntry: async (u: { id: string }) => {
				updates.push(u);
				return entry({ id: u.id });
			},
		} as unknown as FoodService;
		await unmoveEntries(
			svc,
			[
				entry({ id: "m1", meal: "dinner", day: "2026-11-21" }),
				entry({ id: "m2", meal: "dinner", day: "2026-11-21" }),
			],
			"2026-11-20",
			"lunch",
		);
		assert.deepEqual(updates, [
			{ id: "m1", day: "2026-11-20", meal: "lunch" },
			{ id: "m2", day: "2026-11-20", meal: "lunch" },
		]);
	});
});

describe("one day rule, one day list, one source line", () => {
	const today = "2026-11-21";
	it("a day over a year back is read only, a year back exactly is not", () => {
		assert.equal(readOnlyDay("2025-11-21", today), false);
		assert.equal(readOnlyDay("2025-11-20", today), true);
		assert.equal(readOnlyDay("2026-11-22", today), false);
	});
	it("add, edit and move offer the same days: tomorrow to six days back", () => {
		const d = logDays(today);
		assert.equal(d[0], "2026-11-22");
		assert.equal(d[1], today);
		assert.equal(d.length, 8);
		assert.equal(d[7], "2026-11-15");
	});
	it("an older line keeps its own day in the list, in date order; a refused day never shows", () => {
		const d = logDays(today, "2026-11-02");
		assert.equal(d.at(-1), "2026-11-02");
		assert.equal(d.length, 9);
		assert.equal(logDays(today, "2024-01-01").length, 8);
		assert.equal(logDays(today, today).length, 8);
	});
	it("move starts on the next meal; dinner goes to tomorrow's dinner", () => {
		assert.deepEqual(moveTarget("breakfast", today, today), {
			day: today,
			meal: "lunch",
		});
		assert.deepEqual(moveTarget("lunch", today, today), {
			day: today,
			meal: "snack",
		});
		assert.deepEqual(moveTarget("snack", today, today), {
			day: today,
			meal: "dinner",
		});
		assert.deepEqual(moveTarget("dinner", "2026-11-19", today), {
			day: "2026-11-20",
			meal: "dinner",
		});
		// tomorrow's dinner: the day after is past the diary, so the snack before it
		assert.deepEqual(moveTarget("dinner", lastLogDay(today), today), {
			day: lastLogDay(today),
			meal: "snack",
		});
	});
	it("one source line everywhere", () => {
		assert.equal(sourceLine("ciqual"), "Generic");
		assert.equal(sourceLine("ciqual", true), "Generic · in your foods");
		assert.equal(sourceLine("custom", true), "My food");
		assert.equal(sourceLine("quick"), "Quick add");
	});
	it("the brand is said once", () => {
		assert.equal(brandAfter("Skyr nature 0 %, Danone", "Danone"), null);
		assert.equal(brandAfter("Skyr nature", "Siggi’s"), "Siggi’s");
		assert.equal(brandAfter("Skyr", null), null);
	});
});

describe("packaged products start empty", () => {
	const spread = {
		state: null,
		basis: "100g" as const,
		servings: [],
		source: "off" as const,
		barcode: "5013665115717",
	};
	const per100 = {
		lastUse: null,
		suggestion: { quantity: 100, unit: "g" as const, servingId: null },
	};
	it("no portion, no history: no quantity", () => {
		assert.deepEqual(formStart(spread, per100), {
			quantity: null,
			unit: "g",
			servingId: null,
		});
	});
	it("a product with history or a portion keeps its suggestion", () => {
		const last = {
			quantity: 15,
			unit: "g" as const,
			servingId: null,
			at: "2026-11-20T08:00:00Z",
			count: 2,
		};
		const s = { quantity: 15, unit: "g" as const, servingId: null };
		assert.deepEqual(formStart(spread, { lastUse: last, suggestion: s }), s);
		const pot = { quantity: 1, unit: "serving" as const, servingId: "pot" };
		assert.deepEqual(
			formStart(
				{
					...spread,
					servings: [{ id: "pot", label: "1 pot (125 g)", amount: 125 }],
				},
				{ lastUse: null, suggestion: pot },
			),
			pot,
		);
	});
	it("a dense food they never logged starts empty too", () => {
		const oil = {
			state: null,
			basis: "100ml" as const,
			servings: [],
			source: "ciqual" as const,
			barcode: null,
			per100: { kcal: 828 },
		};
		const ml = { quantity: 100, unit: "ml" as const, servingId: null };
		assert.deepEqual(formStart(oil, { lastUse: null, suggestion: ml }), {
			quantity: null,
			unit: "ml",
			servingId: null,
		});
		// with history, its last quantity stays
		const last = {
			quantity: 10,
			unit: "ml" as const,
			servingId: null,
			at: "2026-11-20T08:00:00Z",
			count: 1,
		};
		const s = { quantity: 10, unit: "ml" as const, servingId: null };
		assert.deepEqual(formStart(oil, { lastUse: last, suggestion: s }), s);
		// rice (360 kcal) keeps its 100 g start
		assert.deepEqual(
			formStart({ ...oil, basis: "100g", per100: { kcal: 360 } }, per100),
			per100.suggestion,
		);
	});
	it("generic foods keep their 100 g start", () => {
		assert.deepEqual(
			formStart({ ...spread, source: "ciqual", barcode: null }, per100),
			per100.suggestion,
		);
	});
});

describe("the label form's kcal fix", () => {
	it("kJ typed as kcal: the converted figure", () => {
		// 1,600 typed for a food whose macros give about 382 kcal
		const v = { kcal: 1600, protein: 10, carbs: 60, fat: 11.5 };
		assert.equal(kcalFix(v), Math.round(1600 / 4.184));
	});
	it("otherwise the kcal the macros give", () => {
		const v = { kcal: 200, protein: 10, carbs: 60, fat: 11.5 };
		assert.equal(kcalFix(v), 384);
	});
	it("nothing to offer without the macros", () => {
		assert.equal(kcalFix({ kcal: 200, protein: null, carbs: 1, fat: 1 }), null);
	});
});

describe("quick adds: macros never given read as unknown, a typed 0 stays 0", () => {
	const quick = (
		n: Partial<Entry["nutrients"]>,
		flags: { proteinUnknown?: boolean; carbsFatUnknown?: boolean } = {},
	) =>
		entry({
			source: "quick",
			...flags,
			nutrients: { ...zeroNutrients(), kcal: 600, ...n },
		});
	it("kcal only: protein, carbs and fat unknown", () => {
		assert.deepEqual(
			quickUnknown(quick({}, { proteinUnknown: true, carbsFatUnknown: true })),
			{ protein: true, carbs: true, fat: true },
		);
	});
	it("kcal and protein: carbs and fat never given are unknown", () => {
		assert.deepEqual(
			quickUnknown(quick({ protein: 30 }, { carbsFatUnknown: true })),
			{ protein: false, carbs: true, fat: true },
		);
	});
	it("0 g carbs and 0 g fat typed stay 0 g", () => {
		assert.deepEqual(quickUnknown(quick({ protein: 30 })), {
			protein: false,
			carbs: false,
			fat: false,
		});
	});
	it("a fat typed with carbs at 0 keeps that 0 as typed", () => {
		assert.deepEqual(quickUnknown(quick({ protein: 30, fat: 20 })), {
			protein: false,
			carbs: false,
			fat: false,
		});
	});
	it("a food entry never has unknown macros", () => {
		assert.deepEqual(quickUnknown(entry()), {
			protein: false,
			carbs: false,
			fat: false,
		});
	});
	it("Today counts the quick adds without carbs and fat", () => {
		const day = [
			quick({}, { proteinUnknown: true, carbsFatUnknown: true }),
			quick({ protein: 30 }, { carbsFatUnknown: true }),
			quick({ protein: 30 }),
			entry(),
		];
		assert.equal(carbsFatUnknownCount(day), 2);
		assert.equal(withoutCarbsFat(2), "2 quick adds without carbs and fat");
		assert.equal(withoutCarbsFat(1), "1 quick add without carbs and fat");
	});
});

describe("editing a line says what changed, and Undo takes it back", () => {
	it("a quantity in grams: 180 → 200 g", () => {
		const b = entry({ name: "Filet de poulet", quantity: 180 });
		const a = { ...b, quantity: 200 };
		assert.equal(
			clean(editToast(FORMAT, b, a, null)),
			"Changed Filet de poulet: 180 → 200 g",
		);
	});
	it("a portion change says both sides in full", () => {
		const b = entry({ name: "Skyr", quantity: 150 });
		const a = {
			...b,
			quantity: 1,
			unit: "serving" as const,
			servingId: "pot",
			servingLabel: "1 pot",
		};
		assert.equal(
			clean(editToast(FORMAT, b, a, null)),
			"Changed Skyr: 150 g → 1 pot",
		);
	});
	it("a quick add says its kcal; a move alone says where; both together", () => {
		const b = entry({
			source: "quick",
			foodId: null,
			name: "Burger",
			nutrients: { ...zeroNutrients(), kcal: 900 },
		});
		const a = { ...b, nutrients: { ...b.nutrients, kcal: 750 } };
		assert.equal(
			clean(editToast(FORMAT, b, a, null)),
			"Changed Burger: 900 → 750 kcal",
		);
		assert.equal(editToast(FORMAT, b, b, "Moved to lunch"), "Moved to lunch");
		assert.equal(
			clean(editToast(FORMAT, b, a, "Moved to yesterday")),
			"Changed Burger: 900 → 750 kcal, moved to yesterday",
		);
	});
	it("Undo sends back only what changed; unknown macros go back to unknown", async () => {
		const sent: unknown[] = [];
		const svc = {
			updateEntry: async (i: unknown) => {
				sent.push(i);
				return entry();
			},
		} as unknown as FoodService;
		const b = entry({ quantity: 180 });
		await undoEdit(svc, b, { ...b, quantity: 200, meal: "dinner" });
		assert.deepEqual(sent[0], {
			id: "e1",
			meal: "lunch",
			quantity: 180,
			unit: "g",
			servingId: null,
		});
		const q = entry({
			source: "quick",
			foodId: null,
			name: "Burger",
			proteinUnknown: true,
			carbsFatUnknown: true,
			nutrients: { ...zeroNutrients(), kcal: 900 },
		});
		await undoEdit(svc, q, {
			...q,
			nutrients: { ...q.nutrients, kcal: 750, carbs: 60 },
		});
		assert.deepEqual(sent[1], {
			id: "e1",
			name: "Burger",
			kcal: 900,
			protein: null,
			carbs: null,
			fat: null,
		});
	});
});
