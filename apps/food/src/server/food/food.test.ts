// The food data layer on PGlite in memory, at a fixed instant, with the deterministic
// mock product source (counted, never the network) and the real Ciqual file.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { and, eq, inArray, sql } from "drizzle-orm";

import {
	entries,
	foodServings,
	foods,
	foodUsage,
	savedMeals,
} from "#/db/schema";
import { gs1CheckDigit } from "#/food/barcode";
import {
	DEFAULT_SETTINGS,
	type Food,
	type FoodService,
	type ProductSource,
	SourceUnavailable,
} from "#/food/contract";
import { createMockSource } from "#/food/sources";
import { finishNutrients } from "#/food/sources/food";
import {
	MOCK_INCOMPLETE_BARCODE,
	MOCK_NOT_FOUND_BARCODE,
	MOCK_UNAVAILABLE_BARCODE,
} from "#/food/sources/mock";

import { CIQUAL_VERSION_KEY, seedCiqual } from "./catalog.server";
import {
	pruneDeletedEntries,
	pruneDeletedFoods,
	pruneDeletedMeals,
	RESTORE_WINDOW_MS,
} from "./core.server";
import { isUnavailable } from "./errors";
import { exportResponse, logCsv, weightsCsv } from "./export.server";
import type { Db } from "./me";
import {
	keepMinutes,
	NOTIFICATIONS,
	notifyPerson,
	REMINDER_BODY,
} from "./notify.server";
import { ROBIN, ROBIN_FR } from "./robin";
import {
	appMeta,
	background,
	ciqual,
	closeDb,
	NOW,
	openDb,
	type ServiceOptions,
	serviceFor,
	TODAY,
} from "./test-kit";
import { LOG_BOUNDS, parseDay } from "./util";
import * as v from "./validate";

after(closeDb);

const BANANA = "ciqual:13005";
const RICE_RAW = "ciqual:9100";
const CHICKEN = "ciqual:36017";
const SPREAD = "5013665115717";
const PASTA = "8076800195057";
const BUNS = "5010003063518";

function countingSource(inner: ProductSource = createMockSource()) {
	const calls = { product: 0, search: 0 };
	const src: ProductSource = {
		product: (g, market) => {
			calls.product++;
			return inner.product(g, market);
		},
		search: (q, l, market) => {
			calls.search++;
			return inner.search(q, l, market);
		},
	};
	return { src, calls };
}

let db: Db;
const svcFor = (owner: string, opts?: ServiceOptions): FoodService =>
	serviceFor(db, owner, opts);
const importedCiqual = async () =>
	(
		await db.select().from(appMeta).where(eq(appMeta.key, CIQUAL_VERSION_KEY))
	)[0]?.value;

const rejectsWith = (p: Promise<unknown>, code: string) =>
	assert.rejects(p, (err: Error & { code?: string }) => {
		assert.equal(err.name, "FoodError");
		assert.equal(err.code, code);
		return true;
	});

before(async () => {
	db = await openDb();
});

describe("Ciqual import", () => {
	test("every food is in the database, once, with the version recorded", async () => {
		const [row] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(foods)
			.where(eq(foods.source, "ciqual"));
		assert.equal(row?.n, ciqual.all().length);
		assert.ok((row?.n ?? 0) > 3000);
		assert.equal(await importedCiqual(), ciqual.version);
		assert.equal(
			await seedCiqual(db, ciqual, appMeta),
			0,
			"same version: nothing to do",
		);
		const [rice] = await db.select().from(foods).where(eq(foods.id, RICE_RAW));
		assert.equal(rice?.searchText, "riz blanc cru");
		assert.equal(rice?.owner, null);
	});

	test("a new version reimports and marks foods that left as deleted", async () => {
		const all = ciqual.all();
		const fake = { version: "ciqual-test", all: () => all.slice(1) };
		assert.equal(await seedCiqual(db, fake, appMeta), all.length - 1);
		const [gone] = await db
			.select()
			.from(foods)
			.where(eq(foods.id, all[0]?.id as string));
		assert.ok(gone?.deletedAt);
		await seedCiqual(db, ciqual, appMeta);
		const [back] = await db
			.select()
			.from(foods)
			.where(eq(foods.id, all[0]?.id as string));
		assert.equal(back?.deletedAt, null);
	});
});

describe("settings and targets", () => {
	test("defaults, then a dated target version", async () => {
		const s = svcFor("t-settings");
		const d = await s.settings();
		assert.equal(d.targets.kcal, 2100);
		assert.equal(d.targets.protein, 120);
		assert.equal(d.weighMode, "raw");
		assert.equal(d.reminders.daily, false);

		const next = await s.updateSettings({
			targets: { kcal: 2200 },
			targetsFrom: "2026-11-20",
		});
		assert.equal(next.targets.kcal, 2200);
		assert.equal(
			next.targets.protein,
			120,
			"untouched fields keep their value",
		);
		assert.equal(next.targetVersions.length, 2);
		assert.equal(
			(await s.day("2026-11-19")).targets.kcal,
			2100,
			"a past day keeps its target",
		);
		assert.equal((await s.day("2026-11-20")).targets.kcal, 2200);

		// no date: from today (where they are)
		const t = await s.updateSettings({ targets: { protein: 110 } });
		assert.equal(t.targetVersions.at(-1)?.from, TODAY);
		assert.equal((await s.day(TODAY)).targets.protein, 110);
		assert.equal((await s.day("2026-11-20")).targets.protein, 120);

		const track = await s.updateSettings({
			trackOnly: true,
			reminders: { daily: true },
		});
		assert.equal(track.trackOnly, true);
		assert.equal(track.reminders.time, "21:00");
		const day = await s.day(TODAY);
		assert.equal(day.trackOnly, true);
		assert.equal(day.left.kcal, null);

		await rejectsWith(
			s.updateSettings({ reminders: { time: "25:00" } }),
			"invalid",
		);
		await rejectsWith(s.updateSettings({ targets: { kcal: 500 } }), "invalid");
	});
});

