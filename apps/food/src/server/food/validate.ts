// Zod schemas for the server functions' inputs (src/server/food/api.functions.ts). Shapes follow the
// inputs of src/food/contract.ts; the service checks the business rules again (bounds, known food).

import { z } from "zod";

import { EQUIPMENT, type Equipment, RECIPE_PROTEINS } from "#/food/contract";
import {
	BOOK_RULES,
	OWN_RECIPE_LIMITS,
	RECIPE_PORTIONS,
} from "#/food/engine/recipes";
import { SUGGEST } from "#/food/engine/suggest";

export const MAX_QUANTITY = 5000; // g, ml or servings: well above any real portion
export const MAX_KCAL = 20000;
export const MAX_GRAMS = 2000;

export const day = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-21.");
export const meal = z.enum(["breakfast", "lunch", "snack", "dinner"]);
export const unit = z.enum(["g", "ml", "serving"]);
export const basis = z.enum(["100g", "100ml"]);
export const state = z
	.enum(["raw", "dry", "cooked", "frozen", "drained"])
	.nullable();
// Plain messages: the first one reaches the screen as is (the frame's validationMessage).
const id = z
	.string({ error: "That item is not known." })
	.min(1, "That item is not known.")
	.max(200, "That item is not known.");
const quantity = z
	.number({ error: "Enter a quantity between 0 and 5000." })
	.finite("Enter a quantity between 0 and 5000.")
	.positive("Enter a quantity between 0 and 5000.")
	.max(MAX_QUANTITY, "Enter a quantity between 0 and 5000.");
const kcal = z
	.number({ error: "Enter kcal between 0 and 20000." })
	.finite("Enter kcal between 0 and 20000.")
	.min(0, "Enter kcal between 0 and 20000.")
	.max(MAX_KCAL, "Enter kcal between 0 and 20000.");
const grams = z
	.number({ error: "Enter grams between 0 and 2000." })
	.finite("Enter grams between 0 and 2000.")
	.min(0, "Enter grams between 0 and 2000.")
	.max(MAX_GRAMS, "Enter grams between 0 and 2000.");
const optGrams = grams.nullable().optional();

export const idInput = z.object({ id });
export const dayArg = z.object({ day: day.optional() }).default({});
export const dayInput = z.object({ day });
export const progressArg = z
	.object({
		days: z
			.union([z.literal(7), z.literal(28), z.literal(90), z.literal(365)], {
				error: "Pick 7, 28, 90 or 365 days.",
			})
			.optional(),
		to: day.optional(),
	})
	.default({});

export const progressBundleArg = z.object({ to: day.optional() }).default({});

export const searchInput = z.object({
	query: z.string().max(200),
	// required: true asks Open Food Facts, false never does, "auto" only when local results are thin
	remote: z.union([z.boolean(), z.literal("auto")]),
	limit: z.number().int().min(1).max(100).optional(),
});

export const recentsArg = z
	.object({
		meal: meal.optional(),
		limit: z.number().int().min(1).max(100).optional(),
	})
	.default({});

export const barcodeInput = z.object({ raw: z.string().min(1).max(500) });

export const logFoodInput = z.object({
	day,
	meal,
	foodId: id,
	quantity,
	unit,
	servingId: z.string().max(100).nullable().optional(),
	createdAt: z.iso.datetime().optional(),
});

export const quickAddInput = z.object({
	day,
	meal,
	name: z.string().max(120).nullable().optional(),
	kcal,
	protein: optGrams,
	carbs: optGrams,
	fat: optGrams,
	estimated: z.boolean().optional(),
	createdAt: z.iso.datetime().optional(),
});

export const updateEntryInput = z.object({
	id,
	day: day.optional(),
	meal: meal.optional(),
	quantity: quantity.optional(),
	unit: unit.optional(),
	servingId: z.string().max(100).nullable().optional(),
	kcal: kcal.optional(),
	protein: optGrams,
	carbs: optGrams,
	fat: optGrams,
	name: z.string().min(1).max(120).optional(),
});

export const batchInput = z.object({ batchId: id });

export const clearMealInput = z.object({ day, meal: meal.optional() });

export const idsInput = z.object({
	ids: z
		.array(id)
		.min(1, "Nothing to restore.")
		.max(200, "Too many lines at once."),
});

export const moveMealInput = z.object({
	day,
	from: meal,
	to: meal,
	toDay: day.optional(),
});

export const copyMealInput = z.object({
	fromDay: day,
	fromMeal: meal,
	toDay: day,
	toMeal: meal,
});

export const logSavedMealInput = z.object({
	savedMealId: id,
	day,
	meal,
	scale: z.number().finite().positive().max(10).optional(),
});

const PORTIONS_MESSAGE = `Pick a number of portions above 0, at most ${RECIPE_PORTIONS.max}.`;
export const logRecipeInput = z.object({
	recipeId: id,
	methodId: z.string().min(1).max(60).optional(),
	day,
	meal,
	portions: z
		.number({ error: PORTIONS_MESSAGE })
		.finite(PORTIONS_MESSAGE)
		.positive(PORTIONS_MESSAGE)
		.max(RECIPE_PORTIONS.max, PORTIONS_MESSAGE)
		.optional(),
	changes: z
		.array(
			z.object({
				foodId: id,
				quantity: z.number().finite().min(0).max(MAX_QUANTITY),
				unit: z.enum(["g", "ml"]),
			}),
		)
		.max(OWN_RECIPE_LIMITS.ingredients)
		.optional(),
});

