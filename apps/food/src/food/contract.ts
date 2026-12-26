// The contract between the parts of the app:
//   engine   (src/food/engine/*)   pure functions: entries and foods in, views out. No I/O, no Date.now().
//   sources  (src/food/sources/*)  Open Food Facts, Ciqual, a deterministic mock. Fetch and normalise only.
//   data     (src/server/food/*)   Postgres, food cache, the FoodService implementation, server functions.
//   screens  (src/components/food/*, src/routes/_app/*) call the server functions only.
//   mcp      (src/server/mcp/tools/*) tools that call the same FoodService as the screens (parity).
// Days are "YYYY-MM-DD" where the person is (their time zone, from the profile). Energy is kept in kcal,
// body weight in kg, food in grams or ml: only engine/format.ts turns them into kJ or lb.
// Nutrient values are plain numbers, never rounded in storage; rounding happens at display (engine/format.ts).

export type Day = string; // YYYY-MM-DD
export type Iso = string; // ISO 8601 timestamp

// ---------------------------------------------------------------------------------------------
// Nutrients
// ---------------------------------------------------------------------------------------------

/** The four values every food must have. Per 100 g or 100 ml on a Food, absolute on an Entry. */
export interface Macros {
	kcal: number;
	protein: number; // g
	carbs: number; // g (available carbohydrates, as on French labels)
	fat: number; // g
}

/** Optional extras shown in the product sheet when known. null = unknown, never 0 by default. */
export interface Extras {
	fiber: number | null;
	sugars: number | null;
	satFat: number | null;
	salt: number | null; // g
}

export type Nutrients = Macros & Extras;

export const MACRO_KEYS = ["kcal", "protein", "carbs", "fat"] as const;
export const EXTRA_KEYS = ["fiber", "sugars", "satFat", "salt"] as const;

// ---------------------------------------------------------------------------------------------
// Foods
// ---------------------------------------------------------------------------------------------

export type FoodSource =
	| "off" // Open Food Facts, global cache, id "off:<gtin>"
	| "ciqual" // ANSES Ciqual generic food, global, id "ciqual:<alim_code>"
	| "custom"; // made by the owner (a recipe, a label typed by hand, a corrected product), id "custom:<uuid>"

/** "100g" for solids, "100ml" for drinks. Entries are then in g or ml respectively. */
export type Basis = "100g" | "100ml";

/** A named portion. grams is in the food's base unit (g, or ml for a 100ml food). */
export interface Serving {
	id: string; // stable within the food: "serving" (label serving), "piece", "pot", "custom:<n>"...
	label: string; // "1 pot (125 g)", "1 slice (30 g)"
	amount: number; // in g or ml
}

export type EnergyCheck =
	| "ok" // kcal within tolerance of 4*protein + 4*carbs + 9*fat (+2*fiber when known)
	| "mismatch" // outside tolerance: show the label value, flag it in the product sheet
	| "unknown"; // a macro is missing

/** They weigh raw or dry; a wrong state is the costliest error, so it is always visible. */
export type FoodState = "raw" | "dry" | "cooked" | "frozen" | "drained" | null;

export interface Food {
	id: string; // "off:5013665115717" | "ciqual:25602" | "custom:…"
	source: FoodSource;
	/** Ciqual: in French or in English, as they read (language.ts). Untrusted when source = "off". */
	name: string;
	/** Ciqual: the same food in the other of the two languages. Matched like the name, never shown. */
	otherName?: string | null;
	brand: string | null;
	barcode: string | null; // normalised GTIN (13 digits, see barcode.ts), null for Ciqual
	basis: Basis;
	per100: Nutrients; // values per 100 g or 100 ml
	servings: Serving[]; // may be empty
	defaultServingId: string | null;
	imageUrl: string | null; // OFF front image (small), never proxied
	/** false when one of the four macros is missing at the source: the food cannot be logged until completed. */
	complete: boolean;
	energyCheck: EnergyCheck;
	/** Their short display name for it ("Peanut butter", "The green yoghurt"): shown on rows,
	 * snapshotted on entries and spoken by MCP; the source name stays in the food sheet. */
	aka?: string | null;
	/** g per ml for a "100ml" food, so it can also be weighed in grams (oils 0.92). null = 1. */
	density?: number | null;
	/** Where the kcal figure comes from: "kj_as_kcal" was corrected, "estimated" computed from macros.
	 * Absent means "label". */
	kcalOrigin?: "label" | "kj_as_kcal" | "from_kj" | "estimated" | "missing";
	/** Macros missing at the source (stored as 0 while complete is false): the completion form asks for these. */
	missingMacros?: (keyof Macros)[];
	/** Preparation state, from the Ciqual name or set on a custom food; shown as a chip. */
	state: FoodState;
	updatedAt: Iso;
}