describe("logging", () => {
	test("logFood: snapshot, nutrients, usage; bad input refused", async () => {
		const s = svcFor("t-log");
		const e = await s.logFood({
			day: TODAY,
			meal: "breakfast",
			foodId: BANANA,
			quantity: 120,
			unit: "g",
		});
		assert.equal(e.name, "Banane, chair sans peau, crue");
		assert.equal(e.source, "ciqual");
		assert.equal(e.state, "raw");
		assert.equal(e.amount, 120);
		assert.ok(Math.abs(e.nutrients.kcal - 87.6 * 1.2) < 0.01);

		const detail = await s.food(BANANA);
		assert.deepEqual(
			{
				q: detail.lastUse?.quantity,
				u: detail.lastUse?.unit,
				n: detail.lastUse?.count,
			},
			{ q: 120, u: "g", n: 1 },
		);
		assert.deepEqual(detail.suggestion, {
			quantity: 120,
			unit: "g",
			servingId: null,
		});

		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: BANANA,
				quantity: 0,
				unit: "g",
			}),
			"invalid",
		);
		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: BANANA,
				quantity: 100,
				unit: "ml",
			}),
			"invalid",
		);
		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: BANANA,
				quantity: 1,
				unit: "serving",
				servingId: "nope",
			}),
			"invalid",
		);
		await rejectsWith(
			s.logFood({
				day: "2026-13-01",
				meal: "lunch",
				foodId: BANANA,
				quantity: 1,
				unit: "g",
			}),
			"invalid",
		);
		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "brunch" as never,
				foodId: BANANA,
				quantity: 1,
				unit: "g",
			}),
			"invalid",
		);
		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: "ciqual:0",
				quantity: 1,
				unit: "g",
			}),
			"not_found",
		);
		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: BANANA,
				quantity: 9000,
				unit: "g",
			}),
			"invalid",
		);
	});

	test("house units: setServings, then log by portion", async () => {
		const s = svcFor("t-units");
		const d = await s.setServings({
			foodId: BANANA,
			servings: [{ id: "piece", label: "1 banana (90 g)", amount: 90 }],
			defaultServingId: "piece",
		});
		assert.equal(d.food.defaultServingId, "piece");
		assert.deepEqual(d.suggestion, {
			quantity: 1,
			unit: "serving",
			servingId: "piece",
		});
		const e = await s.logFood({
			day: TODAY,
			meal: "snack",
			foodId: BANANA,
			quantity: 2,
			unit: "serving",
			servingId: "piece",
		});
		assert.equal(e.amount, 180);
		assert.equal(e.servingLabel, "1 banana (90 g)");
		// another owner does not see their units
		const other = await svcFor("t-units-other").food(BANANA);
		assert.equal(other.food.servings.length, 0);
		await rejectsWith(
			s.setServings({
				foodId: BANANA,
				servings: [],
				defaultServingId: "piece",
			}),
			"invalid",
		);
	});

	test("quick add and its edit", async () => {
		const s = svcFor("t-quick");
		const e = await s.quickAdd({
			day: TODAY,
			meal: "dinner",
			name: "Restaurant burger",
			kcal: 900,
			protein: 40,
			estimated: true,
		});
		assert.equal(e.source, "quick");
		assert.equal(e.foodId, null);
		assert.equal(e.estimated, true);
		assert.equal(e.nutrients.carbs, 0);
		const u = await s.updateEntry({
			id: e.id,
			kcal: 950,
			meal: "lunch",
			name: "Burger",
		});
		assert.equal(u.nutrients.kcal, 950);
		assert.equal(u.nutrients.protein, 40);
		assert.equal(u.meal, "lunch");
		assert.equal(u.name, "Burger");
		const day = await s.day(TODAY);
		assert.equal(day.totals.kcal, 950);
	});

	test("updateEntry rescales the snapshot; editing the food never rewrites history", async () => {
		const s = svcFor("t-snapshot");
		const food = await s.saveFood({
			name: "Granola maison",
			basis: "100g",
			per100: { kcal: 450, protein: 10, carbs: 60, fat: 18 },
			servings: [{ id: "bowl", label: "1 bowl (50 g)", amount: 50 }],
		});
		assert.equal(food.source, "custom");
		assert.equal(food.energyCheck, "ok");
		const e = await s.logFood({
			day: TODAY,
			meal: "breakfast",
			foodId: food.id,
			quantity: 50,
			unit: "g",
		});
		assert.equal(e.nutrients.kcal, 225);

		await s.saveFood({
			id: food.id,
			name: "Granola maison v2",
			basis: "100g",
			per100: { kcal: 500, protein: 12, carbs: 60, fat: 22 },
			servings: [{ id: "bowl", label: "1 bowl (50 g)", amount: 50 }],
		});
		const [kept] = (await s.day(TODAY)).meals[0]?.entries ?? [];
		assert.equal(kept?.name, "Granola maison");
		assert.equal(kept?.nutrients.kcal, 225);

		const u = await s.updateEntry({ id: e.id, quantity: 100 });
		assert.equal(
			u.nutrients.kcal,
			450,
			"scaled from the line's own values, not the edited food",
		);
		const byBowl = await s.updateEntry({
			id: e.id,
			quantity: 2,
			unit: "serving",
			servingId: "bowl",
		});
		assert.equal(byBowl.amount, 100);
		assert.equal(byBowl.servingLabel, "1 bowl (50 g)");
		assert.equal(byBowl.nutrients.kcal, 450);
		const moved = await s.updateEntry({
			id: e.id,
			day: "2026-11-20",
			meal: "snack",
		});
		assert.equal(moved.day, "2026-11-20");

		await s.deleteFood(food.id);
		await rejectsWith(s.food(food.id), "not_found");
		assert.equal(
			(await s.day("2026-11-20")).entryCount,
			1,
			"the line stays after the food is deleted",
		);
		await rejectsWith(s.deleteFood(BANANA), "invalid");
	});

	test("label checks refuse impossible values", async () => {
		const s = svcFor("t-label");
		await rejectsWith(
			s.saveFood({
				name: "x",
				basis: "100g",
				per100: { kcal: 950, protein: 0, carbs: 0, fat: 100 },
			}),
			"invalid",
		);
		await rejectsWith(
			s.saveFood({
				name: "x",
				basis: "100g",
				per100: { kcal: 400, protein: 50, carbs: 50, fat: 20 },
			}),
			"invalid",
		);
		const mismatch = await s.saveFood({
			name: "Wrong label",
			basis: "100g",
			per100: { kcal: 100, protein: 20, carbs: 20, fat: 10 },
		});
		assert.equal(
			mismatch.energyCheck,
			"mismatch",
			"flagged, never corrected silently",
		);
	});

	test("deleteEntry, day marks and status", async () => {
		const s = svcFor("t-day");
		const a = await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		let day = await s.day(TODAY);
		assert.equal(day.status, "partial");
		assert.equal(day.entryCount, 1);
		day = await s.markDay({ day: TODAY, complete: true });
		assert.equal(day.status, "complete");
		assert.equal(day.markedComplete, true);
		day = await s.markDay({ day: TODAY, complete: false });
		assert.equal(day.markedComplete, false);

		await s.deleteEntry(a.id);
		assert.equal((await s.day(TODAY)).entryCount, 0);
		const [usage] = await db
			.select()
			.from(foodUsage)
			.where(and(eq(foodUsage.owner, "t-day"), eq(foodUsage.foodId, CHICKEN)));
		assert.equal(usage, undefined, "usage follows the entries");
		await rejectsWith(s.deleteEntry(a.id), "not_found");
	});

	test("copyMeal copies the lines as one batch, deleteBatch undoes it", async () => {
		const s = svcFor("t-copy");
		await s.logFood({
			day: "2026-11-20",
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		await s.logFood({
			day: "2026-11-20",
			meal: "lunch",
			foodId: RICE_RAW,
			quantity: 90,
			unit: "g",
		});
		const day = await s.day(TODAY);
		assert.deepEqual(day.copyableFromYesterday, ["lunch"]);

		const copied = await s.copyMeal({
			fromDay: "2026-11-20",
			fromMeal: "lunch",
			toDay: TODAY,
			toMeal: "dinner",
		});
		assert.equal(copied.length, 2);
		assert.ok(copied[0]?.batchId);
		assert.equal(copied[0]?.batchId, copied[1]?.batchId);
		const after = await s.day(TODAY);
		assert.equal(
			after.meals.find((m) => m.meal === "dinner")?.entries.length,
			2,
		);
		assert.equal(
			after.meals.find((m) => m.meal === "dinner")?.entries[0]?.name,
			"Poulet, filet sans peau cru",
			"order kept",
		);

		await s.deleteBatch(copied[0]?.batchId as string);
		assert.equal((await s.day(TODAY)).entryCount, 0);
		assert.equal(
			(await s.day("2026-11-20")).entryCount,
			2,
			"the source meal stays",
		);
		await rejectsWith(
			s.copyMeal({
				fromDay: TODAY,
				fromMeal: "snack",
				toDay: TODAY,
				toMeal: "dinner",
			}),
			"not_found",
		);
	});

	test("saved meals: save, view, log scaled, undo as a batch, delete", async () => {
		const s = svcFor("t-meals");
		const m = await s.saveMeal({
			name: "Poulet riz",
			defaultMeal: "lunch",
			items: [
				{ foodId: CHICKEN, quantity: 200, unit: "g", servingId: null },
				{ foodId: RICE_RAW, quantity: 90, unit: "g", servingId: null },
			],
		});
		assert.equal(m.lines.length, 2);
		assert.ok(Math.abs(m.totals.kcal - (220 + 315)) < 0.01);
		assert.equal((await s.savedMeal(m.id)).name, "Poulet riz");

		const logged = await s.logSavedMeal({
			savedMealId: m.id,
			day: TODAY,
			meal: "lunch",
			scale: 0.5,
		});
		assert.equal(logged.length, 2);
		assert.equal(logged[0]?.savedMealId, m.id);
		assert.equal(logged[0]?.amount, 100);
		assert.ok(Math.abs((await s.day(TODAY)).totals.kcal - 267.5) < 0.01);

		await s.deleteBatch(logged[0]?.batchId as string);
		assert.equal((await s.day(TODAY)).entryCount, 0);

		const edited = await s.saveMeal({
			id: m.id,
			name: "Poulet riz, plus d'huile",
			items: [
				...m.items,
				{ foodId: "ciqual:17270", quantity: 13.5, unit: "g", servingId: null },
			],
		});
		assert.equal(edited.lines.length, 3);
		assert.equal((await s.foods()).savedMeals.length, 1);
		await rejectsWith(
			s.saveMeal({
				name: "bad",
				items: [
					{ foodId: CHICKEN, quantity: 1, unit: "serving", servingId: "x" },
				],
			}),
			"invalid",
		);
		await s.deleteMeal(m.id);
		await rejectsWith(s.savedMeal(m.id), "not_found");
	});

	test("recents and frequent come from their own entries, by meal", async () => {
		const s = svcFor("t-recents");
		await s.logFood({
			day: TODAY,
			meal: "breakfast",
			foodId: BANANA,
			quantity: 90,
			unit: "g",
		});
		await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		await s.logFood({
			day: "2026-11-20",
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 250,
			unit: "g",
		});
		const lunch = await s.recents({ meal: "lunch" });
		assert.equal(lunch[0]?.id, CHICKEN);
		assert.equal(lunch[0]?.origin, "recent");
		const breakfast = await s.recents({ meal: "breakfast" });
		assert.equal(breakfast[0]?.id, BANANA);
		assert.equal(breakfast[0]?.lastUse?.quantity, 90);
		const f = await s.foods();
		assert.equal(f.frequent[0]?.id, CHICKEN);
	});

	test("weights and the progress view", async () => {
		const s = svcFor("t-weight");
		const w = await s.logWeight({ day: TODAY, kg: 64.4 });
		assert.equal(w.kg, 64.4);
		await s.logWeight({ day: TODAY, kg: 64.2 });
		assert.equal((await s.day(TODAY)).weight?.kg, 64.2);
		await s.logWeight({ day: "2026-11-18", kg: 65 });
		await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		const p = await s.progress({ days: 7 });
		assert.equal(p.points.length, 7);
		assert.equal(p.range.to, TODAY);
		assert.equal(p.points.at(-1)?.kcal, 220);
		await s.deleteWeight(TODAY);
		assert.equal((await s.day(TODAY)).weight, null);
		await rejectsWith(s.deleteWeight(TODAY), "not_found");
		await rejectsWith(s.logWeight({ day: TODAY, kg: 5 }), "invalid");
	});
});

