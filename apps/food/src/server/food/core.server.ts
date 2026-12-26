// The FoodService of the contract (src/food/contract.ts) for one owner, on the database. Reads load
// rows and hand them to the engine; writes validate, compute the entry snapshot with the engine and
// keep food_usage in step, in one transaction. Business errors are FoodError (code + short message).

import { addDays } from "@lifewright/app/dates";
import {
	and,
	desc,
	eq,
	gte,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	max,
	sql,
} from "drizzle-orm";

import {
	dayMarks,
	entries,
	foodServings,
	foodSettings,
	foods,
	foodUsage,
	ownRecipes,
	recipeRatings,
	savedMeals,
	weights,
} from "#/db/schema";
import { parseScan } from "#/food/barcode";
import { WEIGHT_KG, weightInRange } from "#/food/bounds";
import {
	type Day,
	DEFAULT_SETTINGS,
	type Entry,
	EQUIPMENT,
	type Equipment,
	type Food,
	type FoodDetail,
	type FoodHit,
	type FoodService,
	type GenericFoodSource,
	type LastUse,
	MEALS,
	type Meal,
	type Nutrients,
	type ProductSource,
	type QuantityUnit,
	type Recipe,
	type RecipeAbout,
	type RecipeCard,
	type RecipeView,
	type SavedMeal,
	type SavedMealItem,
	type SavedMealView,
	type Serving,
	type Settings,
	type Targets,
	type TargetVersion,
	type WeightEntry,
} from "#/food/contract";
import { dayView } from "#/food/engine/day";
import { energyCheck, isImpossible, macroSum } from "#/food/engine/energy";
import type { FoodFormat } from "#/food/engine/format";
import { diaryDay, suggestMeal } from "#/food/engine/meal";
import {
	baseUnit,
	entryNutrients,
	foodDensity,
	scaleNutrients,
	sumNutrients,
} from "#/food/engine/nutrients";
import {
	type ProgressInput,
	progressView,
	TARGET_CHECK,
} from "#/food/engine/progress";
import { frequentFoods, rankRecents } from "#/food/engine/recents";
import {
	isEquipment,
	isOwnRecipeId,
	OWN_RECIPE,
	ownRecipeProblem,
	portionLines,
	RECIPE_PORTIONS,
	type RecipeFoods,
	recipeCard,
	recipeFoodIds,
	recipeView,
	shownMethod,
} from "#/food/engine/recipes";
import { SUGGEST, suggestRecipes } from "#/food/engine/suggest";
import { targetsFor } from "#/food/engine/targets";
import { bookFor } from "#/food/recipes/book";
import { isWeighedFat, searchText } from "#/food/text";

import {
	type CatalogDeps,
	type LoadedFood,
	loadFood,
	loadFoods,
	lookupBarcode,
	searchFoods,
} from "./catalog.server";
import { FoodError } from "./errors";
import type { Db, Person } from "./me";
import { withoutNever } from "./never";
import {
	displayName,
	type EntryRow,
	entryFromRow,
	hitFromFood,
	lastUseFromRow,
	mergeServings,
	storeNutrients,
} from "./rows";
import { checkLogDay, newId, parseDay } from "./util";
import { MAX_QUANTITY } from "./validate";

export type FoodDeps = {
	db: Db;
	/** what the log knows of the owner (me.ts personOf) */
	person: Person;
	products: ProductSource;
	ciqual: GenericFoodSource;
	now?: () => Date;
	background?: (work: Promise<unknown>) => void;
	/** runs before every call (the Ciqual import); memoised by the caller */
	ready?: () => Promise<void>;
	/** the recipe book; tests may pass their own (default: the book of the app, in their language) */
	recipes?: readonly Recipe[];
};

const MEAL_IDS = new Set<string>(MEALS.map((m) => m.id));
/** the target check's window: progress loads at least this many days back from `to`. */
const TARGET_WINDOW_DAYS = TARGET_CHECK.windowDays;
const minDay = (a: Day, b: Day) => (a < b ? a : b);
/** The evening reminder goes after lunch: an earlier time would fire while they are still at lunch. */
const REMINDER_EARLIEST = "15:00";
const MAX_AMOUNT = 5000; // g or ml in one line
/** Undo of a delete works this long after it (restoreEntry). */
export const RESTORE_WINDOW_MS = 24 * 3600 * 1000;
/** Soft deleted lines are removed for good after this (pruneDeletedEntries, a background job). */
const PURGE_AFTER_MS = 7 * 24 * 3600 * 1000;
/** Saved meal usage (SavedMealView.uses) counts this many days back. */
const MEAL_USES_DAYS = 30;
/** Recents: their direct picks at the asked meal come first, this many at most. */
const DIRECT_FIRST = 5;
/** Lines restoreEntries takes at once (a whole day cleared is a few dozen). */
const MAX_RESTORE = 200;

function checkMeal(meal: string): Meal {
	if (!MEAL_IDS.has(meal))
		throw new FoodError("invalid", "Pick Breakfast, Lunch, Snack or Dinner.");
	return meal as Meal;
}

function checkQuantity(q: number) {
	if (!Number.isFinite(q) || q <= 0)
		throw new FoodError("invalid", "Enter a quantity above 0.");
	if (q > MAX_QUANTITY)
		throw new FoodError("invalid", "That quantity looks too large.");
}

/** The engine's nutrient math with its errors turned into FoodError. */
function compute(
	food: Pick<Food, "basis" | "per100" | "servings" | "name" | "density">,
	quantity: number,
	unit: QuantityUnit,
	servingId: string | null | undefined,
) {
	checkQuantity(quantity);
	let r: { nutrients: Nutrients; amount: number };
	try {
		r = entryNutrients(food, quantity, unit, servingId ?? null);
	} catch (err) {
		if (err instanceof Error && err.name === "NutrientError")
			throw new FoodError("invalid", err.message);
		throw err;
	}
	if (r.amount > MAX_AMOUNT)
		throw new FoodError("invalid", "That quantity looks too large.");
	return r;
}

/** Stored settings over the ones they start with (me.ts startSettings): every field present, versions
 * sorted and never empty. */
export function readSettings(x: unknown, start: Settings): Settings {
	const o = (x && typeof x === "object" ? x : {}) as Partial<Settings>;
	const versions = (
		Array.isArray(o.targetVersions) && o.targetVersions.length
			? o.targetVersions
			: start.targetVersions
	)
		.filter((v) => v && typeof v.from === "string" && v.targets)
		.map((v) => ({ from: v.from, targets: { ...NO_TARGETS, ...v.targets } }))
		.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
	const latest = versions.at(-1) ?? start.targetVersions[0];
	return {
		targets: latest ? latest.targets : start.targets,
		targetVersions: versions.length ? versions : start.targetVersions,
		trackOnly: typeof o.trackOnly === "boolean" ? o.trackOnly : start.trackOnly,
		weighMode: o.weighMode === "cooked" ? "cooked" : "raw",
		pace: { ...start.pace, ...(o.pace ?? {}) },
		reminders: { ...DEFAULT_SETTINGS.reminders, ...(o.reminders ?? {}) },
		equipment: readEquipment(o.equipment, start.equipment),
	};
}

/** Stored equipment: known ids, once each; what they start with when nothing readable is stored. */
function readEquipment(x: unknown, start: readonly Equipment[]): Equipment[] {
	if (!Array.isArray(x)) return [...start];
	const out: Equipment[] = [];
	for (const e of x)
		if (typeof e === "string" && isEquipment(e) && !out.includes(e))
			out.push(e);
	return out;
}

/** A patch's equipment: known ids, no duplicates (an empty kitchen is allowed). */
function checkEquipment(list: readonly string[]): Equipment[] {
	const out: Equipment[] = [];
	for (const e of list) {
		if (!isEquipment(e))
			throw new FoodError(
				"invalid",
				`Pick from ${EQUIPMENT.map((x) => x.label).join(", ")}.`,
			);
		if (out.includes(e))
			throw new FoodError("invalid", "Each piece of equipment once.");
		out.push(e);
	}
	// kept in the order of EQUIPMENT, whatever order the screen sends
	return EQUIPMENT.map((x) => x.id).filter((id) => out.includes(id));
}
const NO_TARGETS: Targets = {
	kcal: null,
	protein: null,
	carbs: null,
	fat: null,
};

/** Why a food cannot be logged yet, and what to do. */
const valuesFirst = (f: Pick<Food, "name" | "per100">) =>
	isImpossible(f.per100)
		? `The values given for ${f.name} are not possible. Type them from the label first.`
		: `Add the missing values of ${f.name} from the label first.`;

/** Label sanity checks that refuse a custom food. */
function checkPer100(p: Nutrients, format: FoodFormat) {
	for (const k of ["kcal", "protein", "carbs", "fat"] as const) {
		if (!Number.isFinite(p[k]) || p[k] < 0)
			throw new FoodError("invalid", "Values cannot be negative.");
	}
	if (p.kcal > 900)
		throw new FoodError(
			"invalid",
			`More than ${format.fmtKcal(900)} per 100 g is not possible.`,
		);
	if (p.protein > 100 || p.carbs > 100 || p.fat > 100)
		throw new FoodError("invalid", "A macro cannot be above 100 g per 100 g.");
	if (macroSum(p) > 105)
		throw new FoodError(
			"invalid",
			"Protein, carbs, fat and fiber add up to more than 100 g.",
		);
}