/** A row in a search result list, recents or frequents. Small on purpose (screens and MCP). */
export interface FoodHit {
	id: string;
	source: FoodSource;
	name: string;
	brand: string | null;
	basis: Basis;
	kcalPer100: number | null;
	proteinPer100: number | null;
	imageUrl: string | null;
	complete: boolean;
	state: FoodState;
	/** The owner's last use, to prefill the quantity: "150 g" or "1 pot (125 g)". */
	lastUse: LastUse | null;
	/** Ciqual: the same food in the other language, matched like the name. */
	otherName?: string | null;
	/** Their short name for this food ("chips" for a brand's oven chips), searched too. */
	aka?: string | null;
	/** Their own search words on their layer ("large wheat wraps"): matched like a name of their own by MCP. */
	ownWords?: string | null;
	/** Default serving, so a row can say "1 portion (200 g)" and the form can start from it. */
	defaultServing?: Serving | null;
	/** recents(): their uses of it at the asked meal (30 days), so the sheet can say "Recent at lunch". */
	mealUses?: number;
	/** Why it is listed: used in search to order and label rows. */
	origin: "mine" | "recent" | "ciqual" | "off_cache" | "off_remote";
}

export interface LastUse {
	quantity: number;
	unit: QuantityUnit;
	servingId: string | null;
	/** Label of that serving ("1 pot (125 g)"), when the last use was by serving. */
	servingLabel?: string | null;
	at: Iso;
	count: number; // how many times they logged it
}

export type BarcodeResult =
	| { status: "found"; food: Food; lastUse: LastUse | null }
	| { status: "incomplete"; food: Food } // known product, macros missing: open the completion form prefilled
	| { status: "not_found"; barcode: string } // open the "new food from the label" form with the barcode
	| { status: "invalid"; raw: string } // not a food GTIN (bad check digit, unsupported QR)
	| { status: "store_code"; barcode: string } // in-store weighed item (prefix 02, 20 to 29): search by name
	| { status: "unavailable"; barcode: string }; // Open Food Facts down or rate limited, and not in cache

// ---------------------------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------------------------

export const MEALS = [
	{ id: "breakfast", label: "Breakfast" },
	{ id: "lunch", label: "Lunch" },
	{ id: "snack", label: "Snack" },
	{ id: "dinner", label: "Dinner" },
] as const;
export type Meal = (typeof MEALS)[number]["id"];

/** "g" and "ml" are the base units; "serving" means quantity * serving.amount. */
export type QuantityUnit = "g" | "ml" | "serving";

