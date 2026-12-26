// Parity between the app and the MCP server. The screens and the tools call the
// same FoodService (src/food/contract.ts), so what Claude or ChatGPT changes is what the app shows.
// - SERVICE_METHODS lists every method of the contract (the type forces one entry per method, no
//   more): parity.test.ts refuses a tool that calls anything else, and traces what each tool calls.
// - WRITES maps every write to the tool that does it, or says why it stays in the app.
// - READS maps every screen to the tools that give the same numbers.

import type { FoodService } from "#/food/contract";

export const SERVICE_METHODS = {
	day: "read",
	entry: "read",
	progress: "read",
	progressBundle: "read",
	foods: "read",
	search: "read",
	recents: "read",
	lookupBarcode: "read",
	food: "read",
	savedMeal: "read",
	settings: "read",
	recipes: "read",
	recipe: "read",
	suggestRecipes: "read",
	logFood: "write",
	quickAdd: "write",
	updateEntry: "write",
	deleteEntry: "write",
	restoreEntry: "write",
	clearMeal: "write",
	restoreEntries: "write",
	moveMeal: "write",
	deleteBatch: "write",
	copyMeal: "write",
	logSavedMeal: "write",
	logRecipe: "write",
	rateRecipe: "write",
	saveRecipe: "write",
	deleteRecipe: "write",
	restoreRecipe: "write",
	saveFood: "write",
	deleteFood: "write",
	restoreFood: "write",
	saveMeal: "write",
	deleteMeal: "write",
	restoreMeal: "write",
	setServings: "write",
	markDay: "write",
	logWeight: "write",
	deleteWeight: "write",
	updateSettings: "write",
} as const satisfies { [K in keyof FoodService]: "read" | "write" };

export type ServiceMethod = keyof typeof SERVICE_METHODS;
export type WriteMethod = {
	[K in ServiceMethod]: (typeof SERVICE_METHODS)[K] extends "write" ? K : never;
}[ServiceMethod];

export type Parity = { tool: string } | { appOnly: string };

/** Every write of the service: its tool, or why it stays in the app (a sentence). */
export const WRITES: Record<WriteMethod, Parity> = {
	logFood: { tool: "log_food" },
	quickAdd: { tool: "log_food" },
	logSavedMeal: { tool: "log_food" },
	// every field the app edits: quantity, unit, meal, day, and a quick add's kcal, protein, carbs and
	// fat (null: unknown, the service's rule; the fake follows it)
	updateEntry: { tool: "edit_entry" },
	deleteEntry: { tool: "edit_entry" },
	restoreEntry: { tool: "edit_entry" },
	clearMeal: { tool: "edit_entry" },
	restoreEntries: { tool: "edit_entry" },
	moveMeal: { tool: "edit_entry" },
	saveFood: { tool: "create_food" },
	logWeight: { tool: "log_weight" },
	// what a recipe or a saved meal logged, taken out in one call (undo_batches)
	deleteBatch: { tool: "edit_entry" },
	copyMeal: {
		appOnly:
			'"Copy yesterday\'s lunch" is a button on Today; in a conversation the model reads get_day and logs the lines with log_food, so each line is said back',
	},
	logRecipe: { tool: "log_food" },
	rateRecipe: { tool: "rate_recipe" },
	// written in a conversation, read and deleted in the app too
	saveRecipe: { tool: "save_recipe" },
	deleteRecipe: { tool: "save_recipe" },
	restoreRecipe: { tool: "save_recipe" },
	saveMeal: {
		appOnly:
			"saved meals are deliberate templates built on the Foods screen with every line in view, not shaped in passing in a conversation",
	},
	deleteMeal: {
		appOnly:
			"deleting a saved meal is done on the Foods screen, where they see the template they remove",
	},
	deleteFood: {
		appOnly:
			"removing one of their foods is done on the Foods screen, where they see it (past lines keep their snapshot)",
	},
	restoreFood: {
		appOnly:
			"the Undo of a removed food is a toast tap on the Foods screen, where it was removed; no tool removes a food",
	},
	restoreMeal: {
		appOnly:
			"the Undo of a removed saved meal is a toast tap on the Foods screen, where it was removed; no tool removes a saved meal",
	},
	setServings: {
		appOnly:
			"house units of an existing food are set on its product sheet with the food in view; create_food takes the units of a new food",
	},
	markDay: {
		appOnly:
			"marking a day complete changes which days count in the averages: a deliberate tap on Today",
	},
	deleteWeight: {
		appOnly:
			"a weigh-in is removed on Progress, where they see the point leave the trend; log_weight replaces a wrong one",
	},
	updateSettings: {
		appOnly:
			"targets, pace, Track only, weigh mode and reminders never move in a conversation: Settings only",
	},
};

/** Every screen (src/routes/_app.tsx, plus Settings) and the tools that give its numbers. */
export const READS: Record<string, string[]> = {
	"Today (/)": ["get_day", "suggest_recipes"],
	"Foods (/foods)": ["search_foods"],
	"Recipes (/recipes)": ["suggest_recipes", "get_recipe"],
	"Progress (/progress)": ["get_summary"],
	"Settings (/settings)": ["get_summary"],
};
