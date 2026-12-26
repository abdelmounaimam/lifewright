// The tables of the migrations, described for typed queries. A new table is two edits: its CREATE TABLE
// in the next migration, its description here. src/db/db.test.ts fails until both agree.

import { sql } from "drizzle-orm";
import {
	boolean,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

import type { Recipe } from "#/food/contract";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("food");

const ts = (name: string) =>
	timestamp(name, { withTimezone: true, mode: "date" });

/** Foods: owner null for the global cache (Open Food Facts, Ciqual), the owner for custom foods. */
export const foods = db.table(
	"foods",
	{
		id: text("id").primaryKey(),
		owner: text("owner"),
		source: text("source").$type<"off" | "ciqual" | "custom">().notNull(),
		barcode: text("barcode"),
		/** a product: as its label says; Ciqual: in French */
		name: text("name").notNull(),
		/** Ciqual only: the same food in English */
		nameEn: text("name_en"),
		brand: text("brand"),
		basis: text("basis").$type<"100g" | "100ml">().notNull(),
		per100: jsonb("per100").$type<StoredNutrients>().notNull(),
		servings: jsonb("servings").$type<StoredServing[]>().notNull(),
		defaultServingId: text("default_serving_id"),
		imageUrl: text("image_url"),
		complete: boolean("complete").notNull(),
		energyCheck: text("energy_check")
			.$type<"ok" | "mismatch" | "unknown">()
			.notNull(),
		state: text("state"),
		searchText: text("search_text").notNull(),
		/** Ciqual only: searchText of the English name */
		searchTextEn: text("search_text_en"),
		baseFoodId: text("base_food_id"),
		/** where the kcal figure comes from (contract Food.kcalOrigin), null means the label */
		kcalOrigin: text("kcal_origin").$type<
			"label" | "kj_as_kcal" | "from_kj" | "estimated" | "missing"
		>(),
		/** macros missing at the source (contract Food.missingMacros), null when none */
		missingMacros:
			jsonb("missing_macros").$type<("kcal" | "protein" | "carbs" | "fat")[]>(),
		fetchedAt: ts("fetched_at"),
		updatedAt: ts("updated_at").notNull().defaultNow(),
		deletedAt: ts("deleted_at"),
	},
	(t) => [
		index("foods_barcode_idx").on(t.barcode),
		index("foods_owner_barcode_idx").on(t.owner, t.barcode),
		index("foods_source_idx").on(t.source),
	],
);

export type StoredNutrients = {
	kcal: number;
	protein: number;
	carbs: number;
	fat: number;
	fiber: number | null;
	sugars: number | null;
	satFat: number | null;
	salt: number | null;
};
export type StoredServing = { id: string; label: string; amount: number };

export const entries = db.table(
	"entries",
	{
		id: text("id").primaryKey(),
		owner: text("owner").notNull(),
		day: text("day").notNull(),
		meal: text("meal").notNull(),
		foodId: text("food_id"),
		name: text("name").notNull(),
		brand: text("brand"),
		source: text("source").notNull(),
		state: text("state"),
		estimated: boolean("estimated").notNull().default(false),
		quantity: doublePrecision("quantity").notNull(),
		unit: text("unit").notNull(),
		servingId: text("serving_id"),
		servingLabel: text("serving_label"),
		amount: doublePrecision("amount"),
		basis: text("basis"),
		nutrients: jsonb("nutrients").$type<StoredNutrients>().notNull(),
		savedMealId: text("saved_meal_id"),
		/** set when logged from a recipe, of the book or their own */
		recipeId: text("recipe_id"),
		batchId: text("batch_id"),
		/** a quick add without a protein figure */
		proteinUnknown: boolean("protein_unknown").notNull().default(false),
		/** a quick add whose carbs and fat were not given, both stored as 0 */
		carbsFatUnknown: boolean("carbs_fat_unknown").notNull().default(false),
		createdAt: ts("created_at").notNull().defaultNow(),
		/** soft delete: Undo (restoreEntry) brings the line back within 24 h; reads skip it */
		deletedAt: ts("deleted_at"),
	},
	(t) => [
		index("entries_owner_day_idx").on(t.owner, t.day),
		index("entries_owner_batch_idx").on(t.owner, t.batchId),
		index("entries_owner_food_idx").on(t.owner, t.foodId),
		// recents and frequents read their live lines by creation time
		index("entries_owner_created_live_idx")
			.on(t.owner, t.createdAt)
			.where(sql`${t.deletedAt} is null`),
		// "when did they last cook this": their live lines of a recipe
		index("entries_owner_recipe_live_idx")
			.on(t.owner, t.recipeId)
			.where(sql`${t.recipeId} is not null and ${t.deletedAt} is null`),
	],
);

export const foodUsage = db.table(
	"food_usage",
	{
		owner: text("owner").notNull(),
		foodId: text("food_id").notNull(),
		lastQuantity: doublePrecision("last_quantity").notNull(),
		lastUnit: text("last_unit").notNull(),
		lastServingId: text("last_serving_id"),
		count: integer("count").notNull(),
		lastUsedAt: ts("last_used_at").notNull(),
		mealCounts: jsonb("meal_counts").$type<Record<string, number>>().notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.foodId] })],
);