export interface Entry {
	id: string;
	day: Day;
	meal: Meal;
	/** null for a quick add (kcal and macros typed directly). */
	foodId: string | null;
	/** Snapshot at log time, so history never changes when a food is corrected later. */
	name: string;
	brand: string | null;
	source: FoodSource | "quick";
	state: FoodState;
	/** Quick add typed as an approximation ("about 900 kcal"). */
	estimated: boolean;
	/** Quick add without a protein figure: protein counts as 0 but the day says "1 item without protein". */
	proteinUnknown?: boolean;
	/** Quick add whose carbs and fat were not given (stored as 0): shown as unknown, never as 0 g. */
	carbsFatUnknown?: boolean;
	quantity: number;
	unit: QuantityUnit;
	servingId: string | null;
	servingLabel: string | null;
	/** Resolved amount in g or ml (quantity * serving.amount for servings); null for a quick add. */
	amount: number | null;
	basis: Basis | null;
	/** Absolute nutrients for this entry, computed at log time (engine.entryNutrients). */
	nutrients: Nutrients;
	createdAt: Iso;
	/** Set when logged from a saved meal, to group and undo together. */
	savedMealId: string | null;
	/** Set when logged from a recipe, of the book or their own (Recipe.id). */
	recipeId: string | null;
	batchId: string | null;
}

export interface SavedMealItem {
	foodId: string;
	quantity: number;
	unit: QuantityUnit;
	servingId: string | null;
}

export interface SavedMeal {
	id: string;
	name: string; // "Breakfast usual"
	defaultMeal: Meal | null;
	items: SavedMealItem[];
	updatedAt: Iso;
}

/** SavedMeal with its foods resolved, for display and logging. */
export interface SavedMealView extends SavedMeal {
	/** Times logged in the last 30 days, and at which meal: the add sheet ranks saved meals like recents. */
	uses: number;
	usesByMeal: Partial<Record<Meal, number>>;
	lastUsedAt: Iso | null;
	lines: {
		item: SavedMealItem;
		food: FoodHit;
		nutrients: Nutrients;
		/** a custom food they deleted since: the meal keeps it with its values */
		deleted?: boolean;
	}[];
	totals: Nutrients;
}

export interface WeightEntry {
	day: Day;
	kg: number;
	createdAt: Iso;
}

export interface Targets {
	kcal: number | null; // null = journal only, no "left" figure
	protein: number | null; // g
	carbs: number | null; // g, optional
	fat: number | null; // g, optional
}

/** Targets are versioned by date: a change applies from `from`, past days read against the target of their time. */
export interface TargetVersion {
	from: Day;
	targets: Targets;
}

export type PaceGoal = "lose" | "maintain" | "gain";

export interface Settings {
	/** Current targets (the latest version). */
	targets: Targets;
	targetVersions: TargetVersion[]; // oldest first, never empty
	/** Hides targets and "left" everywhere: they only want to see what they eat. */
	trackOnly: boolean;
	/** Search ranks raw/dry/frozen/drained above cooked when "raw". */
	weighMode: "raw" | "cooked";
	pace: { goal: PaceGoal; percentPerWeek: number };
	reminders: { daily: boolean; time: string /* "21:00" */ };
	/** Their kitchen: a recipe with no method they can cook is flagged (RecipeCard.canCook), never hidden. */
	equipment: Equipment[];
}

/** No target until they give one: the app then shows what they ate, and no "left". */
export const DEFAULT_TARGETS: Targets = {
	kcal: null,
	protein: null,
	carbs: null,
	fat: null,
};

/** The first version of the targets starts here: before any day they can log. */
export const FIRST_DAY: Day = "2000-01-01";

/** What an account starts with, before their answers (src/server/food/me.ts) and their changes. */
export const DEFAULT_SETTINGS: Settings = {
	targets: DEFAULT_TARGETS,
	targetVersions: [{ from: FIRST_DAY, targets: DEFAULT_TARGETS }],
	trackOnly: false,
	weighMode: "raw",
	pace: { goal: "maintain", percentPerWeek: 0.5 },
	reminders: { daily: false, time: "21:00" },
	// a new owner sees the whole book as cookable
	equipment: ["pan", "pot", "microwave", "oven", "air_fryer"],
};

/** Complete if marked by hand, or at least 2 meals with a line and kcal >= 50 % of target. */
export type DayStatus = "complete" | "partial" | "empty";