export const suggestRecipesInput = z
	.object({
		day: day.optional(),
		meal: meal.optional(),
		maxMinutes: z.number().finite().positive().max(300).optional(),
		have: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
		exclude: z.array(id).max(200).optional(),
		limit: z.number().int().min(1).max(SUGGEST.maxLimit).optional(),
	})
	.default({});

export const rateRecipeInput = z.object({
	recipeId: id,
	rating: z.enum(["keep", "drop"]).nullable(),
});

const EQUIPMENT_IDS = EQUIPMENT.map((e) => e.id) as [Equipment, ...Equipment[]];
export const equipment = z
	.array(
		z.enum(EQUIPMENT_IDS, {
			error: `Pick from ${EQUIPMENT.map((e) => e.label).join(", ")}.`,
		}),
	)
	.max(EQUIPMENT.length, "Each piece of equipment once.")
	.refine((l) => new Set(l).size === l.length, "Each piece of equipment once.");

const recipeIngredient = z.object({
	foodId: id,
	quantity,
	unit: z.enum(["g", "ml"]),
	label: z.string().trim().min(1).max(80).optional(),
	note: z.string().trim().min(1).max(80).optional(),
});
const RL = OWN_RECIPE_LIMITS;
/** A recipe of their own: the bounds here, the rest (ownRecipeProblem, their foods) in the service. */
export const saveRecipeInput = z.object({
	id: id.optional(),
	name: z.string().trim().min(1).max(RL.name),
	description: z.string().trim().max(RL.description).nullable().optional(),
	meals: z.array(meal).min(1).max(4),
	servings: z.number().int().min(1).max(BOOK_RULES.servings.max),
	ingredients: z.array(recipeIngredient).min(1).max(RL.ingredients),
	extras: z.array(z.string().trim().min(1).max(60)).max(RL.extras),
	methods: z
		.array(
			z.object({
				id: z.string().min(1).max(60),
				label: z.string().trim().min(1).max(60),
				equipment,
				prepMinutes: z.number().finite().min(0),
				cookMinutes: z.number().finite().min(0),
				steps: z
					.array(z.string().trim().min(1).max(RL.step))
					.min(1)
					.max(RL.steps),
			}),
		)
		.min(1)
		.max(RL.methods),
	protein: z.enum(RECIPE_PROTEINS),
	vegetarian: z.boolean(),
	box: z.boolean(),
});

export const servingSchema = z.object({
	id: z.string().min(1).max(100),
	label: z.string().min(1).max(100),
	amount: z.number().finite().positive().max(MAX_QUANTITY),
});

const per100 = z.object({
	kcal: z.number().finite().min(0).max(900),
	protein: z.number().finite().min(0).max(100),
	carbs: z.number().finite().min(0).max(100),
	fat: z.number().finite().min(0).max(100),
	fiber: z.number().finite().min(0).max(100).nullable().optional(),
	sugars: z.number().finite().min(0).max(100).nullable().optional(),
	satFat: z.number().finite().min(0).max(100).nullable().optional(),
	salt: z.number().finite().min(0).max(100).nullable().optional(),
});

export const saveFoodInput = z.object({
	id: id.optional(),
	baseFoodId: id.nullable().optional(),
	name: z.string().trim().min(1).max(160),
	brand: z.string().trim().max(120).nullable().optional(),
	barcode: z.string().trim().max(40).nullable().optional(),
	basis,
	per100,
	state: state.optional(),
	servings: z.array(servingSchema).max(30).optional(),
	defaultServingId: z.string().max(100).nullable().optional(),
});

export const savedMealItem = z.object({
	foodId: id,
	quantity,
	unit,
	servingId: z.string().max(100).nullable(),
});

export const saveMealInput = z.object({
	id: id.optional(),
	name: z.string().trim().min(1).max(80),
	defaultMeal: meal.nullable().optional(),
	items: z.array(savedMealItem).min(1).max(40),
});

export const setServingsInput = z.object({
	foodId: id,
	servings: z.array(servingSchema).max(30),
	defaultServingId: z.string().max(100).nullable().optional(),
});

export const markDayInput = z.object({ day, complete: z.boolean() });

export const logWeightInput = z.object({
	day,
	// the service says the bounds, in their unit
	kg: z.number().finite(),
});

const targetValue = z.number().finite().min(0).max(MAX_KCAL).nullable();
export const settingsPatch = z.object({
	targetsFrom: day.optional(),
	trackOnly: z.boolean().optional(),
	equipment: equipment.optional(),
	weighMode: z.enum(["raw", "cooked"]).optional(),
	pace: z
		.object({
			goal: z.enum(["lose", "maintain", "gain"]).optional(),
			percentPerWeek: z.number().finite().min(0).max(2).optional(),
		})
		.optional(),
	targets: z
		.object({
			kcal: targetValue.optional(),
			protein: targetValue.optional(),
			carbs: targetValue.optional(),
			fat: targetValue.optional(),
		})
		.optional(),
	reminders: z
		.object({
			daily: z.boolean().optional(),
			time: z
				.string()
				.regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 21:00.")
				// the evening reminder: an earlier time would fire while they are at lunch
				.refine((t) => t >= "15:00", "Pick a time after 15:00.")
				.optional(),
		})
		.optional(),
});