describe("barcode lookup and the product cache", () => {
	test("first scan reads the source and caches; the second never leaves the server", async () => {
		const { src, calls } = countingSource();
		const s = svcFor("t-scan", { products: src });
		const first = await s.lookupBarcode(SPREAD);
		assert.equal(first.status, "found");
		assert.equal(calls.product, 1);
		const [row] = await db
			.select()
			.from(foods)
			.where(eq(foods.id, `off:${SPREAD}`));
		assert.equal(row?.owner, null);
		assert.ok(row?.fetchedAt);

		const again = await s.lookupBarcode(SPREAD);
		assert.equal(again.status, "found");
		assert.equal(calls.product, 1, "served from the cache");
		// another owner reads the same cache
		const { src: src2, calls: calls2 } = countingSource();
		assert.equal(
			(await svcFor("t-scan-2", { products: src2 }).lookupBarcode(SPREAD))
				.status,
			"found",
		);
		assert.equal(calls2.product, 0);

		// the last use rides along
		await s.logFood({
			day: TODAY,
			meal: "snack",
			foodId: `off:${SPREAD}`,
			quantity: 15,
			unit: "g",
		});
		const third = await s.lookupBarcode(SPREAD);
		assert.equal(third.status === "found" && third.lastUse?.quantity, 15);
	});

	test("invalid, store codes, not found, unavailable, incomplete", async () => {
		const { src, calls } = countingSource();
		const s = svcFor("t-scan-cases", { products: src });
		assert.equal((await s.lookupBarcode("5013665115718")).status, "invalid");
		assert.equal((await s.lookupBarcode("hello")).status, "invalid");
		const body = "201234567890";
		assert.equal(
			(await s.lookupBarcode(`${body}${gs1CheckDigit(body)}`)).status,
			"store_code",
		);
		assert.equal(
			(await s.lookupBarcode(MOCK_NOT_FOUND_BARCODE)).status,
			"not_found",
		);
		assert.equal(
			(await s.lookupBarcode(MOCK_UNAVAILABLE_BARCODE)).status,
			"unavailable",
		);
		const inc = await s.lookupBarcode(MOCK_INCOMPLETE_BARCODE);
		assert.equal(inc.status, "incomplete");
		assert.equal(calls.product, 3, "invalid codes never reach the source");
		// an incomplete product cannot be logged
		await rejectsWith(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: `off:${MOCK_INCOMPLETE_BARCODE}`,
				quantity: 100,
				unit: "g",
			}),
			"incomplete",
		);
	});

	test("a search never replaces what a scan gave with less", async () => {
		const real = createMockSource();
		// a hit as thin as the search gives them: no portion, no picture, no salt, then a macro missing too
		for (const [code, words, whole] of [
			["5000295141612", "cathedral city mature", true],
			["50184385", "marmite", false],
		] as const) {
			const { src, calls } = countingSource({
				product: (gtin) => real.product(gtin),
				search: async (q, limit) =>
					(await real.search(q, limit)).map((f) => ({
						...f,
						brand: null,
						imageUrl: null,
						per100: {
							...f.per100,
							fiber: null,
							salt: null,
							...(whole ? {} : { protein: 0 }),
						},
						servings: [],
						defaultServingId: null,
						complete: whole,
						energyCheck: whole ? f.energyCheck : ("unknown" as const),
					})),
			});
			const s = svcFor("t-scan-then-search", { products: src });
			const scan = await s.lookupBarcode(code);
			assert.equal(scan.status, "found");
			const before = scan.status === "found" ? scan.food : null;
			await s.search({ query: words, remote: true });
			assert.equal(calls.search, 1);
			const after = await s.lookupBarcode(code);
			assert.equal(after.status, "found", code);
			assert.deepEqual(after.status === "found" && after.food, before);
		}
	});

	test("a product with values that cannot be true is said and never logged", async () => {
		const real = createMockSource();
		const pasta = (await real.product(PASTA)) as Food;
		const code = "3000000000038";
		const { src } = countingSource({
			product: async () => ({
				...pasta,
				...finishNutrients({
					...pasta.per100,
					kcal: 2000,
				}),
				id: `off:${code}`,
				barcode: code,
			}),
			search: async () => [],
		});
		const s = svcFor("t-impossible", { products: src });
		const scan = await s.lookupBarcode(code);
		assert.equal(scan.status, "incomplete");
		await assert.rejects(
			s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: `off:${code}`,
				quantity: 100,
				unit: "g",
			}),
			/are not possible\. Type them from the label first/,
		);
		assert.equal((await s.day(TODAY)).totals.kcal, 0);
	});

	test("their corrected copy wins the next scan and hides the product in search", async () => {
		const s = svcFor("t-scan-mine");
		await s.lookupBarcode(PASTA);
		const mine = await s.saveFood({
			baseFoodId: `off:${PASTA}`,
			name: "Spaghetti (my pack)",
			brand: "Barilla",
			basis: "100g",
			per100: { kcal: 351, protein: 12, carbs: 71, fat: 1.5 },
			state: "dry",
		});
		assert.equal(mine.barcode, PASTA);
		const scan = await s.lookupBarcode(PASTA);
		assert.equal(scan.status === "found" && scan.food.id, mine.id);
		const hits = await s.search({ query: "spaghetti barilla", remote: "auto" });
		assert.ok(hits.some((h) => h.id === mine.id && h.origin === "mine"));
		assert.ok(!hits.some((h) => h.id === `off:${PASTA}`));
		// someone else still gets the product
		const other = await svcFor("t-scan-mine-other").lookupBarcode(PASTA);
		assert.equal(other.status === "found" && other.food.id, `off:${PASTA}`);
	});

	test("a product older than 30 days is refreshed in the background on read", async () => {
		const { src, calls } = countingSource();
		const s = svcFor("t-refresh", { products: src });
		await s.lookupBarcode(PASTA);
		await db
			.update(foods)
			.set({ fetchedAt: new Date(NOW.getTime() - 31 * 86_400_000) })
			.where(eq(foods.id, `off:${PASTA}`));
		const before = calls.product;
		const r = await s.lookupBarcode(PASTA);
		assert.equal(r.status, "found", "answers from the cache at once");
		await Promise.all(background.splice(0));
		assert.equal(calls.product, before + 1);
		const [row] = await db
			.select()
			.from(foods)
			.where(eq(foods.id, `off:${PASTA}`));
		assert.ok((row?.fetchedAt?.getTime() ?? 0) >= NOW.getTime());
	});
});

describe("search", () => {
	test("local first, raw before cooked when they weigh raw", async () => {
		const s = svcFor("t-search");
		const hits = await s.search({ query: "riz blanc", remote: "auto" });
		assert.equal(hits[0]?.id, RICE_RAW);
		assert.equal(hits[0]?.origin, "ciqual");
		assert.equal(hits[0]?.state, "dry");
		const cookedIdx = hits.findIndex((h) => h.state === "cooked");
		assert.ok(cookedIdx > 0);

		await s.updateSettings({ weighMode: "cooked" });
		const cooked = await s.search({ query: "riz blanc", remote: "auto" });
		assert.equal(cooked[0]?.state, "cooked");
	});

	test("accents and case do not matter; used foods rank as recent", async () => {
		const s = svcFor("t-search-2");
		await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: "ciqual:26043",
			quantity: 300,
			unit: "g",
		});
		const hits = await s.search({ query: "CABILLAUD", remote: "auto" });
		assert.equal(hits[0]?.id, "ciqual:26043");
		assert.equal(hits[0]?.origin, "recent");
		assert.equal(hits[0]?.lastUse?.quantity, 300);
		assert.ok(
			(await s.search({ query: "pâtes sèches", remote: "auto" })).length > 0,
		);
		assert.deepEqual(await s.search({ query: "  ", remote: "auto" }), []);
	});

	test("few local hits: the source too, cached 24 h per query, merged without duplicates", async () => {
		const { src, calls } = countingSource();
		const s = svcFor("t-search-remote", { products: src });
		const hits = await s.search({ query: "burger buns", remote: "auto" });
		assert.equal(calls.search, 1);
		const remote = hits.filter((h) => h.origin === "off_remote");
		assert.ok(remote.some((h) => h.id === `off:${BUNS}`));
		assert.equal(new Set(hits.map((h) => h.id)).size, hits.length);

		await s.search({ query: "Burger  BUNS", remote: "auto" });
		assert.equal(
			calls.search,
			1,
			"same normalised query within 24 h: no new call",
		);
		// now in the cache, it is found locally
		const local = await s.search({ query: "buns", remote: "auto" });
		assert.ok(
			local.some((h) => h.id === `off:${BUNS}` && h.origin === "off_cache"),
		);

		const asked = calls.search;
		const later = svcFor("t-search-remote", {
			products: src,
			now: () => new Date(NOW.getTime() + 25 * 3600_000),
		});
		await later.search({ query: "burger buns", remote: true });
		assert.equal(
			calls.search,
			asked + 1,
			"after 24 h the query is asked again",
		);
	});

	test("the source down: automatic search falls back to local, an explicit one says so", async () => {
		const down: ProductSource = {
			product: async () => {
				throw new SourceUnavailable("down");
			},
			search: async () => {
				throw new SourceUnavailable("down");
			},
		};
		const s = svcFor("t-search-down", { products: down });
		const hits = await s.search({ query: "xyzzy plugh", remote: "auto" });
		assert.deepEqual(hits, []);
		await rejectsWith(s.search({ query: "riz", remote: true }), "unavailable");
	});
});

describe("owners are isolated", () => {
	test("A never sees B's entries, custom foods, meals, weights or settings", async () => {
		const a = svcFor("iso-a");
		const b = svcFor("iso-b");
		const food = await a.saveFood({
			name: "Recette secrète",
			basis: "100g",
			per100: { kcal: 200, protein: 10, carbs: 20, fat: 9 },
			barcode: "5013665115717",
		});
		const e = await a.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: food.id,
			quantity: 100,
			unit: "g",
		});
		const meal = await a.saveMeal({
			name: "A meal",
			items: [{ foodId: food.id, quantity: 100, unit: "g", servingId: null }],
		});
		await a.logWeight({ day: TODAY, kg: 66 });
		await a.updateSettings({ trackOnly: true });

		assert.equal((await b.day(TODAY)).entryCount, 0);
		assert.equal((await b.day(TODAY)).weight, null);
		assert.equal((await b.settings()).trackOnly, false);
		await rejectsWith(b.food(food.id), "not_found");
		await rejectsWith(
			b.logFood({
				day: TODAY,
				meal: "lunch",
				foodId: food.id,
				quantity: 1,
				unit: "g",
			}),
			"not_found",
		);
		await rejectsWith(b.savedMeal(meal.id), "not_found");
		await rejectsWith(b.deleteEntry(e.id), "not_found");
		await rejectsWith(b.updateEntry({ id: e.id, quantity: 1 }), "not_found");
		await rejectsWith(b.deleteMeal(meal.id), "not_found");
		await rejectsWith(b.deleteFood(food.id), "not_found");
		assert.equal(
			(await b.search({ query: "recette secrete", remote: "auto" })).length,
			0,
		);
		const scan = await b.lookupBarcode("5013665115717");
		assert.ok(scan.status !== "found" || scan.food.id !== food.id);
		assert.equal((await b.foods()).mine.length, 0);
		assert.equal((await a.day(TODAY)).entryCount, 1);
	});
});