// ---------------------------------------------------------------------------------------------
// Recipes: a book shipped with the app (src/food/recipes/book.ts), the same for every owner, read
// only, plus each owner's layer: the recipes of their own (same shape, id "my-<uuid>", foods of any
// source) and what they keep or do not want suggested. What they never eat (engine/never.ts) leaves the
// book and the ideas. Ingredients point to foods, so kcal and macros
// are computed, never typed. Logging a recipe writes one ordinary entry per ingredient, grouped by a
// batch id (like a saved meal). The book's rules: engine/recipes.ts bookProblems, run on the real book
// by a test; their own recipes: ownRecipeProblem.
// ---------------------------------------------------------------------------------------------

export const EQUIPMENT = [
	{ id: "pan", label: "Pan" },
	{ id: "pot", label: "Pot" },
	{ id: "microwave", label: "Microwave" },
	{ id: "oven", label: "Oven" },
	{ id: "air_fryer", label: "Air fryer" },
] as const;
export type Equipment = (typeof EQUIPMENT)[number]["id"];

/** Quantities are for the whole recipe (all its servings), weighed as the food's state says (raw, dry, drained). */
export interface RecipeIngredient {
	foodId: string; // in the book: always "ciqual:<code>"; in their own recipes: any food of theirs
	quantity: number;
	unit: "g" | "ml";
	/** Short name shown in the recipe ("Chicken breast"); default: the food's name. */
	label?: string;
	/** "in strips", "frozen" */
	note?: string;
}

export interface RecipeMethod {
	id: string; // "pan", "oven", "air-fryer", "no-cook"...
	label: string; // "In a pan"
	equipment: Equipment[]; // everything it needs; empty = no cooking
	prepMinutes: number;
	cookMinutes: number;
	steps: string[];
	/** This method's own quantities: same foodId replaces the base ingredient, quantity 0 removes it, a new foodId is added. */
	adjust?: RecipeIngredient[];
}

export const RECIPE_PROTEINS = [
	"chicken",
	"beef",
	"turkey",
	"fish",
	"eggs",
	"dairy",
	"legumes",
] as const;
export type RecipeProtein = (typeof RECIPE_PROTEINS)[number];
export type RecipeTag =
	| "box" /* keeps a day and reheats well */
	| "no_cook"
	| "vegetarian";

export interface Recipe {
	id: string; // kebab-case slug, stable forever: entries keep it
	name: string;
	description?: string; // one line
	meals: Meal[]; // where it fits
	servings: number;
	ingredients: RecipeIngredient[];
	/** Not tracked: spices, salt, water, herbs. */
	extras: string[];
	methods: RecipeMethod[]; // at least one; the first is the reference
	protein: RecipeProtein;
	tags: RecipeTag[];
}

/** Their word on a recipe: "keep" is suggested first, "drop" is never suggested (still in the book). */
export type RecipeRating = "keep" | "drop";

/** What the owner's layer says of a recipe. */
export interface RecipeAbout {
	/** one of their own recipes, not the book's */
	own: boolean;
	rating: RecipeRating | null;
	/** the last day one of its lines is logged (up to tomorrow), null if never */
	lastLogged: Day | null;
}

/** A row of the book, for the owner who asks (their equipment decides canCook and the method shown). */
export interface RecipeCard extends RecipeAbout {
	id: string;
	name: string;
	description: string | null;
	meals: Meal[];
	servings: number;
	protein: RecipeProtein;
	tags: RecipeTag[];
	/** false when none of its methods fits their equipment. */
	canCook: boolean;
	/** The method shown: the first they can cook, else the first. */
	methodId: string;
	/** prep + cook of that method. */
	minutes: number;
	/** One serving, with that method. */
	perServing: Nutrients;
	/** Equipment of that method (to say what is missing when canCook is false). */
	equipment: Equipment[];
}

export interface RecipeMethodView extends Omit<RecipeMethod, "adjust"> {
	canCook: boolean;
	/** The ingredients of this method (base list with adjust applied), whole recipe. */
	lines: {
		ingredient: RecipeIngredient;
		food: FoodHit;
		nutrients: Nutrients;
	}[];
	totals: Nutrients; // whole recipe
	perServing: Nutrients;
}

