// The food actions: each one is the server function of the same name (src/server/food/
// api.functions.ts), called the TanStack Start way ({ data }).
//
// Offline, Today and the add sheet still show what was last seen: the reads they open on (a day, the
// week strip, recents per meal, their foods and saved meals, a product, a scanned barcode) keep their
// last answer on this device and answer from it when the network fails (cachedRead).

import { cachedRead } from "@lifewright/app/screen";

import type { FoodService } from "#/food/contract";
import * as api from "#/server/food/api.functions";

export const liveFood: FoodService = {
	day: (day) =>
		day
			? cachedRead(`day:${day}`, () => api.getDay({ data: { day } }))
			: api.getDay({ data: {} }),
	entry: (id) => api.getEntry({ data: { id } }),
	progress: (q) =>
		cachedRead(`progress:${q?.days ?? ""}:${q?.to ?? ""}`, () =>
			api.getProgress({ data: q ?? {} }),
		),
	// Progress opens on it: offline, its last answer on this device
	progressBundle: (q) =>
		cachedRead(
			`progress-bundle:${q?.to ?? ""}`,
			() => api.getProgressBundle({ data: q ?? {} }),
			// the last one opened answers offline on a new day too (shown with its "as of" note)
			"progress-bundle:last",
		),
	foods: () => cachedRead("foods", () => api.getFoods()),
	search: (q) => api.searchFoods({ data: q }),
	recents: (q) =>
		cachedRead(`recents:${q?.meal ?? ""}:${q?.limit ?? ""}`, () =>
			api.getRecents({ data: q ?? {} }),
		),
	lookupBarcode: (raw) =>
		cachedRead(`barcode:${raw.trim()}`, () =>
			api.lookupBarcode({ data: { raw } }),
		),
	food: (id) => cachedRead(`food:${id}`, () => api.getFood({ data: { id } })),
	savedMeal: (id) =>
		cachedRead(`meal:${id}`, () => api.getSavedMeal({ data: { id } })),
	settings: () => api.getSettings(),
	// the recipe book reads like their foods: offline, its last answer on this device
	recipes: () => cachedRead("recipes", () => api.getRecipes()),
	recipe: (id) =>
		cachedRead(`recipe:${id}`, () => api.getRecipe({ data: { id } })),
	suggestRecipes: (q) =>
		cachedRead(`recipe-ideas:${JSON.stringify(q ?? {})}`, () =>
			api.suggestRecipes({ data: q ?? {} }),
		),
	logFood: (data) => api.logFood({ data }),
	quickAdd: (data) => api.quickAdd({ data }),
	updateEntry: (data) => api.updateEntry({ data }),
	deleteEntry: (id) => api.deleteEntry({ data: { id } }),
	restoreEntry: (id) => api.restoreEntry({ data: { id } }),
	clearMeal: (data) => api.clearMeal({ data }),
	restoreEntries: (ids) => api.restoreEntries({ data: { ids } }),
	moveMeal: (data) => api.moveMeal({ data }),
	deleteBatch: (batchId) => api.deleteBatch({ data: { batchId } }),
	copyMeal: (data) => api.copyMeal({ data }),
	logSavedMeal: (data) => api.logSavedMeal({ data }),
	logRecipe: (data) => api.logRecipe({ data }),
	rateRecipe: (data) => api.rateRecipe({ data }),
	saveRecipe: (data) => api.saveRecipe({ data }),
	deleteRecipe: (id) => api.deleteRecipe({ data: { id } }),
	restoreRecipe: (id) => api.restoreRecipe({ data: { id } }),
	saveFood: (data) => api.saveFood({ data }),
	deleteFood: (id) => api.deleteFood({ data: { id } }),
	restoreFood: (id) => api.restoreFood({ data: { id } }),
	saveMeal: (data) => api.saveMeal({ data }),
	deleteMeal: (id) => api.deleteMeal({ data: { id } }),
	restoreMeal: (id) => api.restoreMeal({ data: { id } }),
	setServings: (data) => api.setServings({ data }),
	markDay: (data) => api.markDay({ data }),
	logWeight: (data) => api.logWeight({ data }),
	deleteWeight: (day) => api.deleteWeight({ data: { day } }),
	updateSettings: (data) => api.updateSettings({ data }),
};