function checkServings(servings: readonly Serving[]) {
	const ids = new Set<string>();
	for (const s of servings) {
		if (!s.id || ids.has(s.id))
			throw new FoodError("invalid", "Each portion needs its own name.");
		ids.add(s.id);
		if (!(s.amount > 0) || s.amount > MAX_AMOUNT)
			throw new FoodError("invalid", "A portion needs a weight above 0.");
	}
}

/** The quantity to propose in the form: last use when still valid, else the default portion (never
 * for a weighed fat), else 100 g or ml. */
function suggestionFor(
	food: Food,
	lastUse: LastUse | null,
): FoodDetail["suggestion"] {
	if (lastUse) {
		const ok =
			lastUse.unit === "serving"
				? food.servings.some((s) => s.id === lastUse.servingId)
				: lastUse.unit === baseUnit(food.basis) ||
					(food.basis === "100ml" && lastUse.unit === "g");
		if (ok)
			return {
				quantity: lastUse.quantity,
				unit: lastUse.unit,
				servingId: lastUse.unit === "serving" ? lastUse.servingId : null,
			};
	}
	if (isWeighedFat(food)) return { quantity: 100, unit: "g", servingId: null };
	if (food.defaultServingId)
		return { quantity: 1, unit: "serving", servingId: food.defaultServingId };
	return { quantity: 100, unit: baseUnit(food.basis), servingId: null };
}

function servingLabel(
	food: Food,
	unit: QuantityUnit,
	servingId: string | null,
) {
	if (unit !== "serving") return null;
	return food.servings.find((s) => s.id === servingId)?.label ?? null;
}

/** Undo of a delete sends the line's old createdAt so it returns to its place; anything odd is "now". */
function restoreAtFrom(now: Date, iso: string | undefined): Date {
	if (!iso) return now;
	const t = Date.parse(iso);
	const month = 30 * 24 * 3600 * 1000;
	return Number.isFinite(t) && t <= now.getTime() && t >= now.getTime() - month
		? new Date(t)
		: now;
}

/** Removes soft deleted lines past the Undo window (a week after their delete), for every owner. */
export async function pruneDeletedEntries(db: Db, now = new Date()) {
	const gone = await db
		.delete(entries)
		.where(lt(entries.deletedAt, new Date(now.getTime() - PURGE_AFTER_MS)))
		.returning({ id: entries.id });
	return gone.length;
}

/** Removes their soft deleted custom foods a week after their delete, like lines and saved meals, with their
 * layer over them (house units, words, usage). A food still in a saved meal stays (deleted, hidden): the
 * meal computes from its stored values; it goes once no saved meal names it (a meal's own purge frees
 * it). Entries logged from one keep their snapshot (and its id, now pointing nowhere). */
export async function pruneDeletedFoods(db: Db, now = new Date()) {
	const cutoff = new Date(now.getTime() - PURGE_AFTER_MS);
	// one transaction: a crash between the statements must not leave their layer or usage orphaned
	return db.transaction(async (tx) => {
		const gone = await tx
			.delete(foods)
			.where(
				and(
					isNotNull(foods.owner),
					eq(foods.source, "custom"),
					lt(foods.deletedAt, cutoff),
					sql`not exists (select 1 from ${savedMeals} where ${savedMeals.owner} = ${foods.owner} and ${savedMeals.items} @> jsonb_build_array(jsonb_build_object('foodId', ${foods.id})))`,
				),
			)
			.returning({ id: foods.id, owner: foods.owner });
		for (const f of gone) {
			if (!f.owner) continue;
			await tx
				.delete(foodServings)
				.where(
					and(eq(foodServings.owner, f.owner), eq(foodServings.foodId, f.id)),
				);
			await tx
				.delete(foodUsage)
				.where(and(eq(foodUsage.owner, f.owner), eq(foodUsage.foodId, f.id)));
		}
		return gone.length;
	});
}

/** Removes soft deleted saved meals a week after their delete, like lines. Entries logged from one keep
 * their snapshot (and its id, now pointing nowhere). */
export async function pruneDeletedMeals(db: Db, now = new Date()) {
	const gone = await db
		.delete(savedMeals)
		.where(lt(savedMeals.deletedAt, new Date(now.getTime() - PURGE_AFTER_MS)))
		.returning({ id: savedMeals.id });
	return gone.length;
}