export interface RecipeView extends RecipeCard {
	extras: string[];
	methods: RecipeMethodView[];
}

/** What to cook next (engine/suggest.ts): the same answer for the Today screen and the connector. */
export interface RecipeSuggestions {
	day: Day;
	meal: Meal;
	/** This meal's share of what is left that day; null figures without a target or with Track only. */
	budget: { kcal: number | null; protein: number | null };
	/** Best first. Empty when no recipe fits what was asked. */
	picks: RecipeSuggestion[];
	/** Words of `have` that no recipe of this meal uses. */
	unmatched: string[];
	/** More recipes fit than the picks (asking again with their ids in `exclude` gives others). */
	more: boolean;
}

export interface RecipeSuggestion {
	/** Shown with the method that fits (their kitchen, the time asked). */
	card: RecipeCard;
	/** One or two short neutral phrases: why this one ("uses your chicken", "ready in 15 min"). */
	reasons: string[];
	/** The words of `have` it uses. */
	uses: string[];
}

// ---------------------------------------------------------------------------------------------
// Views (engine outputs, what screens and MCP read)
// ---------------------------------------------------------------------------------------------

export interface MealBlock {
	meal: Meal;
	label: string;
	entries: Entry[];
	totals: Nutrients;
}

export interface DayView {
	day: Day;
	isToday: boolean;
	totals: Nutrients;
	targets: Targets;
	/** target minus eaten; null when no target. Negative means over (shown neutral, never red). */
	left: { kcal: number | null; protein: number | null };
	/** 0..1+ shares of target, null without target. */
	progress: {
		kcal: number | null;
		protein: number | null;
		carbs: number | null;
		fat: number | null;
	};
	meals: MealBlock[]; // always the four, in MEALS order, possibly empty
	entryCount: number;
	status: DayStatus;
	markedComplete: boolean;
	/** Entries whose protein is unknown. */
	proteinUnknownCount: number;
	/** Whether this day counts in the averages and the target check: a past complete day, or today once
	 * marked by hand (an unfinished today would pull averages down). Today, Progress and the tools read it. */
	countsInAverages: boolean;
	trackOnly: boolean;
	/** Meals that were logged the day before and are empty today: offer "Copy yesterday's lunch". */
	copyableFromYesterday: Meal[];
	weight: WeightEntry | null;
	/** One short neutral sentence for the top of the day and for voice: "1,430 kcal eaten, 570 left. Protein 71 g of 95." */
	summary: string;
}

export interface DayPoint {
	day: Day;
	status: DayStatus;
	targetKcal: number | null; // target in effect that day
	targetProtein: number | null; // protein target in effect that day
	/** The DayView.countsInAverages rule for this day (today unmarked: false). */
	countsInAverages?: boolean;
	kcal: number;
	protein: number;
	carbs: number;
	fat: number;
	weightKg: number | null;
	trendKg: number | null; // smoothed weight
}

export interface ProgressView {
	range: { from: Day; to: Day; days: number };
	points: DayPoint[]; // one per calendar day in range, oldest first
	completeDays: number;
	/** Averages over complete days only; null with fewer than 4 complete days. */
	average: {
		kcal: number | null;
		protein: number | null;
		carbs: number | null;
		fat: number | null;
	};
	targets: Targets;
	weight: {
		latestKg: number | null;
		trendKg: number | null;
		/** Trend change over the range in kg (negative = down), null if fewer than 2 weigh-ins. */
		changeKg: number | null;
		/** kg per week (slope over the last 21 days), null if not enough data. */
		ratePerWeek: number | null;
		weighIns: number;
	};
	/** 7 day protein average / trend weight; null without both. */
	proteinPerKg: number | null;
	/** Signals on the data or the protein, at most two, amber. Never about eating more. */
	signals: { id: "low_average" | "low_protein"; message: string }[];
	/** "Is my target right?": null fields with a reason until the conditions are met. */
	targetCheck: TargetCheck;
	/** Track only is on: no target lines, no "left" anywhere. */
	trackOnly: boolean;
	/** Plain sentences, neutral, for the card and voice. */
	summary: string;
}

