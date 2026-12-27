// The server functions the screens call: one per FoodService method (src/food/contract.ts), same
// input validated with zod, the owner taken from the session (the frame answers "Sign in again." without one).
// Reads are GET, writes POST. Errors meant for the person are FoodError (code + short message).
//
//   import { getDay, logFood } from "#/server/food/api.functions";
//   const day = await getDay({ data: {} });
//   await logFood({ data: { day: "2026-11-21", meal: "lunch", foodId, quantity: 150, unit: "g" } });

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";

import { offeredKcal } from "#/food/engine/start";
import { server } from "#/server/app.server";

import { personOf } from "./me";
import { unknownNever } from "./never";
import { foodOf } from "./service.server";
import * as v from "./validate";

const me = async () => server.as(currentOwner());
const svc = async () => foodOf(await me());

// ---- reads

export const getDay = createServerFn({ method: "GET" })
	.validator(v.dayArg)
	.handler(async ({ data }) => (await svc()).day(data.day));

export const getProgress = createServerFn({ method: "GET" })
	.validator(v.progressArg)
	.handler(async ({ data }) => (await svc()).progress(data));

/** The Progress screen's week, month and year views from one read. */
export const getProgressBundle = createServerFn({ method: "GET" })
	.validator(v.progressBundleArg)
	.handler(async ({ data }) => (await svc()).progressBundle(data));

export const getFoods = createServerFn({ method: "GET" }).handler(async () =>
	(await svc()).foods(),
);

export const searchFoods = createServerFn({ method: "GET" })
	.validator(v.searchInput)
	.handler(async ({ data }) => (await svc()).search(data));

export const getRecents = createServerFn({ method: "GET" })
	.validator(v.recentsArg)
	.handler(async ({ data }) => (await svc()).recents(data));

export const lookupBarcode = createServerFn({ method: "GET" })
	.validator(v.barcodeInput)
	.handler(async ({ data }) => (await svc()).lookupBarcode(data.raw));

export const getFood = createServerFn({ method: "GET" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).food(data.id));

/** One line by id, deleted ones included (`deleted: true`) for a restore. */
export const getEntry = createServerFn({ method: "GET" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).entry(data.id));

export const getSavedMeal = createServerFn({ method: "GET" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).savedMeal(data.id));

export const getSettings = createServerFn({ method: "GET" }).handler(async () =>
	(await svc()).settings(),
);

/** For Settings: how the log is set, a first idea of a target for someone who has none, and what they never
 * eat with the words nothing here knows. */
export const getSettingsPage = createServerFn({ method: "GET" }).handler(
	async () => {
		const whose = await me();
		const { neverEat, startingKcal } = personOf(whose);
		return {
			settings: await foodOf(whose).settings(),
			startingKcal,
			never: { said: [...neverEat], unknown: [...unknownNever(neverEat)] },
		};
	},
);

/** For Today: a first target in kcal to take or leave, null for someone who decided or cannot have one. */
export const getTargetOffer = createServerFn({ method: "GET" }).handler(
	async () => {
		const whose = await me();
		return offeredKcal(
			await foodOf(whose).settings(),
			personOf(whose).startingKcal,
		);
	},
);

/** The recipe book, each card for their equipment. */
export const getRecipes = createServerFn({ method: "GET" }).handler(async () =>
	(await svc()).recipes(),
);

export const getRecipe = createServerFn({ method: "GET" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).recipe(data.id));

/** What to cook next, for a meal of a day. */
export const suggestRecipes = createServerFn({ method: "GET" })
	.validator(v.suggestRecipesInput)
	.handler(async ({ data }) => (await svc()).suggestRecipes(data));

// ---- writes

export const logFood = createServerFn({ method: "POST" })
	.validator(v.logFoodInput)
	.handler(async ({ data }) => (await svc()).logFood(data));

export const quickAdd = createServerFn({ method: "POST" })
	.validator(v.quickAddInput)
	.handler(async ({ data }) => (await svc()).quickAdd(data));

export const updateEntry = createServerFn({ method: "POST" })
	.validator(v.updateEntryInput)
	.handler(async ({ data }) => (await svc()).updateEntry(data));

export const deleteEntry = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).deleteEntry(data.id));

export const restoreEntry = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).restoreEntry(data.id));

export const clearMeal = createServerFn({ method: "POST" })
	.validator(v.clearMealInput)
	.handler(async ({ data }) => (await svc()).clearMeal(data));

export const restoreEntries = createServerFn({ method: "POST" })
	.validator(v.idsInput)
	.handler(async ({ data }) => (await svc()).restoreEntries(data.ids));

export const moveMeal = createServerFn({ method: "POST" })
	.validator(v.moveMealInput)
	.handler(async ({ data }) => (await svc()).moveMeal(data));

export const deleteBatch = createServerFn({ method: "POST" })
	.validator(v.batchInput)
	.handler(async ({ data }) => (await svc()).deleteBatch(data.batchId));

export const copyMeal = createServerFn({ method: "POST" })
	.validator(v.copyMealInput)
	.handler(async ({ data }) => (await svc()).copyMeal(data));

export const logSavedMeal = createServerFn({ method: "POST" })
	.validator(v.logSavedMealInput)
	.handler(async ({ data }) => (await svc()).logSavedMeal(data));

export const logRecipe = createServerFn({ method: "POST" })
	.validator(v.logRecipeInput)
	.handler(async ({ data }) => (await svc()).logRecipe(data));

export const rateRecipe = createServerFn({ method: "POST" })
	.validator(v.rateRecipeInput)
	.handler(async ({ data }) => (await svc()).rateRecipe(data));

export const saveRecipe = createServerFn({ method: "POST" })
	.validator(v.saveRecipeInput)
	.handler(async ({ data }) => (await svc()).saveRecipe(data));

export const deleteRecipe = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).deleteRecipe(data.id));

export const restoreRecipe = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).restoreRecipe(data.id));

export const saveFood = createServerFn({ method: "POST" })
	.validator(v.saveFoodInput)
	.handler(async ({ data }) => (await svc()).saveFood(data));

export const deleteFood = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).deleteFood(data.id));

export const restoreFood = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).restoreFood(data.id));

export const saveMeal = createServerFn({ method: "POST" })
	.validator(v.saveMealInput)
	.handler(async ({ data }) => (await svc()).saveMeal(data));

export const deleteMeal = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).deleteMeal(data.id));

export const restoreMeal = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).restoreMeal(data.id));

export const setServings = createServerFn({ method: "POST" })
	.validator(v.setServingsInput)
	.handler(async ({ data }) => (await svc()).setServings(data));

export const markDay = createServerFn({ method: "POST" })
	.validator(v.markDayInput)
	.handler(async ({ data }) => (await svc()).markDay(data));

export const logWeight = createServerFn({ method: "POST" })
	.validator(v.logWeightInput)
	.handler(async ({ data }) => (await svc()).logWeight(data));

export const deleteWeight = createServerFn({ method: "POST" })
	.validator(v.dayInput)
	.handler(async ({ data }) => (await svc()).deleteWeight(data.day));

export const updateSettings = createServerFn({ method: "POST" })
	.validator(v.settingsPatch)
	.handler(async ({ data }) => (await svc()).updateSettings(data));