export function createFoodService(owner: string, deps: FoodDeps): FoodService {
	const { db, person } = deps;
	const { format, timeZone, language } = person;
	/** whose foods, in which language: what the catalogue reads */
	const who = { owner, language };
	const now = deps.now ?? (() => new Date());
	const restoreAt = (iso: string | undefined) => restoreAtFrom(now(), iso);
	const background =
		deps.background ??
		((w: Promise<unknown>) => {
			void w;
		});
	const catalog = (): CatalogDeps => ({
		db,
		who,
		market: person.market,
		products: deps.products,
		now,
		background,
	});
	const ready = async () => {
		if (deps.ready) await deps.ready();
	};
	const today = () => diaryDay(now(), timeZone);
	const logDay = (day: string) => checkLogDay(day, now(), timeZone);
	/** the whole book: a recipe already logged or opened by its id is always readable */
	const book = deps.recipes ?? bookFor(language);

	// ---- loading

	async function loadSettings(q: Db = db): Promise<Settings> {
		const [row] = await q
			.select()
			.from(foodSettings)
			.where(eq(foodSettings.owner, owner));
		return readSettings(row?.settings, person.start);
	}

	async function entriesOf(days: Day[]): Promise<Entry[]> {
		if (days.length === 0) return [];
		const rows = await db
			.select()
			.from(entries)
			.where(
				and(
					eq(entries.owner, owner),
					inArray(entries.day, days),
					isNull(entries.deletedAt),
				),
			)
			.orderBy(entries.createdAt);
		return rows.map(entryFromRow);
	}

	async function entriesBetween(from: Day, to: Day): Promise<Entry[]> {
		const rows = await db
			.select()
			.from(entries)
			.where(
				and(
					eq(entries.owner, owner),
					gte(entries.day, from),
					lte(entries.day, to),
					isNull(entries.deletedAt),
				),
			)
			.orderBy(entries.createdAt);
		return rows.map(entryFromRow);
	}

	/** Usage events (logged entries of foods) since `days` ago, by creation time, deleted lines left
	 * out. Each says whether it came from a batch (a saved meal or a copy): recents weigh those half and
	 * never as "this meal" (engine rankRecents); frequents and the last quantity count them fully. */
	async function usagesSince(days: number) {
		const since = new Date(now().getTime() - days * 86_400_000);
		return db
			.select({
				foodId: entries.foodId,
				meal: entries.meal,
				quantity: entries.quantity,
				unit: entries.unit,
				servingId: entries.servingId,
				createdAt: entries.createdAt,
				batchId: entries.batchId,
			})
			.from(entries)
			.where(
				and(
					eq(entries.owner, owner),
					gte(entries.createdAt, since),
					isNull(entries.deletedAt),
					sql`${entries.foodId} is not null`,
				),
			)
			.then((rows) =>
				rows.map((r) => ({
					foodId: r.foodId,
					meal: r.meal as Meal,
					quantity: r.quantity,
					unit: r.unit as QuantityUnit,
					servingId: r.servingId,
					createdAt: r.createdAt.toISOString(),
					batch: r.batchId !== null,
				})),
			);
	}

	async function entryRow(id: string): Promise<EntryRow> {
		const [row] = await db
			.select()
			.from(entries)
			.where(
				and(
					eq(entries.id, id),
					eq(entries.owner, owner),
					isNull(entries.deletedAt),
				),
			);
		if (!row) throw new FoodError("not_found", "That entry is gone.");
		return row;
	}

	/** food_usage of these foods, recomputed from the owner's entries (inside the write's transaction). */
	async function refreshUsage(q: Db, foodIds: (string | null)[]) {
		const ids = [...new Set(foodIds.filter((x): x is string => Boolean(x)))];
		for (const foodId of ids) {
			const rows = await q
				.select({
					meal: entries.meal,
					quantity: entries.quantity,
					unit: entries.unit,
					servingId: entries.servingId,
					createdAt: entries.createdAt,
				})
				.from(entries)
				.where(
					and(
						eq(entries.owner, owner),
						eq(entries.foodId, foodId),
						isNull(entries.deletedAt),
					),
				)
				.orderBy(desc(entries.createdAt));
			const last = rows[0];
			if (!last) {
				await q
					.delete(foodUsage)
					.where(and(eq(foodUsage.owner, owner), eq(foodUsage.foodId, foodId)));
				continue;
			}
			const mealCounts: Record<string, number> = {};
			for (const r of rows) mealCounts[r.meal] = (mealCounts[r.meal] ?? 0) + 1;
			const values = {
				lastQuantity: last.quantity,
				lastUnit: last.unit,
				lastServingId: last.servingId,
				count: rows.length,
				lastUsedAt: last.createdAt,
				mealCounts,
			};
			await q
				.insert(foodUsage)
				.values({ owner, foodId, ...values })
				.onConflictDoUpdate({
					target: [foodUsage.owner, foodUsage.foodId],
					set: values,
				});
		}
	}

	async function dayViewOf(day: Day) {
		const settings = await loadSettings();
		const [list, marks, weight] = await Promise.all([
			entriesOf([day, addDays(day, -1)]),
			db
				.select()
				.from(dayMarks)
				.where(and(eq(dayMarks.owner, owner), eq(dayMarks.day, day))),
			db
				.select()
				.from(weights)
				.where(and(eq(weights.owner, owner), eq(weights.day, day))),
		]);
		const w = weight[0];
		return dayView({
			format,
			day,
			today: today(),
			entries: list.filter((e) => e.day === day),
			yesterday: list.filter((e) => e.day !== day),
			targets: targetsFor(day, settings.targetVersions),
			trackOnly: settings.trackOnly,
			markedComplete: marks[0]?.complete === true,
			weight: w
				? { day: w.day, kg: w.kg, createdAt: w.createdAt.toISOString() }
				: null,
		});
	}

	type MealUsage = Pick<SavedMealView, "uses" | "usesByMeal" | "lastUsedAt">;
	const NO_USE: MealUsage = { uses: 0, usesByMeal: {}, lastUsedAt: null };

	/** How often each saved meal was logged in the last 30 days, and at which meal: one use per log (a
	 * batch), deleted lines left out. */
	async function mealUsage(ids: string[]): Promise<Map<string, MealUsage>> {
		const out = new Map<string, MealUsage>();
		if (ids.length === 0) return out;
		const since = new Date(now().getTime() - MEAL_USES_DAYS * 86_400_000);
		const uses = sql<string>`coalesce(${entries.batchId}, ${entries.id})`;
		const rows = await db
			.select({
				savedMealId: entries.savedMealId,
				use: uses,
				meal: entries.meal,
				at: sql<Date>`max(${entries.createdAt})`.mapWith(
					(v: string | Date) => new Date(v),
				),
			})
			.from(entries)
			.where(
				and(
					eq(entries.owner, owner),
					inArray(entries.savedMealId, ids),
					gte(entries.createdAt, since),
					isNull(entries.deletedAt),
				),
			)
			.groupBy(entries.savedMealId, uses, entries.meal);
		for (const r of rows) {
			if (!r.savedMealId) continue;
			const u = out.get(r.savedMealId) ?? {
				uses: 0,
				usesByMeal: {},
				lastUsedAt: null,
			};
			const meal = r.meal as Meal;
			u.uses++;
			u.usesByMeal[meal] = (u.usesByMeal[meal] ?? 0) + 1;
			const at = r.at.toISOString();
			if (!u.lastUsedAt || at > u.lastUsedAt) u.lastUsedAt = at;
			out.set(r.savedMealId, u);
		}
		return out;
	}

	async function mealView(
		meal: SavedMeal,
		usage?: MealUsage,
	): Promise<SavedMealView> {
		const loaded = await loadFoods(
			db,
			who,
			meal.items.map((i) => i.foodId),
			{ includeDeleted: true },
		);
		const lines: SavedMealView["lines"] = [];
		for (const item of meal.items) {
			const f = loaded.get(item.foodId);
			if (!f) continue;
			let nutrients: Nutrients;
			try {
				nutrients = entryNutrients(
					f.food,
					item.quantity,
					item.unit,
					item.servingId,
				).nutrients;
			} catch {
				nutrients = scaleNutrients(f.food.per100, 0);
			}
			lines.push({
				item,
				food: hitFromFood(
					f.food,
					f.row.owner === owner
						? "mine"
						: f.row.source === "ciqual"
							? "ciqual"
							: "off_cache",
					lastUseFromRow(f.usage),
				),
				nutrients,
				...(f.row.deletedAt ? { deleted: true } : {}),
			});
		}
		return {
			...meal,
			...(usage ?? (await mealUsage([meal.id])).get(meal.id) ?? NO_USE),
			lines,
			totals: sumNutrients(lines.map((l) => l.nutrients)),
		};
	}

	async function savedMealRow(id: string): Promise<SavedMeal> {
		const [row] = await db
			.select()
			.from(savedMeals)
			.where(
				and(
					eq(savedMeals.id, id),
					eq(savedMeals.owner, owner),
					isNull(savedMeals.deletedAt),
				),
			);
		if (!row) throw new FoodError("not_found", "That saved meal is gone.");
		return {
			id: row.id,
			name: row.name,
			defaultMeal: (row.defaultMeal ?? null) as Meal | null,
			items: row.items,
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	/** Names of their saved meals (not deleted) that use the food, for "Used in 2 saved meals". */
	async function mealsUsing(foodId: string): Promise<string[]> {
		const rows = await db
			.select({ name: savedMeals.name })
			.from(savedMeals)
			.where(
				and(
					eq(savedMeals.owner, owner),
					isNull(savedMeals.deletedAt),
					sql`${savedMeals.items} @> ${JSON.stringify([{ foodId }])}::jsonb`,
				),
			)
			.orderBy(savedMeals.name);
		return rows.map((r) => r.name);
	}

	async function detailOf(f: LoadedFood): Promise<FoodDetail> {
		const lastUse = lastUseFromRow(f.usage);
		return {
			food: f.food,
			usedInMeals: await mealsUsing(f.food.id),
			lastUse,
			suggestion: suggestionFor(f.food, lastUse),
		};
	}

	/** Soft deleted lines of the owner back in place, in one transaction: within the Undo window, all or
	 * none. A line already back is returned as it is. */
	async function restoreLines(ids: string[]): Promise<Entry[]> {
		const unique = [...new Set(ids)];
		if (unique.length === 0) return [];
		if (unique.length > MAX_RESTORE)
			throw new FoodError("invalid", "Too many lines at once.");
		const rows = await db.transaction(async (tx) => {
			const found = await tx
				.select()
				.from(entries)
				.where(and(inArray(entries.id, unique), eq(entries.owner, owner)));
			if (found.length !== unique.length)
				throw new FoodError(
					"not_found",
					unique.length === 1
						? "That entry is gone."
						: "Some of those lines are gone.",
				);
			const t = now().getTime();
			if (
				found.some(
					(r) => r.deletedAt && t - r.deletedAt.getTime() > RESTORE_WINDOW_MS,
				)
			)
				throw new FoodError(
					"not_found",
					unique.length === 1
						? "That delete is too old to undo. Add the line again."
						: "That delete is too old to undo. Add the lines again.",
				);
			const back = found.some((r) => r.deletedAt)
				? await tx
						.update(entries)
						.set({ deletedAt: null })
						.where(
							and(
								inArray(entries.id, unique),
								eq(entries.owner, owner),
								sql`${entries.deletedAt} is not null`,
							),
						)
						.returning()
				: [];
			await refreshUsage(
				tx as unknown as Db,
				back.map((r) => r.foodId),
			);
			const byId = new Map(found.map((r) => [r.id, r]));
			for (const r of back) byId.set(r.id, r);
			return unique.map((id) => byId.get(id) as EntryRow);
		});
		return rows.map(entryFromRow);
	}

	/** Soft deletes lines matching `where` (owner scoped by the caller), usage refreshed; their ids. */
	async function softDelete(where: ReturnType<typeof and>) {
		return db.transaction(async (tx) => {
			const gone = await tx
				.update(entries)
				.set({ deletedAt: now() })
				.where(and(eq(entries.owner, owner), isNull(entries.deletedAt), where))
				.returning({ id: entries.id, foodId: entries.foodId });
			await refreshUsage(
				tx as unknown as Db,
				gone.map((g) => g.foodId),
			);
			return gone.map((g) => g.id);
		});
	}

	/** Inserts entries (already computed) and refreshes usage, in one transaction. */
	async function insertEntries(rows: (typeof entries.$inferInsert)[]) {
		await db.transaction(async (tx) => {
			if (rows.length) await tx.insert(entries).values(rows);
			await refreshUsage(
				tx as unknown as Db,
				rows.map((r) => r.foodId ?? null),
			);
		});
		return rows.map((r) => entryFromRow(r as EntryRow));
	}

	function entryInsert(
		food: Food,
		input: {
			day: Day;
			meal: Meal;
			quantity: number;
			unit: QuantityUnit;
			servingId: string | null;
		},
		at: Date,
		extra: {
			savedMealId?: string | null;
			recipeId?: string | null;
			batchId?: string | null;
		} = {},
	): typeof entries.$inferInsert & { createdAt: Date } {
		if (!food.complete) throw new FoodError("incomplete", valuesFirst(food));
		const servingId = input.unit === "serving" ? input.servingId : null;
		const { nutrients, amount } = compute(
			food,
			input.quantity,
			input.unit,
			servingId,
		);
		return {
			id: newId(),
			owner,
			day: input.day,
			meal: input.meal,
			foodId: food.id,
			// their short display name when they have one ("Beurre doux"): the line reads as they say it
			name: displayName(food),
			brand: food.brand,
			source: food.source,
			state: food.state,
			estimated: false,
			quantity: input.quantity,
			unit: input.unit,
			servingId,
			servingLabel: servingLabel(food, input.unit, servingId),
			amount,
			basis: food.basis,
			nutrients: storeNutrients(nutrients),
			savedMealId: extra.savedMealId ?? null,
			recipeId: extra.recipeId ?? null,
			batchId: extra.batchId ?? null,
			createdAt: at,
		};
	}

	async function ownCustomFood(id: string) {
		const [row] = await db
			.select()
			.from(foods)
			.where(
				and(eq(foods.id, id), eq(foods.owner, owner), isNull(foods.deletedAt)),
			);
		if (!row) {
			const [other] = await db
				.select({ id: foods.id })
				.from(foods)
				.where(and(eq(foods.id, id), isNull(foods.owner)));
			throw other
				? new FoodError(
						"invalid",
						"Only your own foods can be changed. Save a copy instead.",
					)
				: new FoodError("not_found", "That food is gone.");
		}
		return row;
	}

	// ---- recipes

	const asRecipe = (row: typeof ownRecipes.$inferSelect): Recipe => ({
		...row.recipe,
		id: row.id,
	});

	async function ownRecipeRow(id: string) {
		const [row] = await db
			.select()
			.from(ownRecipes)
			.where(and(eq(ownRecipes.id, id), eq(ownRecipes.owner, owner)));
		return row;
	}

	/** A recipe they can read and log: the book's, or one of their own. */
	async function findRecipe(id: string): Promise<Recipe> {
		const r = book.find((x) => x.id === id);
		if (r) return r;
		const row = isOwnRecipeId(id) ? await ownRecipeRow(id) : undefined;
		if (!row || row.deletedAt)
			throw new FoodError("not_found", "That recipe is not in the book.");
		return asRecipe(row);
	}

	let offeredBook: readonly Recipe[] | null = null;
	/** The book as it is offered to them: without the recipes that have something they never eat. */
	function offered(): readonly Recipe[] {
		offeredBook ??= withoutNever(book, person.neverEat);
		return offeredBook;
	}

	/** Every recipe they see: their own, latest first, then the book. */
	async function allRecipes(): Promise<Recipe[]> {
		const rows = await db
			.select()
			.from(ownRecipes)
			.where(and(eq(ownRecipes.owner, owner), isNull(ownRecipes.deletedAt)))
			.orderBy(desc(ownRecipes.createdAt));
		return [...rows.map(asRecipe), ...offered()];
	}

	/** What their layer says of each recipe: their own or the book's, their word on it, when they last had it. */
	async function recipeAbout(): Promise<(id: string) => RecipeAbout> {
		const [ratings, logged] = await Promise.all([
			db.select().from(recipeRatings).where(eq(recipeRatings.owner, owner)),
			db
				.select({ id: entries.recipeId, day: max(entries.day) })
				.from(entries)
				.where(
					and(
						eq(entries.owner, owner),
						isNotNull(entries.recipeId),
						isNull(entries.deletedAt),
					),
				)
				.groupBy(entries.recipeId),
		]);
		const rating = new Map(ratings.map((r) => [r.recipeId, r.rating]));
		const last = new Map(logged.map((l) => [l.id, l.day]));
		return (id) => ({
			own: isOwnRecipeId(id),
			rating: rating.get(id) ?? null,
			lastLogged: last.get(id) ?? null,
		});
	}

	async function viewOf(r: Recipe): Promise<RecipeView> {
		const [settings, foods, about] = await Promise.all([
			loadSettings(),
			recipeFoods([r]),
			recipeAbout(),
		]);
		const view = recipeView(r, foods, settings.equipment, about(r.id));
		if (!view)
			throw new FoodError("not_found", "That recipe is not available.");
		return view;
	}

	/** The foods of these recipes as they see them (their display name and layer on top), for the recipe
	 * engine; a food that is gone or incomplete is missing, so its recipe is left out. */
	async function recipeFoods(list: readonly Recipe[]): Promise<RecipeFoods> {
		// a food of theirs that was removed since stays in their recipe, as in a saved meal
		const loaded = await loadFoods(db, who, recipeFoodIds(list), {
			includeDeleted: true,
		});
		return (id) => {
			const f = loaded.get(id);
			if (!f?.food.complete) return undefined;
			return {
				food: f.food,
				hit: hitFromFood(
					f.food,
					f.row.owner === owner
						? "mine"
						: f.row.source === "ciqual"
							? "ciqual"
							: "off_cache",
					lastUseFromRow(f.usage),
				),
			};
		};
	}

	// ---- progress rows

	/** The first day progress(days) reads: "Is my target right?" reads the last 21 days whatever
	 * the range, so the earlier of the range's start and to − 20. */
	const progressSince = (days: number, to: Day): Day =>
		// the averages and the target check's window end yesterday while today is unfinished, so both can start one
		// day earlier than `days` (or 21) counted from today
		minDay(addDays(to, -days), addDays(to, -TARGET_WINDOW_DAYS));

	/** Weigh-ins are read this many days before `since`: the first ones start the trend. */
	const WEIGHT_LEAD_DAYS = 60;

	type ProgressRows = {
		settings: Settings;
		entries: Entry[];
		marks: { day: Day; complete: boolean }[];
		weights: { day: Day; kg: number; createdAt: Date }[];
		/** Their first logged day or weigh-in (the target check's window never starts before it), null with no data. */
		firstDataDay: Day | null;
	};

	/** Entries, day marks and weigh-ins from `since` to `to` (weigh-ins from 60 days earlier). */
	async function progressRows(since: Day, to: Day): Promise<ProgressRows> {
		const settings = await loadSettings();
		const [lines, marks, ws, first] = await Promise.all([
			entriesBetween(since, to),
			db
				.select()
				.from(dayMarks)
				.where(
					and(
						eq(dayMarks.owner, owner),
						gte(dayMarks.day, since),
						lte(dayMarks.day, to),
					),
				),
			db
				.select()
				.from(weights)
				.where(
					and(
						eq(weights.owner, owner),
						gte(weights.day, addDays(since, -WEIGHT_LEAD_DAYS)),
						lte(weights.day, to),
					),
				)
				.orderBy(weights.day),
			db.execute(
				sql`select least(
					(select min(${entries.day}) from ${entries} where ${entries.owner} = ${owner} and ${entries.deletedAt} is null),
					(select min(${weights.day}) from ${weights} where ${weights.owner} = ${owner})
				) as first`,
			),
		]);
		const firstRow = (
			(first as unknown as { rows?: { first: string | null }[] }).rows ??
			(first as unknown as { first: string | null }[])
		)[0];
		return {
			settings,
			entries: lines,
			marks,
			weights: ws,
			firstDataDay: firstRow?.first
				? String(firstRow.first).slice(0, 10)
				: null,
		};
	}

	/** The engine input of a `days` view, from rows read at least as far back as it needs: rows
	 * older than progress(days) would read are left out, so a bundle view equals progress(days). */
	function progressInputOf(
		days: number,
		to: Day,
		rows: ProgressRows,
	): ProgressInput {
		const since = progressSince(days, to);
		const weightsFrom = addDays(since, -WEIGHT_LEAD_DAYS);
		const { settings } = rows;
		return {
			format,
			from: addDays(to, -(days - 1)),
			to,
			// today is left out of the averages unless they marked it complete (engine)
			today: today(),
			entries: rows.entries.filter((e) => e.day >= since),
			weights: rows.weights
				.filter((w) => w.day >= weightsFrom)
				.map((w) => ({
					day: w.day,
					kg: w.kg,
					createdAt: w.createdAt.toISOString(),
				})),
			targetVersions: settings.targetVersions,
			marked: rows.marks
				.filter((m) => m.complete && m.day >= since)
				.map((m) => m.day),
			pace: settings.pace,
			trackOnly: settings.trackOnly,
			firstDataDay: rows.firstDataDay ?? undefined,
		};
	}

	// ---- the service

	const svc: FoodService = {
		async day(day) {
			await ready();
			return dayViewOf(day ? parseDay(day) : today());
		},

		async progress(q = {}) {
			await ready();
			const days = q.days ?? 7;
			if (![7, 28, 90, 365].includes(days))
				throw new FoodError("invalid", "Pick 7, 28, 90 or 365 days.");
			const to = q.to ? parseDay(q.to) : today();
			const rows = await progressRows(progressSince(days, to), to);
			return progressView(progressInputOf(days, to, rows));
		},

		async progressBundle(q = {}) {
			await ready();
			const to = q.to ? parseDay(q.to) : today();
			// one read for the three views: the year's rows; each view keeps what progress() reads
			const rows = await progressRows(progressSince(365, to), to);
			return {
				week: progressView(progressInputOf(7, to, rows)),
				month: progressView(progressInputOf(28, to, rows)),
				year: progressView(progressInputOf(365, to, rows)),
			};
		},

		async foods() {
			await ready();
			const meals = await db
				.select()
				.from(savedMeals)
				.where(and(eq(savedMeals.owner, owner), isNull(savedMeals.deletedAt)))
				.orderBy(savedMeals.name);
			// "my foods", one definition (contract FoodsView.mine): their custom foods, the foods they gave
			// house units to, and the foods of their saved meals
			const [customRows, layerRows] = await Promise.all([
				db
					.select({ id: foods.id })
					.from(foods)
					.where(and(eq(foods.owner, owner), isNull(foods.deletedAt))),
				db
					.select({ id: foodServings.foodId })
					.from(foodServings)
					.where(eq(foodServings.owner, owner)),
			]);
			const mineIds = new Set([
				...customRows.map((r) => r.id),
				...layerRows.map((r) => r.id),
				...meals.flatMap((m) => m.items.map((i) => i.foodId)),
			]);
			const usages = await usagesSince(60);
			// frequents never repeat a food already in "my foods"
			const frequent = frequentFoods(
				usages.filter((u) => !u.foodId || !mineIds.has(u.foodId)),
				now(),
				20,
			);
			const loaded = await loadFoods(db, who, [
				...mineIds,
				...frequent.map((f) => f.foodId),
			]);
			const mine: FoodHit[] = [];
			for (const id of mineIds) {
				const f = loaded.get(id);
				if (f) mine.push(hitFromFood(f.food, "mine", lastUseFromRow(f.usage)));
			}
			mine.sort(
				(a, b) =>
					a.name.localeCompare(b.name, language) || (a.id < b.id ? -1 : 1),
			);
			const freq: FoodHit[] = [];
			for (const r of frequent) {
				const f = loaded.get(r.foodId);
				if (f) freq.push(hitFromFood(f.food, "recent", r.lastUse));
			}
			const usage = await mealUsage(meals.map((m) => m.id));
			const views = await Promise.all(
				meals.map((m) =>
					mealView(
						{
							id: m.id,
							name: m.name,
							defaultMeal: (m.defaultMeal ?? null) as Meal | null,
							items: m.items,
							updatedAt: m.updatedAt.toISOString(),
						},
						usage.get(m.id) ?? NO_USE,
					),
				),
			);
			return { mine, savedMeals: views, frequent: freq };
		},

		async search(q) {
			await ready();
			const settings = await loadSettings();
			return searchFoods(catalog(), {
				query: q.query,
				remote: q.remote,
				limit: q.limit,
				weighMode: settings.weighMode,
			});
		},

		async recents(q = {}) {
			await ready();
			const meal = q.meal ? checkMeal(q.meal) : suggestMeal(now(), timeZone);
			const limit = q.limit ?? 20;
			const usages = await usagesSince(30);
			// what they pick themselves at this meal first (a yogurt at snack), ranked on those picks alone:
			// saved meal lines (several foods a log) would otherwise crowd them out of the top
			const direct = rankRecents(
				usages.filter((u) => !u.batch && u.meal === meal),
				meal,
				now(),
				Math.min(DIRECT_FIRST, limit),
			);
			const first = new Set(direct.map((r) => r.foodId));
			// then the rest: other meals, and saved meal lines at half weight (engine rankRecents)
			const ranked = [
				...direct,
				...rankRecents(
					usages.filter((u) => !u.foodId || !first.has(u.foodId)),
					meal,
					now(),
					limit - direct.length,
				),
			];
			const loaded = await loadFoods(
				db,
				who,
				ranked.map((r) => r.foodId),
			);
			const out: FoodHit[] = [];
			for (const r of ranked) {
				const f = loaded.get(r.foodId);
				// the last quantity counts every line, saved meals included (food_usage)
				if (f)
					out.push({
						...hitFromFood(
							f.food,
							"recent",
							lastUseFromRow(f.usage) ?? r.lastUse,
						),
						mealUses: r.mealUses,
					});
			}
			return out;
		},

		async lookupBarcode(raw) {
			await ready();
			return lookupBarcode(catalog(), raw);
		},

		async food(id) {
			await ready();
			return detailOf(await loadFood(db, who, id));
		},

		async entry(id) {
			await ready();
			const [row] = await db
				.select()
				.from(entries)
				.where(and(eq(entries.id, id), eq(entries.owner, owner)));
			if (!row) throw new FoodError("not_found", "That entry is gone.");
			const e = entryFromRow(row);
			return row.deletedAt ? { ...e, deleted: true } : e;
		},

		async savedMeal(id) {
			await ready();
			return mealView(await savedMealRow(id));
		},

		async settings() {
			await ready();
			return loadSettings();
		},

		async recipes() {
			await ready();
			const list = await allRecipes();
			const [settings, foods, about] = await Promise.all([
				loadSettings(),
				recipeFoods(list),
				recipeAbout(),
			]);
			const out: RecipeCard[] = [];
			for (const r of list) {
				const card = recipeCard(r, foods, settings.equipment, about(r.id));
				if (card) out.push(card);
			}
			return out;
		},

		async recipe(id) {
			await ready();
			return viewOf(await findRecipe(id));
		},

		async suggestRecipes(q = {}) {
			await ready();
			const at = now();
			const day =
				q.day === undefined ? diaryDay(at, timeZone) : parseDay(q.day);
			if (q.meal !== undefined) checkMeal(q.meal);
			const [recipes, settings, about, view, near] = await Promise.all([
				allRecipes(),
				loadSettings(),
				recipeAbout(),
				dayViewOf(day),
				entriesBetween(
					addDays(day, -SUGGEST.recentDays),
					addDays(day, SUGGEST.recentDays),
				),
			]);
			return suggestRecipes({
				format,
				timeZone,
				ask: q,
				at,
				view,
				recipes,
				foods: await recipeFoods(recipes),
				equipment: settings.equipment,
				about,
				near,
			});
		},

		// ---- writes

		async logFood(input) {
			await ready();
			const day = logDay(input.day);
			const meal = checkMeal(input.meal);
			const { food } = await loadFood(db, who, input.foodId);
			const row = entryInsert(
				food,
				{
					day,
					meal,
					quantity: input.quantity,
					unit: input.unit,
					servingId: input.servingId ?? null,
				},
				restoreAt(input.createdAt),
			);
			const [entry] = await insertEntries([row]);
			return entry as Entry;
		},

		async quickAdd(input) {
			await ready();
			const day = logDay(input.day);
			const meal = checkMeal(input.meal);
			const n = (v: number | null | undefined, what: string) => {
				if (v === null || v === undefined) return 0;
				if (!Number.isFinite(v) || v < 0 || v > 2000)
					throw new FoodError("invalid", `Check the ${what}.`);
				return v;
			};
			if (!Number.isFinite(input.kcal) || input.kcal < 0 || input.kcal > 20000)
				throw new FoodError("invalid", `Enter the ${format.energyUnit}.`);
			const nutrients: Nutrients = {
				kcal: input.kcal,
				protein: n(input.protein, "protein"),
				carbs: n(input.carbs, "carbs"),
				fat: n(input.fat, "fat"),
				fiber: null,
				sugars: null,
				satFat: null,
				salt: null,
			};
			const name = input.name?.trim() || "Quick add";
			const [entry] = await insertEntries([
				{
					id: newId(),
					owner,
					day,
					meal,
					foodId: null,
					name: name.slice(0, 120),
					brand: null,
					source: "quick",
					state: null,
					estimated: input.estimated === true,
					quantity: 1,
					unit: "serving",
					servingId: null,
					servingLabel: null,
					amount: null,
					basis: null,
					nutrients: storeNutrients(nutrients),
					savedMealId: null,
					recipeId: null,
					batchId: null,
					// no protein figure: counted as 0, and the day says "1 item without protein"
					proteinUnknown: input.protein === null || input.protein === undefined,
					// neither carbs nor fat given: both stored as 0 and shown as unknown (a typed 0 g stays 0 g)
					carbsFatUnknown: input.carbs == null && input.fat == null,
					createdAt: restoreAt(input.createdAt),
				},
			]);
			return entry as Entry;
		},

		async updateEntry(input) {
			await ready();
			const row = await entryRow(input.id);
			const set: Partial<typeof entries.$inferInsert> = {};
			if (input.day !== undefined) set.day = logDay(input.day);
			if (
				row.source !== "quick" &&
				(input.kcal !== undefined ||
					input.protein !== undefined ||
					input.carbs !== undefined ||
					input.fat !== undefined ||
					input.name !== undefined)
			)
				throw new FoodError(
					"invalid",
					`Only quick adds take ${format.energyUnit}; change the quantity instead.`,
				);
			if (input.meal !== undefined) set.meal = checkMeal(input.meal);
			if (row.source === "quick") {
				const old = entryFromRow(row).nutrients;
				const pick = (v: number | null | undefined, was: number) =>
					v === undefined ? was : (v ?? 0);
				const next: Nutrients = {
					...old,
					kcal: input.kcal ?? old.kcal,
					protein: pick(input.protein, old.protein),
					carbs: pick(input.carbs, old.carbs),
					fat: pick(input.fat, old.fat),
				};
				for (const k of ["kcal", "protein", "carbs", "fat"] as const)
					if (!Number.isFinite(next[k]) || next[k] < 0)
						throw new FoodError("invalid", "Values cannot be negative.");
				set.nutrients = storeNutrients(next);
				if (input.protein !== undefined)
					set.proteinUnknown = input.protein === null;
				// carbs and fat stay unknown until a number is given for either; clearing both makes them so
				if (input.carbs !== undefined || input.fat !== undefined) {
					const blank = (v: number | null | undefined) =>
						v === undefined ? row.carbsFatUnknown : v === null;
					set.carbsFatUnknown = blank(input.carbs) && blank(input.fat);
				}
				if (input.name !== undefined)
					set.name = input.name.trim().slice(0, 120) || "Quick add";
			} else if (
				input.quantity !== undefined ||
				input.unit !== undefined ||
				input.servingId !== undefined
			) {
				const quantity = input.quantity ?? row.quantity;
				const unit = (input.unit ?? row.unit) as QuantityUnit;
				const servingId =
					unit === "serving"
						? input.servingId !== undefined
							? input.servingId
							: row.servingId
						: null;
				checkQuantity(quantity);
				// The new amount from the snapshot when the portion is the same one; from the food's
				// current portions otherwise. The nutrients scale the snapshot: a food corrected since
				// never rewrites this line.
				let amount: number;
				let label: string | null = null;
				const basis = (row.basis ?? "100g") as Food["basis"];
				if (unit === "serving") {
					if (
						servingId === row.servingId &&
						row.unit === "serving" &&
						row.amount !== null &&
						row.quantity > 0
					) {
						amount = (row.amount / row.quantity) * quantity;
						label = row.servingLabel;
					} else {
						if (!row.foodId)
							throw new FoodError(
								"invalid",
								"This portion is not known for this food.",
							);
						const { food } = await loadFood(db, who, row.foodId, {
							includeDeleted: true,
						});
						const s = food.servings.find((x) => x.id === servingId);
						if (!s)
							throw new FoodError(
								"invalid",
								"This portion is not known for this food.",
							);
						amount = s.amount * quantity;
						label = s.label;
					}
				} else if (unit === baseUnit(basis)) {
					amount = quantity;
				} else if (basis === "100ml" && unit === "g") {
					// grams of a drink or an oil: ml = g ÷ density (engine)
					const food = row.foodId
						? (
								await loadFoods(db, who, [row.foodId], {
									includeDeleted: true,
								})
							).get(row.foodId)?.food
						: undefined;
					amount =
						quantity /
						foodDensity(
							food ?? {
								name: row.name,
								per100: scaleNutrients(
									entryFromRow(row).nutrients,
									row.amount && row.amount > 0 ? 100 / row.amount : 1,
								),
							},
						);
				} else {
					throw new FoodError("invalid", "This food is measured in g.");
				}
				if (amount > MAX_AMOUNT)
					throw new FoodError("invalid", "That quantity looks too large.");
				const old = entryFromRow(row);
				const per100 =
					row.amount && row.amount > 0
						? scaleNutrients(old.nutrients, 100 / row.amount)
						: old.nutrients;
				set.quantity = quantity;
				set.unit = unit;
				set.servingId = servingId;
				set.servingLabel = label;
				set.amount = amount;
				set.nutrients = storeNutrients(scaleNutrients(per100, amount / 100));
			}
			if (Object.keys(set).length === 0) return entryFromRow(row);
			const updated = await db.transaction(async (tx) => {
				const [u] = await tx
					.update(entries)
					.set(set)
					.where(and(eq(entries.id, row.id), eq(entries.owner, owner)))
					.returning();
				await refreshUsage(tx as unknown as Db, [row.foodId]);
				return u;
			});
			if (!updated) throw new FoodError("not_found", "That entry is gone.");
			return entryFromRow(updated);
		},

		async deleteEntry(id) {
			await ready();
			// soft: the row keeps its snapshot so Undo (restoreEntry) puts back the very same line
			await db.transaction(async (tx) => {
				const gone = await tx
					.update(entries)
					.set({ deletedAt: now() })
					.where(
						and(
							eq(entries.id, id),
							eq(entries.owner, owner),
							isNull(entries.deletedAt),
						),
					)
					.returning({ foodId: entries.foodId });
				if (gone.length === 0)
					throw new FoodError("not_found", "That entry is gone.");
				await refreshUsage(
					tx as unknown as Db,
					gone.map((g) => g.foodId),
				);
			});
		},

		async restoreEntry(id) {
			await ready();
			// a second tap on Undo finds the line already back: it is returned as it is
			const [back] = await restoreLines([id]);
			return back as Entry;
		},

		async clearMeal(input) {
			await ready();
			const day = parseDay(input.day);
			const meal = input.meal ? checkMeal(input.meal) : null;
			const ids = await softDelete(
				and(eq(entries.day, day), meal ? eq(entries.meal, meal) : undefined),
			);
			if (ids.length === 0)
				throw new FoodError(
					"not_found",
					meal
						? "Nothing to clear in that meal."
						: "Nothing to clear that day.",
				);
			return { ids };
		},

		async restoreEntries(ids) {
			await ready();
			return restoreLines(ids);
		},

		async moveMeal(input) {
			await ready();
			// both days are written to: the bounds of a write apply to each
			const day = logDay(input.day);
			const toDay = input.toDay ? logDay(input.toDay) : day;
			const from = checkMeal(input.from);
			const to = checkMeal(input.to);
			if (from === to && toDay === day)
				throw new FoodError("invalid", "Pick another meal or day.");
			const moved = await db.transaction(async (tx) => {
				const rows = await tx
					.update(entries)
					.set({ day: toDay, meal: to })
					.where(
						and(
							eq(entries.owner, owner),
							eq(entries.day, day),
							eq(entries.meal, from),
							isNull(entries.deletedAt),
						),
					)
					.returning();
				// a line's meal is in its food's usage (meal counts)
				await refreshUsage(
					tx as unknown as Db,
					rows.map((r) => r.foodId),
				);
				return rows;
			});
			if (moved.length === 0)
				throw new FoodError("not_found", "Nothing to move in that meal.");
			return moved
				.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
				.map(entryFromRow);
		},

		async deleteBatch(batchId) {
			await ready();
			return db.transaction(async (tx) => {
				const gone = await tx
					.update(entries)
					.set({ deletedAt: now() })
					.where(
						and(
							eq(entries.batchId, batchId),
							eq(entries.owner, owner),
							isNull(entries.deletedAt),
						),
					)
					.returning({ id: entries.id, foodId: entries.foodId });
				if (gone.length === 0)
					throw new FoodError("not_found", "Those entries are gone.");
				await refreshUsage(
					tx as unknown as Db,
					gone.map((g) => g.foodId),
				);
				return { ids: gone.map((g) => g.id) };
			});
		},

		async copyMeal(input) {
			await ready();
			const fromDay = parseDay(input.fromDay);
			const toDay = logDay(input.toDay);
			const fromMeal = checkMeal(input.fromMeal);
			const toMeal = checkMeal(input.toMeal);
			const source = (await entriesOf([fromDay])).filter(
				(e) => e.meal === fromMeal,
			);
			if (source.length === 0)
				throw new FoodError("not_found", "Nothing to copy in that meal.");
			const batchId = newId();
			const t0 = now().getTime();
			// their display name of the food today, when it has one (a line logged before they had it)
			const named = await loadFoods(
				db,
				who,
				source.flatMap((e) => (e.foodId ? [e.foodId] : [])),
				{ includeDeleted: true },
			);
			// a copy of the lines as they were: same snapshot, new day and meal
			return insertEntries(
				source.map((e, i) => ({
					id: newId(),
					owner,
					day: toDay,
					meal: toMeal,
					foodId: e.foodId,
					name: (e.foodId && named.get(e.foodId)?.food.aka?.trim()) || e.name,
					brand: e.brand,
					source: e.source,
					state: e.state,
					estimated: e.estimated,
					quantity: e.quantity,
					unit: e.unit,
					servingId: e.servingId,
					servingLabel: e.servingLabel,
					amount: e.amount,
					basis: e.basis,
					nutrients: storeNutrients(e.nutrients),
					savedMealId: e.savedMealId,
					recipeId: e.recipeId,
					batchId,
					proteinUnknown: e.proteinUnknown === true,
					carbsFatUnknown: e.carbsFatUnknown === true,
					createdAt: new Date(t0 + i),
				})),
			);
		},

		async logSavedMeal(input) {
			await ready();
			const day = logDay(input.day);
			const meal = checkMeal(input.meal);
			const scale = input.scale ?? 1;
			if (!Number.isFinite(scale) || scale <= 0 || scale > 10)
				throw new FoodError("invalid", "Pick a portion between 0 and 10.");
			const saved = await savedMealRow(input.savedMealId);
			// a custom food deleted since still logs from its stored values: deleting a food never
			// breaks the meals that use it
			const loaded = await loadFoods(
				db,
				who,
				saved.items.map((i) => i.foodId),
				{ includeDeleted: true },
			);
			const batchId = newId();
			const t0 = now().getTime();
			const rows = saved.items.map((item, i) => {
				const f = loaded.get(item.foodId);
				if (!f)
					throw new FoodError(
						"not_found",
						"A food of this meal is gone. Edit the meal first.",
					);
				return entryInsert(
					f.food,
					{
						day,
						meal,
						quantity: item.quantity * scale,
						unit: item.unit,
						servingId: item.servingId,
					},
					new Date(t0 + i),
					{ savedMealId: saved.id, batchId },
				);
			});
			return insertEntries(rows);
		},

		async logRecipe(input) {
			await ready();
			const day = logDay(input.day);
			const meal = checkMeal(input.meal);
			const portions = input.portions ?? 1;
			if (
				!Number.isFinite(portions) ||
				portions <= 0 ||
				portions > RECIPE_PORTIONS.max
			)
				throw new FoodError(
					"invalid",
					`Pick a number of portions above 0, at most ${RECIPE_PORTIONS.max}.`,
				);
			const recipe = await findRecipe(input.recipeId);
			// no method named: the one their card shows (the first they can cook, else the first)
			const method =
				input.methodId === undefined
					? shownMethod(recipe, (await loadSettings()).equipment)
					: recipe.methods.find((m) => m.id === input.methodId);
			if (!method)
				throw new FoodError(
					"not_found",
					"That way of cooking it is not in the recipe.",
				);
			// one ordinary line per ingredient (a food the method removes writes none), one batch
			const lines = portionLines(recipe, method, portions, input.changes);
			if (lines.length === 0)
				throw new FoodError("invalid", "Nothing is left of that recipe.");
			const loaded = await loadFoods(
				db,
				who,
				lines.map((l) => l.ingredient.foodId),
				{ includeDeleted: true },
			);
			const batchId = newId();
			const t0 = now().getTime();
			const rows = lines.map((l, i) => {
				const f = loaded.get(l.ingredient.foodId);
				if (!f)
					throw new FoodError("not_found", "That recipe is not available.");
				return entryInsert(
					f.food,
					{
						day,
						meal,
						quantity: l.quantity,
						unit: l.ingredient.unit,
						servingId: null,
					},
					new Date(t0 + i),
					{ recipeId: recipe.id, batchId },
				);
			});
			return insertEntries(rows);
		},

		async rateRecipe(input) {
			await ready();
			const recipe = await findRecipe(input.recipeId);
			if (input.rating === null)
				await db
					.delete(recipeRatings)
					.where(
						and(
							eq(recipeRatings.owner, owner),
							eq(recipeRatings.recipeId, recipe.id),
						),
					);
			else {
				const set = { rating: input.rating, updatedAt: now() };
				await db
					.insert(recipeRatings)
					.values({ owner, recipeId: recipe.id, ...set })
					.onConflictDoUpdate({
						target: [recipeRatings.owner, recipeRatings.recipeId],
						set,
					});
			}
			const {
				extras: _extras,
				methods: _methods,
				...card
			} = await viewOf(recipe);
			return card;
		},

		async saveRecipe(input) {
			await ready();
			const noCook = input.methods.every((m) => m.equipment.length === 0);
			const description = input.description?.trim();
			const recipe: Omit<Recipe, "id"> = {
				name: input.name.trim(),
				...(description ? { description } : {}),
				meals: input.meals,
				servings: input.servings,
				ingredients: input.ingredients,
				extras: input.extras,
				methods: input.methods,
				protein: input.protein,
				tags: [
					...(input.box ? (["box"] as const) : []),
					...(noCook ? (["no_cook"] as const) : []),
					...(input.vegetarian ? (["vegetarian"] as const) : []),
				],
			};
			const problem = ownRecipeProblem(recipe);
			if (problem) throw new FoodError("invalid", problem);
			// every ingredient a food they can log, measured the way its values are
			const ids = recipeFoodIds([{ ...recipe, id: "" }]);
			const loaded = await loadFoods(db, who, ids, { includeDeleted: true });
			for (const i of recipe.ingredients) {
				const f = loaded.get(i.foodId);
				if (!f) throw new FoodError("not_found", "That food is gone.");
				if (!f.food.complete)
					throw new FoodError("incomplete", valuesFirst(f.food));
				compute(f.food, i.quantity, i.unit, null);
			}
			if (input.id === undefined) {
				const id = `${OWN_RECIPE}${newId()}`;
				await db
					.insert(ownRecipes)
					.values({ id, owner, recipe, createdAt: now(), updatedAt: now() });
				return viewOf({ ...recipe, id });
			}
			const changed = await db
				.update(ownRecipes)
				.set({ recipe, updatedAt: now() })
				.where(
					and(
						eq(ownRecipes.id, input.id),
						eq(ownRecipes.owner, owner),
						isNull(ownRecipes.deletedAt),
					),
				)
				.returning({ id: ownRecipes.id });
			if (changed.length === 0)
				throw new FoodError(
					"not_found",
					"Only your own recipes can be changed. Save it as a new one instead.",
				);
			return viewOf({ ...recipe, id: input.id });
		},

		async deleteRecipe(id) {
			await ready();
			const gone = await db
				.update(ownRecipes)
				.set({ deletedAt: now() })
				.where(
					and(
						eq(ownRecipes.id, id),
						eq(ownRecipes.owner, owner),
						isNull(ownRecipes.deletedAt),
					),
				)
				.returning({ id: ownRecipes.id });
			if (gone.length === 0)
				throw new FoodError(
					"not_found",
					"Only your own recipes can be deleted.",
				);
		},

		async restoreRecipe(id) {
			await ready();
			const row = await ownRecipeRow(id);
			if (!row) throw new FoodError("not_found", "That recipe is gone.");
			if (row.deletedAt) {
				if (now().getTime() - row.deletedAt.getTime() > RESTORE_WINDOW_MS)
					throw new FoodError(
						"not_found",
						"That delete is too old to undo. Save the recipe again.",
					);
				await db
					.update(ownRecipes)
					.set({ deletedAt: null })
					.where(and(eq(ownRecipes.id, id), eq(ownRecipes.owner, owner)));
			}
			return viewOf(asRecipe(row));
		},

		async saveFood(input) {
			await ready();
			const per100: Nutrients = {
				kcal: input.per100.kcal,
				protein: input.per100.protein,
				carbs: input.per100.carbs,
				fat: input.per100.fat,
				fiber: input.per100.fiber ?? null,
				sugars: input.per100.sugars ?? null,
				satFat: input.per100.satFat ?? null,
				salt: input.per100.salt ?? null,
			};
			checkPer100(per100, format);
			const name = input.name.trim();
			if (!name) throw new FoodError("invalid", "Give the food a name.");
			if (input.basis !== "100g" && input.basis !== "100ml")
				throw new FoodError("invalid", "Pick per 100 g or per 100 ml.");
			const servings = input.servings ?? [];
			checkServings(servings);
			const defaultServingId =
				input.defaultServingId &&
				servings.some((s) => s.id === input.defaultServingId)
					? input.defaultServingId
					: null;

			let base: LoadedFood | null = null;
			if (input.baseFoodId)
				base = await loadFood(db, who, input.baseFoodId, {
					includeDeleted: true,
				});
			let barcode = input.barcode?.trim() || base?.food.barcode || null;
			if (barcode) {
				const scan = parseScan(barcode);
				if (scan.ok) barcode = scan.gtin;
				else if (scan.reason === "store_code" && "gtin" in scan)
					barcode = String(scan.gtin);
				else
					throw new FoodError("invalid", "That barcode does not look right.");
			}
			const brand = input.brand?.trim() || null;
			const at = now();
			const values = {
				name: name.slice(0, 160),
				brand,
				barcode,
				basis: input.basis,
				per100: storeNutrients(per100),
				servings,
				defaultServingId,
				complete: true,
				energyCheck: energyCheck(per100),
				state: input.state ?? null,
				searchText: searchText(name, brand),
				baseFoodId: input.baseFoodId ?? null,
				kcalOrigin: null,
				missingMacros: null,
				updatedAt: at,
			};
			let id: string;
			if (input.id) {
				await ownCustomFood(input.id);
				id = input.id;
				await db
					.update(foods)
					.set(values)
					.where(and(eq(foods.id, id), eq(foods.owner, owner)));
			} else {
				id = `custom:${newId()}`;
				await db.insert(foods).values({
					id,
					owner,
					source: "custom",
					imageUrl: base?.food.imageUrl ?? null,
					fetchedAt: null,
					deletedAt: null,
					...values,
				});
			}
			return (await loadFood(db, who, id)).food;
		},

		async deleteFood(id) {
			await ready();
			// soft: past lines keep their snapshot, saved meals keep computing from its stored values,
			// and restoreFood brings it back
			await ownCustomFood(id);
			await db
				.update(foods)
				.set({ deletedAt: now() })
				.where(and(eq(foods.id, id), eq(foods.owner, owner)));
		},

		async restoreFood(id) {
			await ready();
			const [row] = await db
				.select({ id: foods.id, deletedAt: foods.deletedAt })
				.from(foods)
				.where(and(eq(foods.id, id), eq(foods.owner, owner)));
			if (!row) throw new FoodError("not_found", "That food is gone.");
			if (
				row.deletedAt &&
				now().getTime() - row.deletedAt.getTime() > RESTORE_WINDOW_MS
			)
				throw new FoodError(
					"not_found",
					"That delete is too old to undo. Create the food again.",
				);
			if (row.deletedAt)
				await db
					.update(foods)
					.set({ deletedAt: null })
					.where(and(eq(foods.id, id), eq(foods.owner, owner)));
			return (await loadFood(db, who, id)).food;
		},

		async saveMeal(input) {
			await ready();
			const name = input.name.trim();
			if (!name) throw new FoodError("invalid", "Give the meal a name.");
			if (!input.items.length)
				throw new FoodError("invalid", "Add at least one food to the meal.");
			const defaultMeal = input.defaultMeal
				? checkMeal(input.defaultMeal)
				: null;
			// a food deleted since, already in this meal, stays (it computes from its stored values);
			// a deleted food is never added anew
			const kept = new Set(
				input.id
					? (await savedMealRow(input.id)).items.map((i) => i.foodId)
					: [],
			);
			const loaded = await loadFoods(
				db,
				who,
				input.items.map((i) => i.foodId),
				{ includeDeleted: true },
			);
			const items: SavedMealItem[] = input.items.map((i) => {
				const found = loaded.get(i.foodId);
				const f =
					found && (!found.row.deletedAt || kept.has(i.foodId))
						? found
						: undefined;
				if (!f)
					throw new FoodError("not_found", "A food of this meal is gone.");
				const servingId = i.unit === "serving" ? (i.servingId ?? null) : null;
				compute(f.food, i.quantity, i.unit, servingId);
				return {
					foodId: i.foodId,
					quantity: i.quantity,
					unit: i.unit,
					servingId,
				};
			});
			const at = now();
			let id: string;
			if (input.id) {
				await savedMealRow(input.id);
				id = input.id;
				await db
					.update(savedMeals)
					.set({ name: name.slice(0, 80), defaultMeal, items, updatedAt: at })
					.where(and(eq(savedMeals.id, id), eq(savedMeals.owner, owner)));
			} else {
				id = newId();
				await db.insert(savedMeals).values({
					id,
					owner,
					name: name.slice(0, 80),
					defaultMeal,
					items,
					createdAt: at,
					updatedAt: at,
				});
			}
			return mealView(await savedMealRow(id));
		},

		async deleteMeal(id) {
			await ready();
			// soft: restoreMeal brings back the same id, so its uses (lines pointing at it) still count
			const gone = await db
				.update(savedMeals)
				.set({ deletedAt: now() })
				.where(
					and(
						eq(savedMeals.id, id),
						eq(savedMeals.owner, owner),
						isNull(savedMeals.deletedAt),
					),
				)
				.returning({ id: savedMeals.id });
			if (gone.length === 0)
				throw new FoodError("not_found", "That saved meal is gone.");
		},

		async restoreMeal(id) {
			await ready();
			const [row] = await db
				.select({ deletedAt: savedMeals.deletedAt })
				.from(savedMeals)
				.where(and(eq(savedMeals.id, id), eq(savedMeals.owner, owner)));
			if (!row) throw new FoodError("not_found", "That saved meal is gone.");
			if (
				row.deletedAt &&
				now().getTime() - row.deletedAt.getTime() > RESTORE_WINDOW_MS
			)
				throw new FoodError(
					"not_found",
					"That delete is too old to undo. Save the meal again.",
				);
			if (row.deletedAt)
				await db
					.update(savedMeals)
					.set({ deletedAt: null })
					.where(and(eq(savedMeals.id, id), eq(savedMeals.owner, owner)));
			return mealView(await savedMealRow(id));
		},

		async setServings(input) {
			await ready();
			const loaded = await loadFood(db, who, input.foodId);
			checkServings(input.servings);
			// the source's own portions stay; these are their house units on top
			const own = input.servings;
			const all = mergeServings(loaded.row.servings ?? [], own);
			const [prev] = await db
				.select({ d: foodServings.defaultServingId })
				.from(foodServings)
				.where(
					and(
						eq(foodServings.owner, owner),
						eq(foodServings.foodId, input.foodId),
					),
				);
			// undefined keeps the default they had (when it still exists), null clears it
			const wanted =
				input.defaultServingId === undefined
					? (prev?.d ?? null)
					: input.defaultServingId;
			if (input.defaultServingId && !all.some((s) => s.id === wanted))
				throw new FoodError("invalid", "Pick one of the portions as default.");
			const values = {
				servings: own,
				defaultServingId:
					wanted && all.some((s) => s.id === wanted) ? wanted : null,
				updatedAt: now(),
			};
			await db
				.insert(foodServings)
				.values({ owner, foodId: input.foodId, ...values })
				.onConflictDoUpdate({
					target: [foodServings.owner, foodServings.foodId],
					set: values,
				});
			return detailOf(await loadFood(db, who, input.foodId));
		},

		async markDay(input) {
			await ready();
			const day = logDay(input.day);
			await db
				.insert(dayMarks)
				.values({ owner, day, complete: input.complete, updatedAt: now() })
				.onConflictDoUpdate({
					target: [dayMarks.owner, dayMarks.day],
					set: { complete: input.complete, updatedAt: now() },
				});
			return dayViewOf(day);
		},

		async logWeight(input) {
			await ready();
			const day = logDay(input.day);
			if (!weightInRange(input.kg))
				throw new FoodError(
					"invalid",
					`Enter a weight between ${format.fmtInt(format.weightOf(WEIGHT_KG.min))} and ${format.fmtInt(format.weightOf(WEIGHT_KG.max))} ${format.weightUnit}.`,
				);
			const at = now();
			const [row] = await db
				.insert(weights)
				.values({ owner, day, kg: input.kg, createdAt: at })
				.onConflictDoUpdate({
					target: [weights.owner, weights.day],
					set: { kg: input.kg, createdAt: at },
				})
				.returning();
			const w = row as typeof weights.$inferSelect;
			return {
				day: w.day,
				kg: w.kg,
				createdAt: w.createdAt.toISOString(),
			} satisfies WeightEntry;
		},

		async deleteWeight(day) {
			await ready();
			const d = parseDay(day);
			const gone = await db
				.delete(weights)
				.where(and(eq(weights.owner, owner), eq(weights.day, d)))
				.returning({ day: weights.day });
			if (gone.length === 0)
				throw new FoodError("not_found", "No weight on that day.");
		},

		async updateSettings(patch) {
			await ready();
			const current = await loadSettings();
			const next: Settings = {
				...current,
				pace: { ...current.pace, ...(patch.pace ?? {}) },
				reminders: { ...current.reminders, ...(patch.reminders ?? {}) },
			};
			if (patch.trackOnly !== undefined) next.trackOnly = patch.trackOnly;
			if (patch.equipment !== undefined)
				next.equipment = checkEquipment(patch.equipment);
			if (patch.weighMode !== undefined) {
				if (patch.weighMode !== "raw" && patch.weighMode !== "cooked")
					throw new FoodError("invalid", "Pick raw or cooked.");
				next.weighMode = patch.weighMode;
			}
			if (!["lose", "maintain", "gain"].includes(next.pace.goal))
				throw new FoodError("invalid", "Pick lose, maintain or gain.");
			if (
				!Number.isFinite(next.pace.percentPerWeek) ||
				next.pace.percentPerWeek < 0 ||
				next.pace.percentPerWeek > 2
			)
				throw new FoodError(
					"invalid",
					`Pick a pace between 0 and ${format.fmtPercent(0.02)} a week.`,
				);
			if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.reminders.time))
				throw new FoodError("invalid", "Use a time like 21:00.");
			if (
				patch.reminders?.time !== undefined &&
				next.reminders.time < REMINDER_EARLIEST
			)
				throw new FoodError("invalid", "Pick a time after 15:00.");
			if (patch.targets) {
				const from = patch.targetsFrom ? parseDay(patch.targetsFrom) : today();
				const base = targetsFor(from, current.targetVersions);
				const targets: Targets = { ...base, ...patch.targets };
				for (const k of ["kcal", "protein", "carbs", "fat"] as const) {
					const v = targets[k];
					if (v !== null && (!Number.isFinite(v) || v < 0 || v > 20000))
						throw new FoodError("invalid", "Check the targets.");
				}
				if (targets.kcal !== null && targets.kcal > 0 && targets.kcal < 800)
					throw new FoodError(
						"invalid",
						`A target under ${format.fmtKcal(800)} is not safe.`,
					);
				const versions: TargetVersion[] = current.targetVersions.filter(
					(v) => v.from !== from,
				);
				versions.push({ from, targets });
				versions.sort((a, b) => (a.from < b.from ? -1 : 1));
				next.targetVersions = versions;
				next.targets = (versions.at(-1) as TargetVersion).targets;
			} else if (patch.targetsFrom) parseDay(patch.targetsFrom);
			await db
				.insert(foodSettings)
				.values({ owner, settings: next, updatedAt: now() })
				.onConflictDoUpdate({
					target: foodSettings.owner,
					set: { settings: next, updatedAt: now() },
				});
			return next;
		},
	};
	return svc;
}