export interface TargetCheck {
	ready: boolean;
	/** Plus or minus, in kcal: max(150, 1.96 x standard error of the weight slope x 7,700), rounded to 50. */
	uncertaintyKcal: number;
	/** When not ready: the first unmet condition with its numbers, e.g. "Need 14 days of history (9 so far)." */
	message: string;
	maintenanceKcal: number | null; // rounded to 50, plus or minus 150
	suggestedKcal: number | null; // rounded to 50, only a proposal ("Update target" in the app)
	tone: "neutral" | "positive" | "muted";
	inputs?: TargetCheckInputs;
}

/** What the check was computed from, shown under the verdict (app and MCP). */
export interface TargetCheckInputs {
	/** Mean kcal of the window's complete days (those that count), null without one. */
	intakeKcal: number | null;
	completeDays: number;
	/** Days of the window: 21, fewer when the data starts later. */
	windowDays: number;
	/** kg a week from the least squares fit of the window's weigh-ins (the target check's slope × 7), null without
	 * 2 weigh-ins on different days. */
	ratePerWeek: number | null;
	/** The goal's kg a week (negative = losing, 0 when maintaining), null without a trend weight. */
	goalRatePerWeek: number | null;
}

export interface FoodsView {
	/** "My foods", one definition everywhere (search group, Foods tab, MCP tier): their custom foods, foods
	 * they gave a portion of their own, and foods of their saved meals. */
	mine: FoodHit[];
	savedMeals: SavedMealView[];
	frequent: FoodHit[]; // most logged, last 60 days
}

export interface FoodDetail {
	food: Food;
	/** Saved meals that use this food (names), for "Used in 2 saved meals" before a delete. */
	usedInMeals?: string[];
	lastUse: LastUse | null;
	/** Suggested quantity for the form: last use, else default serving, else 100 g/ml. */
	suggestion: {
		quantity: number;
		unit: QuantityUnit;
		servingId: string | null;
	};
}

// ---------------------------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------------------------

export interface LogFoodInput {
	day: Day;
	meal: Meal;
	foodId: string;
	quantity: number;
	unit: QuantityUnit;
	servingId?: string | null;
	/** Undo of a delete: put the line back at its old place (accepted within the last 30 days). */
	createdAt?: Iso;
}

export interface QuickAddInput {
	day: Day;
	meal: Meal;
	name?: string | null; // "Restaurant burger"; default "Quick add"
	kcal: number;
	protein?: number | null;
	carbs?: number | null;
	fat?: number | null;
	estimated?: boolean;
	/** Undo of a delete: put the line back at its old place (accepted within the last 30 days). */
	createdAt?: Iso;
}

export interface UpdateEntryInput {
	id: string;
	day?: Day;
	meal?: Meal;
	quantity?: number;
	unit?: QuantityUnit;
	servingId?: string | null;
	/** quick add entries only */
	kcal?: number;
	protein?: number | null;
	carbs?: number | null;
	fat?: number | null;
	name?: string;
}

/** Create or update a custom food. With baseFoodId, it is a corrected copy of an OFF product
 * (same barcode): from then on, scanning that barcode returns the owner's version first. */
export interface SaveFoodInput {
	id?: string;
	baseFoodId?: string | null;
	name: string;
	brand?: string | null;
	barcode?: string | null;
	basis: Basis;
	per100: Macros & Partial<Extras>;
	state?: FoodState;
	servings?: Serving[];
	defaultServingId?: string | null;
}

export interface SaveMealInput {
	id?: string;
	name: string;
	defaultMeal?: Meal | null;
	items: SavedMealItem[];
}