export type StoredMealItem = {
	foodId: string;
	quantity: number;
	unit: "g" | "ml" | "serving";
	servingId: string | null;
};

export const savedMeals = db.table(
	"saved_meals",
	{
		id: text("id").primaryKey(),
		owner: text("owner").notNull(),
		name: text("name").notNull(),
		defaultMeal: text("default_meal"),
		items: jsonb("items").$type<StoredMealItem[]>().notNull(),
		createdAt: ts("created_at").notNull().defaultNow(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
		/** soft delete: Undo (restoreMeal) brings back the same id; reads skip it */
		deletedAt: ts("deleted_at"),
	},
	(t) => [index("saved_meals_owner_idx").on(t.owner)],
);

export const weights = db.table(
	"weights",
	{
		owner: text("owner").notNull(),
		day: text("day").notNull(),
		kg: doublePrecision("kg").notNull(),
		createdAt: ts("created_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.day] })],
);

export const foodSettings = db.table("food_settings", {
	owner: text("owner").primaryKey(),
	settings: jsonb("settings").$type<unknown>().notNull(),
	updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const foodServings = db.table(
	"food_servings",
	{
		owner: text("owner").notNull(),
		foodId: text("food_id").notNull(),
		servings: jsonb("servings").$type<StoredServing[]>().notNull(),
		defaultServingId: text("default_serving_id"),
		/** their layer over the food: null means the food's own value */
		state: text("state"),
		/** their words for the food, searched too ("chips" for a brand's oven chips) */
		searchText: text("search_text"),
		/** their short display name for the food ("Peanut butter"), null means its own name */
		aka: text("aka"),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.foodId] })],
);

export const dayMarks = db.table(
	"day_marks",
	{
		owner: text("owner").notNull(),
		day: text("day").notNull(),
		complete: boolean("complete").notNull(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.day] })],
);

/** Their word on a recipe of the book or their own. */
export const recipeRatings = db.table(
	"recipe_ratings",
	{
		owner: text("owner").notNull(),
		recipeId: text("recipe_id").notNull(),
		rating: text("rating").$type<"keep" | "drop">().notNull(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.recipeId] })],
);

/** Their own recipes: the contract's Recipe without its id. */
export const ownRecipes = db.table(
	"own_recipes",
	{
		id: text("id").primaryKey(),
		owner: text("owner").notNull(),
		recipe: jsonb("recipe").$type<Omit<Recipe, "id">>().notNull(),
		createdAt: ts("created_at").notNull().defaultNow(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
		/** soft delete: restoreRecipe brings back the same id; reads skip it */
		deletedAt: ts("deleted_at"),
	},
	(t) => [index("own_recipes_owner_idx").on(t.owner)],
);

export const remoteSearchCache = db.table("remote_search_cache", {
	queryKey: text("query_key").primaryKey(),
	foodIds: jsonb("food_ids").$type<string[]>().notNull(),
	fetchedAt: ts("fetched_at").notNull().defaultNow(),
});

export const tables = {
	foods,
	entries,
	foodUsage,
	savedMeals,
	weights,
	foodSettings,
	foodServings,
	dayMarks,
	recipeRatings,
	ownRecipes,
	remoteSearchCache,
};