describe("notifications", () => {
	const at = (iso: string) => () => new Date(iso);

	/** One pass for `owner` at `iso`, and what it sent. The one a day is the frame's rule, not looked at here. */
	async function pass(
		owner: string,
		iso: string,
		allowed: (kind: string) => boolean = () => true,
	) {
		const now = at(iso);
		const sent: { kind: string; body: string; keep: number | undefined }[] = [];
		const kind = await notifyPerson(
			{ db, owner, timeZone: ROBIN.timeZone },
			{
				now,
				service: svcFor(owner, { now }),
				wants: async (_owner, kind) => allowed(kind),
				send: async (_owner, kind, message, opts) => {
					sent.push({ kind, body: message.body, keep: opts?.keepMinutes });
					return 1;
				},
			},
		);
		assert.deepEqual(
			sent.map((s) => s.kind),
			kind ? [kind] : [],
		);
		return { kind, sent: sent[0] };
	}

	test("nothing is sent to someone who turned nothing on", () => {
		const summary = NOTIFICATIONS.find((n) => n.id === "weekly_review");
		assert.equal(summary?.defaultOn, false);
		assert.equal(DEFAULT_SETTINGS.reminders.daily, false);
		// a kind added later says its choice here too
		assert.deepEqual(NOTIFICATIONS.map((n) => n.id).sort(), [
			"daily_reminder",
			"weekly_review",
		]);
	});

	test("the evening reminder: only when on, at its time, with nothing since 15:00", async () => {
		const owner = "n-reminder";
		const nine = "2026-11-20T20:05:00Z"; // Friday, 21:05 where they are
		assert.equal((await pass(owner, nine)).kind, null, "off by default");
		await svcFor(owner).updateSettings({
			reminders: { daily: true, time: "21:00" },
		});
		assert.equal(
			(await pass(owner, "2026-11-20T18:00:00Z")).kind,
			null,
			"before its time",
		);
		// a lunch logged at 12:30 does not count
		await svcFor(owner, { now: at("2026-11-20T11:30:00Z") }).logFood({
			day: "2026-11-20",
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		const r = await pass(owner, nine);
		assert.equal(r.kind, "daily_reminder");
		assert.equal(r.sent?.body, REMINDER_BODY);
		assert.equal(r.sent?.keep, 120, "gone after 2 h if undelivered");
		assert.equal(
			(await pass(owner, nine, () => false)).kind,
			null,
			"turned off in the account",
		);

		// another day: a snack at 16:00 means they are logging, no reminder
		await svcFor(owner, { now: at("2026-11-21T15:00:00Z") }).logFood({
			day: "2026-11-21",
			meal: "snack",
			foodId: BANANA,
			quantity: 90,
			unit: "g",
		});
		assert.equal((await pass(owner, "2026-11-21T20:05:00Z")).kind, null);
	});

	test("the Sunday summary at 19:00 with the week's sentence", async () => {
		const owner = "n-weekly";
		const sunday = "2026-11-22T18:10:00Z"; // 19:10 where they are
		assert.equal(
			(await pass(owner, sunday)).kind,
			null,
			"nothing logged this week",
		);
		await svcFor(owner).logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		const r = await pass(owner, sunday);
		assert.equal(r.kind, "weekly_review");
		assert.equal(r.sent?.keep, 180);
		assert.ok((r.sent?.body ?? "").length > 0);
		assert.equal((await pass(owner, "2026-11-21T18:10:00Z")).kind, null);
	});

	test("on Sunday an afternoon reminder steps aside for the weekly summary", async () => {
		const owner = "n-sunday";
		const s = svcFor(owner);
		await s.updateSettings({ reminders: { daily: true, time: "16:00" } });
		await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		// 16:05 where they are: the week has a log, the summary is due at 19:00
		const afternoon = "2026-11-22T15:05:00Z";
		assert.equal((await pass(owner, afternoon)).kind, null);
		assert.equal(
			(await pass(owner, "2026-11-22T18:05:00Z")).kind,
			"weekly_review",
		);
		// without the summary, the reminder goes as any other day
		assert.equal(
			(await pass(owner, afternoon, (kind) => kind !== "weekly_review")).kind,
			"daily_reminder",
		);
	});

	test("a notification never outlives the day it is about", () => {
		assert.equal(keepMinutes("daily_reminder", 23 * 60 + 30), 30);
		assert.equal(keepMinutes("daily_reminder", 21 * 60 + 5), 120);
		assert.equal(keepMinutes("weekly_review", 21 * 60 + 30), 150);
		assert.equal(keepMinutes("weekly_review", 19 * 60 + 10), 180);
	});
});

describe("the source asked, other people's rows, quick adds", () => {
	test("remote false never asks the source; auto asks it only on thin local hits", async () => {
		const { src, calls } = countingSource();
		const s = svcFor("remote", { products: src });
		const none = await s.search({ query: "zzqx warburtons", remote: false });
		assert.equal(calls.search, 0, "remote false: never the source");
		assert.ok(none.every((h) => h.origin !== "off_remote"));
		await s.search({ query: "riz", remote: "auto" });
		assert.equal(calls.search, 0, "plenty of local hits: no call");
		await s.search({ query: "hovis buns", remote: "auto" });
		assert.equal(calls.search, 1, "auto and thin: asked once");
	});

	test("isUnavailable covers the source error and its FoodError", () => {
		assert.equal(isUnavailable(new SourceUnavailable("down")), true);
		const copy = Object.assign(new Error("x"), { name: "SourceUnavailable" });
		assert.equal(isUnavailable(copy), true);
		const fe = Object.assign(new Error("Open Food Facts is not answering."), {
			name: "FoodError",
			code: "unavailable",
		});
		assert.equal(isUnavailable(fe), true);
		assert.equal(isUnavailable(new Error("boom")), false);
	});

	test("a reminder before 15:00 is refused", async () => {
		const s = svcFor("reminder");
		await assert.rejects(
			s.updateSettings({ reminders: { daily: true, time: "12:30" } }),
			(err: Error) => err.message === "Pick a time after 15:00.",
		);
		const ok = await s.updateSettings({
			reminders: { daily: true, time: "15:00" },
		});
		assert.equal(ok.reminders.time, "15:00");
		// another patch keeps working whatever the stored time
		await s.updateSettings({ trackOnly: true });
	});

	test("two imports of a new Ciqual version at once write it once", async () => {
		const all = ciqual.all();
		const fake = { version: "ciqual-race", all: () => all };
		const [x, y] = await Promise.all([
			seedCiqual(db, fake, appMeta),
			seedCiqual(db, fake, appMeta),
		]);
		assert.equal(Math.min(x, y), 0);
		assert.equal(Math.max(x, y), all.length);
		assert.equal(await importedCiqual(), "ciqual-race");
		await seedCiqual(db, ciqual, appMeta);
		assert.equal(await importedCiqual(), ciqual.version);
	});

	test("B cannot change A's food, meal, house units or batch", async () => {
		const a = svcFor("hijack-a");
		const b = svcFor("hijack-b");
		const food = await a.saveFood({
			name: "Granola maison",
			basis: "100g",
			per100: { kcal: 450, protein: 10, carbs: 60, fat: 18 },
		});
		const meal = await a.saveMeal({
			name: "A's breakfast",
			items: [{ foodId: food.id, quantity: 50, unit: "g", servingId: null }],
		});
		const [line] = await a.logSavedMeal({
			savedMealId: meal.id,
			day: TODAY,
			meal: "breakfast",
		});
		await rejectsWith(
			b.saveFood({
				id: food.id,
				name: "Hijacked",
				basis: "100g",
				per100: { kcal: 1, protein: 0, carbs: 0, fat: 0 },
			}),
			"not_found",
		);
		await rejectsWith(
			b.saveMeal({
				id: meal.id,
				name: "Hijacked",
				items: [{ foodId: BANANA, quantity: 90, unit: "g", servingId: null }],
			}),
			"not_found",
		);
		await rejectsWith(
			b.setServings({
				foodId: food.id,
				servings: [{ id: "x", label: "1 x (10 g)", amount: 10 }],
			}),
			"not_found",
		);
		await rejectsWith(b.deleteBatch(line?.batchId as string), "not_found");
		// nothing of A's moved
		assert.equal((await a.food(food.id)).food.name, "Granola maison");
		assert.equal((await a.food(food.id)).food.servings.length, 0);
		assert.equal((await a.savedMeal(meal.id)).name, "A's breakfast");
		assert.equal((await a.day(TODAY)).entryCount, 1);
		// and a Ciqual food stays read only for both
		await rejectsWith(
			b.saveFood({
				id: BANANA,
				name: "Banane",
				basis: "100g",
				per100: { kcal: 1, protein: 0, carbs: 0, fat: 0 },
			}),
			"invalid",
		);
	});

	test("progress over 7 days still loads the 21 days the target check needs; a marked day counts", async () => {
		const owner = "m7";
		const s = svcFor(owner);
		// 21 days up to yesterday: breakfast and dinner, about 2,400 kcal; a weigh-in every other day
		for (let i = 21; i >= 1; i--) {
			const day = addDaysTest(TODAY, -i);
			await s.logFood({
				day,
				meal: "breakfast",
				foodId: RICE_RAW,
				quantity: 300,
				unit: "g",
			});
			await s.logFood({
				day,
				meal: "dinner",
				foodId: RICE_RAW,
				quantity: 380,
				unit: "g",
			});
			if (i % 2 === 1) await s.logWeight({ day, kg: 65 - (21 - i) * 0.03 });
		}
		const p = await s.progress({ days: 7, to: addDaysTest(TODAY, -1) });
		assert.equal(p.points.length, 7);
		assert.equal(p.targetCheck.ready, true, p.targetCheck.message);
		assert.ok(p.targetCheck.maintenanceKcal !== null);

		// a day with one small line only counts once marked complete by hand
		const lone = addDaysTest(TODAY, -30);
		await s.logFood({
			day: lone,
			meal: "lunch",
			foodId: BANANA,
			quantity: 90,
			unit: "g",
		});
		const before = await s.progress({ days: 7, to: lone });
		assert.equal(before.points.at(-1)?.status, "partial");
		await s.markDay({ day: lone, complete: true });
		const after = await s.progress({ days: 7, to: lone });
		assert.equal(after.points.at(-1)?.status, "complete");
	});

	test("saved meal and copy lines rank below their own picks in the meal's recents, and count in frequent and last use", async () => {
		const s = svcFor("recents");
		const meal = await s.saveMeal({
			name: "Snack plate",
			items: [
				{ foodId: "ciqual:17270", quantity: 5, unit: "g", servingId: null },
				{ foodId: "ciqual:20034", quantity: 50, unit: "g", servingId: null },
			],
		});
		await s.logSavedMeal({ savedMealId: meal.id, day: TODAY, meal: "snack" });
		await s.logFood({
			day: TODAY,
			meal: "snack",
			foodId: BANANA,
			quantity: 90,
			unit: "g",
		});
		await s.copyMeal({
			fromDay: TODAY,
			fromMeal: "snack",
			toDay: "2026-11-20",
			toMeal: "snack",
		});
		const snack = await s.recents({ meal: "snack" });
		assert.equal(snack[0]?.id, BANANA, "what they picked themselves first");
		assert.deepEqual(
			snack
				.slice(1)
				.map((h) => h.id)
				.sort(),
			["ciqual:17270", "ciqual:20034"],
			"the saved meal's lines after, at half weight",
		);
		const f = await s.foods();
		// a food of their saved meal is one of "their foods", so frequents do not repeat it
		assert.ok(f.mine.some((h) => h.id === "ciqual:17270"));
		assert.ok(f.frequent.some((h) => h.id === BANANA));
		assert.ok(!f.frequent.some((h) => h.id === "ciqual:17270"));
		const oil = await s.food("ciqual:17270");
		assert.equal(oil.lastUse?.quantity, 5);
	});

	test("a quick add without protein is stored as such and counted by the day", async () => {
		const s = svcFor("quick");
		const e = await s.quickAdd({
			day: TODAY,
			meal: "dinner",
			kcal: 900,
			name: "Burger",
		});
		assert.equal(e.proteinUnknown, true);
		const withP = await s.quickAdd({
			day: TODAY,
			meal: "lunch",
			kcal: 300,
			protein: 20,
		});
		assert.equal(withP.proteinUnknown, false);
		assert.equal((await s.day(TODAY)).proteinUnknownCount, 1);
		await s.updateEntry({ id: e.id, protein: 35 });
		assert.equal((await s.day(TODAY)).proteinUnknownCount, 0);
		await s.copyMeal({
			fromDay: TODAY,
			fromMeal: "lunch",
			toDay: "2026-11-20",
			toMeal: "lunch",
		});
		assert.equal((await s.day("2026-11-20")).proteinUnknownCount, 0);
	});

	test("carbs and fat never given are flagged; a typed 0 g and 0 g is not", async () => {
		const s = svcFor("carbs-fat");
		const none = await s.quickAdd({
			day: TODAY,
			meal: "dinner",
			kcal: 900,
			protein: 40,
		});
		assert.equal(none.carbsFatUnknown, true);
		const zeros = await s.quickAdd({
			day: TODAY,
			meal: "snack",
			kcal: 120,
			protein: 25,
			carbs: 0,
			fat: 0,
		});
		assert.equal(zeros.carbsFatUnknown, false);
		// one number given clears it; clearing both sets it; a protein only edit leaves it alone
		assert.equal(
			(await s.updateEntry({ id: none.id, carbs: 60 })).carbsFatUnknown,
			false,
		);
		assert.equal(
			(await s.updateEntry({ id: zeros.id, carbs: null, fat: null }))
				.carbsFatUnknown,
			true,
		);
		assert.equal(
			(await s.updateEntry({ id: zeros.id, protein: 30 })).carbsFatUnknown,
			true,
		);
		assert.equal(
			(await s.updateEntry({ id: zeros.id, carbs: null })).carbsFatUnknown,
			true,
		);
		// a copy keeps it, and a delete then Undo too
		const [copy] = await s.copyMeal({
			fromDay: TODAY,
			fromMeal: "snack",
			toDay: "2026-11-20",
			toMeal: "snack",
		});
		assert.equal(copy?.carbsFatUnknown, true);
		await s.deleteEntry(zeros.id);
		assert.equal((await s.restoreEntry(zeros.id)).carbsFatUnknown, true);
	});
});

function addDaysTest(day: string, n: number) {
	const d = new Date(`${day}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

describe("dates, undo, progress and search", () => {
	const errMessage = (p: Promise<unknown>, message: string) =>
		assert.rejects(p, (err: Error) => {
			assert.equal(err.name, "FoodError");
			assert.equal(err.message, message);
			return true;
		});

	test("writes take a day from a year ago to tomorrow, reads any valid date", async () => {
		const s = svcFor("dates");
		const future = "That date is in the future.";
		const old = "Pick a date within the last year.";
		await errMessage(
			s.quickAdd({ day: "2099-01-01", meal: "lunch", kcal: 500 }),
			future,
		);
		await errMessage(
			s.quickAdd({ day: "1900-01-01", meal: "lunch", kcal: 500 }),
			old,
		);
		await errMessage(s.logWeight({ day: "2099-01-01", kg: 60 }), future);
		await errMessage(s.logWeight({ day: "1900-01-01", kg: 60 }), old);
		await errMessage(s.markDay({ day: "2099-01-01", complete: true }), future);
		await errMessage(
			s.logFood({
				day: "2026-11-23",
				meal: "lunch",
				foodId: BANANA,
				quantity: 90,
				unit: "g",
			}),
			future,
		);
		// tomorrow (a snack logged ahead) and exactly a year back are fine
		await s.quickAdd({ day: "2026-11-22", meal: "snack", kcal: 100 });
		await s.logWeight({ day: "2025-11-21", kg: 60 });
		await errMessage(s.logWeight({ day: "2025-11-20", kg: 60 }), old);
		const e = await s.quickAdd({ day: TODAY, meal: "lunch", kcal: 100 });
		await errMessage(s.updateEntry({ id: e.id, day: "2099-01-01" }), future);
		// reading an old day is not an error
		assert.equal((await s.day("2020-01-01")).entryCount, 0);
	});

	test("soft delete, then restoreEntry brings back the exact line, even with the food gone", async () => {
		const owner = "restore";
		const s = svcFor(owner);
		const food = await s.saveFood({
			name: "Gratin maison",
			basis: "100g",
			per100: { kcal: 150, protein: 8, carbs: 12, fat: 7 },
		});
		const e = await s.logFood({
			day: TODAY,
			meal: "dinner",
			foodId: food.id,
			quantity: 250,
			unit: "g",
		});
		await s.deleteEntry(e.id);
		assert.equal((await s.day(TODAY)).entryCount, 0, "gone from the day");
		assert.equal((await s.food(food.id)).lastUse, null, "usage recomputed");
		assert.equal((await s.recents({ meal: "dinner" })).length, 0);
		await rejectsWith(s.deleteEntry(e.id), "not_found");
		await rejectsWith(s.updateEntry({ id: e.id, quantity: 10 }), "not_found");
		// the food is corrected, then deleted: the line comes back as it was
		await s.saveFood({
			id: food.id,
			name: "Gratin maison",
			basis: "100g",
			per100: { kcal: 300, protein: 1, carbs: 1, fat: 30 },
		});
		await s.deleteFood(food.id);
		const back = await s.restoreEntry(e.id);
		assert.deepEqual(back, e, "same id, figures, place, savedMealId, batchId");
		assert.equal((await s.day(TODAY)).totals.kcal, 375);
		const [usage] = await db
			.select()
			.from(foodUsage)
			.where(and(eq(foodUsage.owner, owner), eq(foodUsage.foodId, food.id)));
		assert.equal(usage?.count, 1, "usage counts it again");
		assert.deepEqual(
			await s.restoreEntry(e.id),
			e,
			"a second Undo is harmless",
		);
		// another owner never sees it
		await rejectsWith(svcFor("restore-other").restoreEntry(e.id), "not_found");
	});

	test("restoreEntry keeps a saved meal line's batch, and refuses after 24 h", async () => {
		const owner = "restore-batch";
		const s = svcFor(owner);
		const meal = await s.saveMeal({
			name: "Bol",
			items: [{ foodId: BANANA, quantity: 90, unit: "g", servingId: null }],
		});
		const [line] = await s.logSavedMeal({
			savedMealId: meal.id,
			day: TODAY,
			meal: "breakfast",
		});
		assert.ok(line?.batchId);
		await s.deleteEntry(line.id);
		const back = await s.restoreEntry(line.id);
		assert.equal(back.savedMealId, meal.id);
		assert.equal(back.batchId, line.batchId);
		assert.equal(back.createdAt, line.createdAt);
		await s.deleteEntry(line.id);
		const later = svcFor(owner, {
			now: () => new Date(NOW.getTime() + RESTORE_WINDOW_MS + 60_000),
		});
		await rejectsWith(later.restoreEntry(line.id), "not_found");
		// a week later the row is removed for good
		assert.equal(
			(await pruneDeletedEntries(
				db,
				new Date(NOW.getTime() + 8 * 86_400_000),
			)) >= 1,
			true,
		);
		const rows = await db
			.select({ id: entries.id })
			.from(entries)
			.where(eq(entries.id, line.id));
		assert.equal(rows.length, 0);
	});

	test("SavedMealView counts their logs of the last 30 days, by meal, deleted ones left out", async () => {
		const owner = "meal-uses";
		const s = svcFor(owner);
		const meal = await s.saveMeal({
			name: "Petit déj",
			defaultMeal: "breakfast",
			items: [
				{ foodId: BANANA, quantity: 90, unit: "g", servingId: null },
				{ foodId: CHICKEN, quantity: 100, unit: "g", servingId: null },
			],
		});
		assert.equal(meal.uses, 0);
		assert.deepEqual(meal.usesByMeal, {});
		assert.equal(meal.lastUsedAt, null);
		const old = svcFor(owner, {
			now: () => new Date(NOW.getTime() - 40 * 86_400_000),
		});
		await old.logSavedMeal({
			savedMealId: meal.id,
			day: "2026-10-12",
			meal: "breakfast",
		});
		const yesterday = svcFor(owner, {
			now: () => new Date(NOW.getTime() - 86_400_000),
		});
		await yesterday.logSavedMeal({
			savedMealId: meal.id,
			day: "2026-11-20",
			meal: "breakfast",
		});
		await s.logSavedMeal({
			savedMealId: meal.id,
			day: TODAY,
			meal: "breakfast",
		});
		const lunch = await s.logSavedMeal({
			savedMealId: meal.id,
			day: TODAY,
			meal: "lunch",
		});
		const deleted = await s.logSavedMeal({
			savedMealId: meal.id,
			day: TODAY,
			meal: "dinner",
		});
		await s.deleteBatch(deleted[0]?.batchId as string);
		const view = await s.savedMeal(meal.id);
		assert.equal(
			view.uses,
			3,
			"one use per log, not per line; 40 days ago and deleted left out",
		);
		assert.deepEqual(view.usesByMeal, { breakfast: 2, lunch: 1 });
		assert.equal(view.lastUsedAt, lunch[1]?.createdAt);
		const listed = (await s.foods()).savedMeals.find((m) => m.id === meal.id);
		assert.equal(listed?.uses, 3);
		assert.deepEqual(listed?.usesByMeal, { breakfast: 2, lunch: 1 });
	});

	test("progressBundle equals progress(7), progress(28) and progress(365)", async () => {
		const s = svcFor("bundle");
		// weigh-ins over 5 months (the 7 day view's trend starts later than the year's), 30 days of logs
		for (let i = 150; i >= 1; i -= 3)
			await s.logWeight({
				day: addDaysTest(TODAY, -i),
				kg: 66 - (150 - i) * 0.02,
			});
		for (let i = 30; i >= 1; i--) {
			const day = addDaysTest(TODAY, -i);
			await s.logFood({
				day,
				meal: "lunch",
				foodId: RICE_RAW,
				quantity: i % 4 === 0 ? 100 : 380,
				unit: "g",
			});
			if (i % 4 !== 0)
				await s.logFood({
					day,
					meal: "dinner",
					foodId: RICE_RAW,
					quantity: 300,
					unit: "g",
				});
		}
		await s.markDay({ day: addDaysTest(TODAY, -4), complete: true });
		await s.markDay({ day: addDaysTest(TODAY, -40), complete: true });
		for (const to of [undefined, addDaysTest(TODAY, -2)]) {
			const b = await s.progressBundle(to ? { to } : {});
			assert.deepEqual(b.week, await s.progress({ days: 7, to }));
			assert.deepEqual(b.month, await s.progress({ days: 28, to }));
			assert.deepEqual(b.year, await s.progress({ days: 365, to }));
			assert.equal(b.year.points.length, 365);
			assert.equal(b.week.range.to, to ?? TODAY);
		}
		assert.deepEqual(v.progressBundleArg.parse(undefined), {});
		assert.throws(() => v.progressBundleArg.parse({ to: "21/11/2026" }));
	});

	test("the target check's window starts at their first live data (deleted lines left out), read by SQL", async () => {
		const s = svcFor("first-data");
		// a live line 5 days ago, a deleted one 15 days ago, a weigh-in 10 days ago
		await s.logFood({
			day: addDaysTest(TODAY, -5),
			meal: "lunch",
			foodId: RICE_RAW,
			quantity: 100,
			unit: "g",
		});
		const gone = await s.logFood({
			day: addDaysTest(TODAY, -15),
			meal: "lunch",
			foodId: RICE_RAW,
			quantity: 100,
			unit: "g",
		});
		await s.deleteEntry(gone.id);
		await s.logWeight({ day: addDaysTest(TODAY, -10), kg: 64 });
		const p = await s.progress({ days: 7 });
		// from 10 days ago (the weigh-in) to yesterday (today is unfinished): 10 days
		assert.equal(p.targetCheck.inputs?.windowDays, 10);
		assert.match(p.targetCheck.message, /history \(10 so far\)/);
	});

	test("the target check is the same from the 7 and 28 day views while today is unfinished", async () => {
		const s = svcFor("same-m7");
		for (let i = 1; i <= 21; i++) {
			const day = addDaysTest(TODAY, -i);
			for (const meal of ["lunch", "dinner"] as const)
				await s.logFood({
					day,
					meal,
					foodId: RICE_RAW,
					quantity: 350,
					unit: "g",
				});
			if (i % 2 === 1) await s.logWeight({ day, kg: 65 - (21 - i) * 0.07 });
		}
		const week = await s.progress({ days: 7 });
		const month = await s.progress({ days: 28 });
		assert.deepEqual(week.targetCheck, month.targetCheck);
		assert.equal(week.targetCheck.inputs?.windowDays, 21);
	});

	test("logging every day, the 28 day view counts 28 of 28 while today is unfinished", async () => {
		const s = svcFor("every-day");
		for (let i = 0; i <= 29; i++) {
			const day = addDaysTest(TODAY, -i);
			for (const meal of ["lunch", "dinner"] as const)
				await s.logFood({
					day,
					meal,
					foodId: RICE_RAW,
					quantity: i === 0 ? 50 : 350,
					unit: "g",
				});
		}
		const month = await s.progress({ days: 28 });
		assert.equal(month.completeDays, 28);
	});

	test("a food named 'Filets de …' never hides the generic fish; aiguillettes find chicken", async () => {
		const s = svcFor("cut");
		await s.saveFood({
			name: "Filets de saumon atlantique",
			brand: "Labeyrie",
			basis: "100g",
			per100: { kcal: 180, protein: 20, carbs: 0, fat: 11 },
		});
		const fish = await s.search({ query: "filet de saumon", remote: false });
		assert.equal(fish[0]?.name, "Filets de saumon atlantique");
		assert.ok(
			fish.some((h) => h.source === "ciqual" && /^Saumon/.test(h.name)),
			fish.map((h) => h.name).join(" | "),
		);
		const chicken = await s.search({
			query: "aiguillettes de poulet",
			remote: false,
		});
		assert.ok(
			chicken.some((h) => /^Poulet/.test(h.name)),
			chicken.map((h) => h.name).join(" | "),
		);
		const darne = await s.search({ query: "darne de saumon", remote: false });
		assert.ok(darne.some((h) => /^Saumon/.test(h.name)));
	});

	test("progress takes 365 days", async () => {
		const p = await svcFor("progress").progress({ days: 365 });
		assert.equal(p.points.length, 365);
		assert.equal(p.range.days, 365);
		await rejectsWith(
			svcFor("progress").progress({ days: 30 as 28 }),
			"invalid",
		);
	});

	test("FoodsView.mine is custom foods, their layers, their saved meals' foods; frequent never repeats them", async () => {
		const owner = "mine";
		const s = svcFor(owner);
		const custom = await s.saveFood({
			name: "Galette maison",
			basis: "100g",
			per100: { kcal: 200, protein: 6, carbs: 30, fat: 6 },
		});
		await s.setServings({
			foodId: "ciqual:20034",
			servings: [{ id: "piece", label: "1 onion (100 g)", amount: 100 }],
		});
		await s.saveMeal({
			name: "Riz poulet",
			items: [{ foodId: RICE_RAW, quantity: 80, unit: "g", servingId: null }],
		});
		for (const foodId of [BANANA, custom.id, RICE_RAW])
			await s.logFood({
				day: TODAY,
				meal: "lunch",
				foodId,
				quantity: 50,
				unit: "g",
			});
		const f = await s.foods();
		assert.deepEqual(
			f.mine.map((h) => h.id).sort(),
			[custom.id, "ciqual:20034", RICE_RAW].sort(),
		);
		assert.ok(f.mine.every((h) => h.origin === "mine"));
		assert.deepEqual(
			f.frequent.map((h) => h.id),
			[BANANA],
		);
	});

	test("a food line takes a quantity, never kcal or a name", async () => {
		const s = svcFor("update");
		const e = await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: BANANA,
			quantity: 90,
			unit: "g",
		});
		const message = "Only quick adds take kcal; change the quantity instead.";
		await errMessage(s.updateEntry({ id: e.id, kcal: 50 }), message);
		await errMessage(s.updateEntry({ id: e.id, protein: 5 }), message);
		await errMessage(s.updateEntry({ id: e.id, name: "Banane" }), message);
		assert.equal(
			(await s.updateEntry({ id: e.id, quantity: 120 })).quantity,
			120,
		);
	});

	test("their own foods are always candidates, whatever the global matches", async () => {
		const s = svcFor("cap");
		const mine = await s.saveFood({
			name: "Crumble zz maison",
			basis: "100g",
			per100: { kcal: 400, protein: 5, carbs: 60, fat: 15 },
		});
		// "cru" starts a word of far more than 600 global foods (cru, crue, crus, crustacés…)
		const [n] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(foods)
			.where(sql`(' ' || ${foods.searchText}) like '% cru%'`);
		assert.ok((n?.n ?? 0) > 600);
		const hits = await s.search({ query: "cru", remote: false, limit: 5 });
		assert.equal(hits[0]?.id, mine.id);
	});

	test("a Ciqual food with no values sinks to the end of the results", async () => {
		const s = svcFor("empty");
		const hits = await s.search({
			query: "riz blanc",
			remote: false,
			limit: 100,
		});
		const empty = hits.findIndex((h) => h.id === "ciqual:9107");
		assert.ok(empty >= 0);
		assert.ok(
			hits.slice(0, empty).every((h) => h.complete),
			"every complete hit first",
		);
		assert.ok(hits.slice(empty).every((h) => !h.complete));
	});

	test("plain messages for refused fields", () => {
		const first = (r: {
			success: boolean;
			error?: { issues: { message: string }[] };
		}) => r.error?.issues[0]?.message;
		const base = { day: TODAY, meal: "lunch", foodId: BANANA, unit: "g" };
		assert.equal(
			first(v.logFoodInput.safeParse({ ...base, quantity: 9000 })),
			"Enter a quantity between 0 and 5000.",
		);
		assert.equal(
			first(v.logFoodInput.safeParse({ ...base, quantity: 50, foodId: "" })),
			"That item is not known.",
		);
		assert.equal(
			first(v.quickAddInput.safeParse({ day: TODAY, meal: "lunch", kcal: -5 })),
			"Enter kcal between 0 and 20000.",
		);
		assert.equal(
			first(
				v.quickAddInput.safeParse({
					day: TODAY,
					meal: "lunch",
					kcal: 5,
					fat: 5000,
				}),
			),
			"Enter grams between 0 and 2000.",
		);
	});
});

describe("recents, moves, deleted foods and the export", () => {
	const at = (iso: string) => () => new Date(iso);
	test("a spread they log themselves at snack leads the snack recents, whatever their saved meals", async () => {
		const owner = "spread";
		const s = svcFor(owner);
		assert.equal((await s.lookupBarcode(SPREAD)).status, "found");
		// twice at snack, a few days ago
		for (const iso of ["2026-11-16T15:00:00Z", "2026-11-18T15:00:00Z"])
			await svcFor(owner, { now: at(iso) }).logFood({
				day: iso.slice(0, 10),
				meal: "snack",
				foodId: `off:${SPREAD}`,
				quantity: 30,
				unit: "g",
			});
		// a 12 food saved meal, logged eight times since, at snack too
		const ids = [
			BANANA,
			RICE_RAW,
			CHICKEN,
			"ciqual:20034",
			"ciqual:20385",
			"ciqual:20087",
			"ciqual:20056",
			"ciqual:26043",
			"ciqual:7110",
			"ciqual:12115",
			"ciqual:19033",
			"ciqual:17270",
		];
		const meal = await s.saveMeal({
			name: "Big bowl",
			items: ids.map((foodId) => ({
				foodId,
				quantity: 10,
				unit: "g",
				servingId: null,
			})),
		});
		for (let i = 0; i < 8; i++)
			await svcFor(owner, {
				now: at(`2026-11-${19 + Math.floor(i / 4)}T1${i % 4}:00:00Z`),
			}).logSavedMeal({
				savedMealId: meal.id,
				day: `2026-11-${19 + Math.floor(i / 4)}`,
				meal: "snack",
			});
		const snack = await s.recents({ meal: "snack", limit: 10 });
		assert.equal(snack[0]?.id, `off:${SPREAD}`, snack.map((h) => h.id).join());
		assert.equal(snack[0]?.mealUses, 2);
		assert.equal(snack.length, 10, "then filled with the meal's foods");
		assert.ok(snack.slice(1).every((h) => ids.includes(h.id)));
		// another meal: their direct picks there come first, the spread still ranks with the rest
		const lunch = await s.recents({ meal: "lunch", limit: 20 });
		assert.ok(lunch.some((h) => h.id === `off:${SPREAD}`));
	});

	test("a deleted custom food keeps its saved meals working, and comes back with restoreFood", async () => {
		const s = svcFor("c1");
		const sauce = await s.saveFood({
			name: "Sauce maison",
			basis: "100g",
			per100: { kcal: 200, protein: 2, carbs: 10, fat: 17 },
		});
		const meal = await s.saveMeal({
			name: "Poulet sauce",
			items: [
				{ foodId: CHICKEN, quantity: 200, unit: "g", servingId: null },
				{ foodId: sauce.id, quantity: 30, unit: "g", servingId: null },
			],
		});
		await s.saveMeal({
			name: "Riz sauce",
			items: [{ foodId: sauce.id, quantity: 20, unit: "g", servingId: null }],
		});
		// the confirm before the delete
		assert.deepEqual((await s.food(sauce.id)).usedInMeals, [
			"Poulet sauce",
			"Riz sauce",
		]);
		assert.deepEqual((await s.food(CHICKEN)).usedInMeals, ["Poulet sauce"]);
		await s.deleteFood(sauce.id);
		await rejectsWith(s.food(sauce.id), "not_found");
		assert.ok(!(await s.foods()).mine.some((h) => h.id === sauce.id));
		assert.ok(
			!(await s.search({ query: "sauce maison", remote: false })).some(
				(h) => h.id === sauce.id,
			),
		);
		// the meal still shows, logs and saves from the stored values
		const view = await s.savedMeal(meal.id);
		assert.equal(view.lines.length, 2);
		const logged = await s.logSavedMeal({
			savedMealId: meal.id,
			day: TODAY,
			meal: "dinner",
		});
		assert.equal(logged.length, 2);
		assert.equal(logged[1]?.name, "Sauce maison");
		assert.ok(Math.abs((logged[1]?.nutrients.kcal ?? 0) - 60) < 0.01);
		const resaved = await s.saveMeal({
			id: meal.id,
			name: "Poulet sauce, renamed",
			items: view.items,
		});
		assert.equal(resaved.lines.length, 2);
		// a deleted food is never added to another meal
		await rejectsWith(
			s.saveMeal({
				name: "New",
				items: [{ foodId: sauce.id, quantity: 10, unit: "g", servingId: null }],
			}),
			"not_found",
		);
		// Undo
		const back = await s.restoreFood(sauce.id);
		assert.equal(back.id, sauce.id);
		assert.equal((await s.food(sauce.id)).food.name, "Sauce maison");
		assert.ok((await s.foods()).mine.some((h) => h.id === sauce.id));
		// another owner cannot restore it
		await rejectsWith(svcFor("c1-other").restoreFood(sauce.id), "not_found");
	});

	test("entry(id) reads a line, deleted ones flagged, owner scoped", async () => {
		const s = svcFor("entry");
		const e = await s.quickAdd({ day: TODAY, meal: "lunch", kcal: 500 });
		assert.equal((await s.entry(e.id)).deleted, undefined);
		assert.equal((await s.entry(e.id)).nutrients.kcal, 500);
		await s.deleteEntry(e.id);
		const gone = await s.entry(e.id);
		assert.equal(gone.deleted, true);
		assert.equal(gone.nutrients.kcal, 500);
		await rejectsWith(svcFor("entry-other").entry(e.id), "not_found");
		await rejectsWith(s.entry("nope"), "not_found");
	});

	test("clearMeal and restoreEntries, a meal or the whole day", async () => {
		const s = svcFor("clear");
		const a = await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		const b = await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: RICE_RAW,
			quantity: 90,
			unit: "g",
		});
		const c = await s.quickAdd({ day: TODAY, meal: "snack", kcal: 150 });
		const { ids } = await s.clearMeal({ day: TODAY, meal: "lunch" });
		assert.deepEqual(ids.sort(), [a.id, b.id].sort());
		assert.equal((await s.day(TODAY)).entryCount, 1);
		assert.equal(
			(await s.recents({ meal: "lunch" })).length,
			0,
			"usage follows",
		);
		await rejectsWith(s.clearMeal({ day: TODAY, meal: "lunch" }), "not_found");
		const back = await s.restoreEntries(ids);
		assert.equal(back.length, 2);
		assert.equal((await s.day(TODAY)).entryCount, 3);
		assert.equal((await s.recents({ meal: "lunch" }))[0]?.id, CHICKEN);
		// a second Undo: the lines as they are
		assert.equal((await s.restoreEntries(ids)).length, 2);
		// the whole day
		const all = await s.clearMeal({ day: TODAY });
		assert.equal(all.ids.length, 3);
		assert.equal((await s.day(TODAY)).entryCount, 0);
		// all or none: an unknown id refuses the whole undo
		await rejectsWith(s.restoreEntries([c.id, "nope"]), "not_found");
		assert.equal((await s.day(TODAY)).entryCount, 0);
		// past the window
		const late = svcFor("clear", {
			now: () => new Date(NOW.getTime() + RESTORE_WINDOW_MS + 60_000),
		});
		await rejectsWith(late.restoreEntries(all.ids), "not_found");
		await s.restoreEntries(all.ids);
		// another owner can neither clear nor restore their lines
		await rejectsWith(
			svcFor("clear-other").clearMeal({ day: TODAY }),
			"not_found",
		);
		await rejectsWith(
			svcFor("clear-other").restoreEntries([c.id]),
			"not_found",
		);
	});

	test("moveMeal moves every line to another meal or day, within the date bounds", async () => {
		const s = svcFor("move");
		const a = await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		await s.quickAdd({ day: TODAY, meal: "lunch", kcal: 300 });
		const moved = await s.moveMeal({ day: TODAY, from: "lunch", to: "dinner" });
		assert.equal(moved.length, 2);
		assert.ok(moved.every((e) => e.meal === "dinner" && e.day === TODAY));
		assert.equal(moved[0]?.id, a.id, "same lines, same order");
		const day = await s.day(TODAY);
		assert.equal(day.meals.find((m) => m.meal === "lunch")?.entries.length, 0);
		assert.equal(day.meals.find((m) => m.meal === "dinner")?.entries.length, 2);
		// the food's usage follows the meal
		assert.equal((await s.recents({ meal: "dinner" }))[0]?.mealUses, 1);
		// to another day
		const y = addDaysTest(TODAY, -1);
		await s.moveMeal({ day: TODAY, from: "dinner", to: "dinner", toDay: y });
		assert.equal((await s.day(y)).entryCount, 2);
		await rejectsWith(
			s.moveMeal({ day: y, from: "dinner", to: "dinner" }),
			"invalid",
		);
		await rejectsWith(
			s.moveMeal({
				day: y,
				from: "dinner",
				to: "lunch",
				toDay: addDaysTest(TODAY, 2),
			}),
			"invalid",
		);
		await rejectsWith(
			s.moveMeal({ day: y, from: "breakfast", to: "lunch" }),
			"not_found",
		);
		await rejectsWith(
			svcFor("move-other").moveMeal({ day: y, from: "dinner", to: "lunch" }),
			"not_found",
		);
	});

	test("a deleted saved meal comes back with its id and uses; pruned after a week", async () => {
		const s = svcFor("meal");
		const m = await s.saveMeal({
			name: "Bowl",
			defaultMeal: "lunch",
			items: [{ foodId: RICE_RAW, quantity: 90, unit: "g", servingId: null }],
		});
		await s.logSavedMeal({ savedMealId: m.id, day: TODAY, meal: "lunch" });
		await s.deleteMeal(m.id);
		await rejectsWith(s.savedMeal(m.id), "not_found");
		assert.equal((await s.foods()).savedMeals.length, 0);
		await rejectsWith(
			s.logSavedMeal({ savedMealId: m.id, day: TODAY, meal: "lunch" }),
			"not_found",
		);
		await rejectsWith(s.deleteMeal(m.id), "not_found");
		const back = await s.restoreMeal(m.id);
		assert.equal(back.id, m.id);
		assert.equal(back.uses, 1, "its uses are kept");
		assert.equal((await s.foods()).savedMeals.length, 1);
		await svcFor("meal-other")
			.restoreMeal(m.id)
			.then(
				() => assert.fail("another owner"),
				(e: Error) => assert.equal(e.name, "FoodError"),
			);
		// too late for Undo, then gone for good
		await s.deleteMeal(m.id);
		const late = svcFor("meal", {
			now: () => new Date(NOW.getTime() + RESTORE_WINDOW_MS + 60_000),
		});
		await rejectsWith(late.restoreMeal(m.id), "not_found");
		assert.equal(await pruneDeletedMeals(db, NOW), 0);
		await pruneDeletedMeals(db, new Date(NOW.getTime() + 8 * 86_400_000));
		const [row] = await db
			.select()
			.from(savedMeals)
			.where(eq(savedMeals.id, m.id));
		assert.equal(row, undefined);
	});

	test("the global candidates are cut after a relevance order, prefix matches first", async () => {
		const s = svcFor("c7");
		const hits = await s.search({ query: "sa", remote: false, limit: 100 });
		assert.ok(
			hits.some((h) => h.name === "Salade verte, crue, sans assaisonnement"),
		);
		// in one of the two languages: "Sausage meat" is a "Farce" or a "Chair à saucisse" in French
		const first = hits.slice(0, 20).map((h) => h.id);
		const named = await db
			.select({ name: foods.name, nameEn: foods.nameEn })
			.from(foods)
			.where(inArray(foods.id, first));
		assert.equal(named.length, 20);
		for (const f of named)
			assert.ok(
				[f.name, f.nameEn ?? ""].some((n) => /^sa/i.test(n)),
				`${f.name} (${f.nameEn})`,
			);
	});

	test("one date rule, LOG_BOUNDS; parseDay checks the format only", () => {
		assert.deepEqual(LOG_BOUNDS, { aheadDays: 1, backDays: 365 });
		assert.equal(parseDay("2020-01-01"), "2020-01-01");
		assert.throws(() => parseDay("2026-13-01"), { name: "FoodError" });
		assert.throws(() => parseDay("21/11/2026"), { name: "FoodError" });
	});

	test("CSV export, their lines then their weights, private and dated", async () => {
		const owner = "csv";
		const s = svcFor(owner);
		await s.logFood({
			day: TODAY,
			meal: "dinner",
			foodId: RICE_RAW,
			quantity: 90,
			unit: "g",
		});
		await s.quickAdd({
			day: TODAY,
			meal: "breakfast",
			name: '=HYPERLINK("x"), "big"',
			kcal: 900,
			estimated: true,
		});
		const gone = await s.quickAdd({ day: TODAY, meal: "lunch", kcal: 1 });
		await s.deleteEntry(gone.id);
		await svcFor("csv-other").quickAdd({
			day: TODAY,
			meal: "lunch",
			kcal: 2,
		});
		await s.logWeight({ day: TODAY, kg: 61.8 });
		const me = { db, owner, timeZone: ROBIN.timeZone };
		const csv = await logCsv(db, owner);
		assert.ok(csv.startsWith("\uFEFFdate,meal,name,quantity,unit,grams,kcal,"));
		const lines = csv.trim().split("\r\n");
		assert.equal(
			lines.length,
			3,
			"header, then their two lines (deleted and other owners out)",
		);
		assert.equal(
			lines[1],
			// protein, carbs and fat never given: empty, never a 0 they did not type
			`${TODAY},breakfast,"'=HYPERLINK(""x""), ""big""",,,,900,,,,yes`,
		);
		assert.ok(lines[2]?.startsWith(`${TODAY},dinner,`));
		assert.ok(lines[2]?.includes(",90,g,90,"));
		assert.equal(
			(await weightsCsv(db, owner)).trimEnd(),
			`\uFEFFdate,kg\r\n${TODAY},61.8`,
		);
		const res = await exportResponse(me, null, NOW);
		assert.equal(res.headers.get("cache-control"), "private, no-store");
		assert.equal(
			res.headers.get("content-disposition"),
			`attachment; filename=food-${TODAY}.csv`,
		);
		assert.match(res.headers.get("content-type") ?? "", /^text\/csv/);
		const w = await exportResponse(me, "weights", NOW);
		assert.equal(
			w.headers.get("content-disposition"),
			`attachment; filename=food-weights-${TODAY}.csv`,
		);
		assert.equal((await exportResponse(me, "x", NOW)).status, 400);
	});
});

describe("what goes for good after a week", () => {
	const DAY = 86_400_000;
	const later = (ms: number) => new Date(NOW.getTime() + ms);

	test("restoreFood has the 24 h window; deleted custom foods go after a week, unless a saved meal names them", async () => {
		const owner = "c3";
		const s = svcFor(owner);
		const sauce = await s.saveFood({
			name: "Sauce r4",
			basis: "100g",
			per100: { kcal: 200, protein: 2, carbs: 10, fat: 17 },
		});
		const lone = await s.saveFood({
			name: "Lone r4",
			basis: "100g",
			per100: { kcal: 100, protein: 10, carbs: 10, fat: 2 },
		});
		const meal = await s.saveMeal({
			name: "With sauce r4",
			items: [{ foodId: sauce.id, quantity: 30, unit: "g", servingId: null }],
		});
		// their layer and usage on the lone food, and a line logged from it
		await s.setServings({
			foodId: lone.id,
			servings: [{ id: "cup", label: "1 cup (80 g)", amount: 80 }],
			defaultServingId: null,
		});
		await s.logFood({
			foodId: lone.id,
			day: TODAY,
			meal: "lunch",
			quantity: 50,
			unit: "g",
		});
		await s.deleteFood(sauce.id);
		await s.deleteFood(lone.id);
		// Undo: within 24 h only
		const late = svcFor(owner, {
			now: () => later(RESTORE_WINDOW_MS + 60_000),
		});
		await rejectsWith(late.restoreFood(lone.id), "not_found");
		assert.equal((await s.restoreFood(lone.id)).id, lone.id);
		await s.deleteFood(lone.id);
		// before a week: nothing goes
		await pruneDeletedFoods(db, later(6 * DAY));
		const ids = async () =>
			(
				await db
					.select({ id: foods.id })
					.from(foods)
					.where(eq(foods.owner, owner))
			).map((r) => r.id);
		assert.deepEqual((await ids()).sort(), [lone.id, sauce.id].sort());
		// after a week: the lone food goes with their layer and usage; the sauce stays for its meal
		await pruneDeletedFoods(db, later(8 * DAY));
		assert.deepEqual(await ids(), [sauce.id]);
		for (const t of [foodServings, foodUsage])
			assert.equal(
				(
					await db
						.select()
						.from(t)
						.where(and(eq(t.owner, owner), eq(t.foodId, lone.id)))
				).length,
				0,
			);
		await rejectsWith(s.restoreFood(lone.id), "not_found");
		// the line keeps its snapshot
		const day = await s.day(TODAY);
		const line = day.meals
			.flatMap((m) => m.entries)
			.find((e) => e.foodId === lone.id);
		assert.equal(line?.name, "Lone r4");
		assert.equal(line?.nutrients.kcal, 50);
		// the meal still computes; once the meal is gone for good, so is the sauce
		assert.equal((await s.savedMeal(meal.id)).lines.length, 1);
		await s.deleteMeal(meal.id);
		await pruneDeletedFoods(db, later(8 * DAY));
		assert.deepEqual(await ids(), [sauce.id], "a deleted meal still holds it");
		await pruneDeletedMeals(db, later(8 * DAY));
		await pruneDeletedFoods(db, later(8 * DAY));
		assert.deepEqual(await ids(), []);
	});

	test("the database indexes the deleted rows of the purged tables", async () => {
		const rows = await db.execute(
			sql`select indexname from pg_indexes where indexname in ('entries_deleted_idx', 'saved_meals_deleted_idx', 'foods_deleted_idx')`,
		);
		const list = (
			(rows as unknown as { rows?: { indexname: string }[] }).rows ??
			(rows as unknown as { indexname: string }[])
		).map((r) => r.indexname);
		assert.deepEqual(list.sort(), [
			"entries_deleted_idx",
			"foods_deleted_idx",
			"saved_meals_deleted_idx",
		]);
	});

	test("'oeuf', 'egg' and 'poulet' put the plain item first", async () => {
		const names = async (s: FoodService, q: string) =>
			(await s.search({ query: q, remote: false, limit: 25 })).map(
				(h) => h.name,
			);
		const s = svcFor("plain");
		const oeuf = await names(s, "oeuf");
		assert.equal(oeuf[0], "Oeuf cru");
		assert.ok(oeuf.indexOf("Oeuf dur") < oeuf.indexOf("Oeuf d'oie, cru"));
		assert.equal((await names(s, "poulet"))[0], "Poulet, viande crue");
		assert.equal((await names(s, "oeufs"))[0], "Oeuf cru");
		assert.equal((await names(s, "egg"))[0], "Oeuf cru");
		// the state they weigh in still decides between a plain raw food and a cooked one
		const cook = svcFor("plain-cooked");
		await cook.updateSettings({ weighMode: "cooked" });
		const cooked = await cook.search({ query: "riz blanc", remote: false });
		assert.equal(cooked[0]?.state, "cooked");
	});

	test("the same food in English or French, said in the language they read", async () => {
		const english = svcFor("lang-en", { me: ROBIN });
		const french = svcFor("lang-fr", { me: ROBIN_FR });
		for (const query of ["banana", "banane"]) {
			const en = await english.search({ query, remote: false });
			const fr = await french.search({ query, remote: false });
			assert.ok(
				en.some((h) => h.id === BANANA && /^Banana/.test(h.name)),
				`${query}: ${en.map((h) => h.name).join(" | ")}`,
			);
			assert.ok(
				fr.some((h) => h.id === BANANA && /^Banane/.test(h.name)),
				`${query}: ${fr.map((h) => h.name).join(" | ")}`,
			);
		}
		// the line keeps the words they read
		const line = (s: FoodService) =>
			s.logFood({
				day: TODAY,
				meal: "snack",
				foodId: BANANA,
				quantity: 100,
				unit: "g",
			});
		assert.match((await line(english)).name, /^Banana/);
		assert.match((await line(french)).name, /^Banane/);
	});

	test("someone who answered nothing starts with an empty log and no target, and it all works", async () => {
		const s = svcFor("fresh", { me: ROBIN });
		const day = await s.day(TODAY);
		assert.equal(day.entryCount, 0);
		assert.equal(day.targets.kcal, null);
		assert.equal(day.left.kcal, null);
		const f = await s.foods();
		assert.deepEqual([f.mine, f.savedMeals, f.frequent], [[], [], []]);
		await s.logFood({
			day: TODAY,
			meal: "lunch",
			foodId: CHICKEN,
			quantity: 200,
			unit: "g",
		});
		const after = await s.day(TODAY);
		assert.equal(after.totals.kcal, 220);
		assert.equal(after.left.kcal, null);
		const p = await s.progress({ days: 7 });
		assert.equal(p.targetCheck.suggestedKcal, null);
	});
});