export interface SuggestRecipesInput {
	/** default: today (before 04:00, the day before) */
	day?: Day;
	/** default: the first meal with nothing logged, from the meal of the clock on (a snack at snack time
	 * only: after lunch it is dinner) */
	meal?: Meal;
	/** prep and cooking together */
	maxMinutes?: number;
	/** what they have at home, in their words ("chicken", "courgettes") */
	have?: string[];
	/** recipe ids already shown */
	exclude?: string[];
	/** default 3, at most 6 */
	limit?: number;
}

/** A recipe of their own: created without id, replaced with it. */
export interface SaveRecipeInput {
	id?: string;
	name: string;
	description?: string | null;
	meals: Meal[];
	servings: number;
	ingredients: RecipeIngredient[];
	extras: string[];
	methods: RecipeMethod[];
	protein: RecipeProtein;
	vegetarian: boolean;
	/** keeps a day and reheats well */
	box: boolean;
}

export interface SearchInput {
	query: string;
	/** Open Food Facts (slower, rate limited): true asks it, false never does, "auto" asks only when local
	 * results are thin (fewer than 5, query of 3+ characters). Required, so every caller chooses: calls
	 * made while they type pass false. Local results always come first. */
	remote: boolean | "auto";
	limit?: number; // default 25
}

// ---------------------------------------------------------------------------------------------
// The service (src/server/food/service.server.ts implements it, per owner)
// ---------------------------------------------------------------------------------------------

export interface FoodService {
	// reads
	day(day?: Day): Promise<DayView>;
	/** One line by id (owner scoped, deleted lines included with `deleted: true` for a restore). */
	entry(id: string): Promise<Entry & { deleted?: boolean }>;
	progress(q?: { days?: 7 | 28 | 90 | 365; to?: Day }): Promise<ProgressView>;
	/** The Progress screen's three views (7, 28 and 365 days) from one read of the rows. */
	progressBundle(q?: {
		to?: Day;
	}): Promise<{ week: ProgressView; month: ProgressView; year: ProgressView }>;
	foods(): Promise<FoodsView>;
	search(q: SearchInput): Promise<FoodHit[]>;
	recents(q?: { meal?: Meal; limit?: number }): Promise<FoodHit[]>;
	lookupBarcode(raw: string): Promise<BarcodeResult>; // raw scanner text: EAN, UPC or GS1 Digital Link
	food(id: string): Promise<FoodDetail>;
	savedMeal(id: string): Promise<SavedMealView>;
	settings(): Promise<Settings>;
	/** Their own recipes (latest first), then the whole book in book order, each card for their equipment
	 * (a recipe whose food cannot be loaded is left out). */
	recipes(): Promise<RecipeCard[]>;
	recipe(id: string): Promise<RecipeView>;
	suggestRecipes(q?: SuggestRecipesInput): Promise<RecipeSuggestions>;
	// writes
	logFood(input: LogFoodInput): Promise<Entry>;
	quickAdd(input: QuickAddInput): Promise<Entry>;
	updateEntry(input: UpdateEntryInput): Promise<Entry>;
	/** Soft delete: the row is kept (deleted_at) so restoreEntry can bring back the exact snapshot. */
	deleteEntry(id: string): Promise<void>;
	/** Undo of a delete: the same line, same figures and place, even if the food changed or is gone. */
	restoreEntry(id: string): Promise<Entry>;
	/** Clears a meal (or the whole day without `meal`): soft deletes its lines; Undo is restoreEntries(ids). */
	clearMeal(input: { day: Day; meal?: Meal }): Promise<{ ids: string[] }>;
	restoreEntries(ids: string[]): Promise<Entry[]>;
	/** Moves every line of a meal to another meal (and optionally another day) in one call. */
	moveMeal(input: {
		day: Day;
		from: Meal;
		to: Meal;
		toDay?: Day;
	}): Promise<Entry[]>;
	/** Undo for a batch (saved meal, recipe, copy): deletes every entry of the batch; restoreEntries(ids)
	 * brings them back. */
	deleteBatch(batchId: string): Promise<{ ids: string[] }>;
	copyMeal(input: {
		fromDay: Day;
		fromMeal: Meal;
		toDay: Day;
		toMeal: Meal;
	}): Promise<Entry[]>;
	logSavedMeal(input: {
		savedMealId: string;
		day: Day;
		meal: Meal;
		scale?: number;
	}): Promise<Entry[]>;
	/** One entry per ingredient of the method (quantity × portions ÷ servings), one batch: Undo is deleteBatch.
	 * portions default 1 (above 0, at most 20); methodId default: the card's method.
	 * changes: what they really ate, for the portions logged (not the whole dish): the same foodId replaces
	 * that line's quantity, 0 leaves it out, another food is added. */
	logRecipe(input: {
		recipeId: string;
		methodId?: string;
		day: Day;
		meal: Meal;
		portions?: number;
		changes?: { foodId: string; quantity: number; unit: "g" | "ml" }[];
	}): Promise<Entry[]>;
	/** null takes their word back */
	rateRecipe(input: {
		recipeId: string;
		rating: RecipeRating | null;
	}): Promise<RecipeCard>;
	saveRecipe(input: SaveRecipeInput): Promise<RecipeView>;
	deleteRecipe(id: string): Promise<void>; // their own only, soft; logged lines stay
	restoreRecipe(id: string): Promise<RecipeView>;
	saveFood(input: SaveFoodInput): Promise<Food>;
	deleteFood(id: string): Promise<void>; // custom foods only, soft; past entries keep their snapshot
	restoreFood(id: string): Promise<Food>;
	saveMeal(input: SaveMealInput): Promise<SavedMealView>;
	deleteMeal(id: string): Promise<void>; // soft: restoreMeal brings back the same id (uses kept)
	restoreMeal(id: string): Promise<SavedMealView>;
	/** House units on any food, Ciqual and OFF included ("1 banana = 90 g"), stored per owner. */
	setServings(input: {
		foodId: string;
		servings: Serving[];
		defaultServingId?: string | null;
	}): Promise<FoodDetail>;
	markDay(input: { day: Day; complete: boolean }): Promise<DayView>;
	logWeight(input: { day: Day; kg: number }): Promise<WeightEntry>;
	deleteWeight(day: Day): Promise<void>;
	/** targets with `from` add a TargetVersion (default from = today). */
	updateSettings(patch: {
		targetsFrom?: Day;
		trackOnly?: boolean;
		weighMode?: Settings["weighMode"];
		pace?: Partial<Settings["pace"]>;
		targets?: Partial<Targets>;
		reminders?: Partial<Settings["reminders"]>;
		/** Known ids, no duplicates; an empty list is allowed. */
		equipment?: Equipment[];
	}): Promise<Settings>;
}

// ---------------------------------------------------------------------------------------------
// Sources (src/food/sources/*): stateless, no database. The data layer caches what they return.
// ---------------------------------------------------------------------------------------------

/** Who asks: a product has a name in several languages, and a search looks where they shop. */
export interface Market {
	/** ISO 639-1, "en" */
	language: string;
	/** ISO 3166-1 alpha-2, "GB"; null: everywhere */
	country: string | null;
}

export interface ProductSource {
	/** gtin is already normalised (barcode.ts). null = not found. Throws SourceUnavailable on network or rate limit. */
	product(gtin: string, market?: Market): Promise<Food | null>;
	/** Text search, the products sold in their country. Throws SourceUnavailable. */
	search(query: string, limit: number, market?: Market): Promise<Food[]>;
}

export class SourceUnavailable extends Error {
	readonly retryAfterSeconds: number | null;
	constructor(message: string, retryAfterSeconds: number | null = null) {
		super(message);
		this.name = "SourceUnavailable";
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

/** Ciqual rows ready to insert, from src/food/data/ciqual.json (generated by scripts/ciqual-import.mjs). */
export interface GenericFoodSource {
	version: string; // "ciqual-2025" etc.: the data layer reseeds when it changes
	all(): Food[];
}
