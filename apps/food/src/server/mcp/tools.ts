// Every tool of the connector: the log's and the recipe book's, one file per family in tools/. To add
// one: write it there and put it in TOOLS. mcp.test.ts checks names and descriptions; parity.ts maps every
// write of the FoodService to its tool (or says why it stays in the app). Few tools, high level,
// sharing the service the screens use: the model chooses better among a handful.
//
// No get_status: get_day proves the connection and the data at once.

import { isFoodError } from "#/server/food/errors";

import { type FoodTool, fail } from "./define";
import { logFood } from "./tools/log";
import { getDay, getSummary, searchFoods } from "./tools/reads";
import {
	getRecipe,
	rateRecipe,
	saveRecipe,
	suggestRecipesTool,
} from "./tools/recipes";
import { asking } from "./tools/service";
import { createFood, editEntry, logWeight } from "./tools/writes";

/** The tool run for whoever is asking (tools/service.ts). A FoodError (an unknown food or line, an invalid
 * quantity) is written for the person: the model gets it as a refusal it can relay. Anything else goes on
 * to the frame (logged, generic answer). */
export const forWhoeverAsks = (t: FoodTool): FoodTool => ({
	...t,
	run: async (args, me) => {
		try {
			return await asking(me, () => t.run(args, me));
		} catch (err) {
			if (isFoodError(err)) return fail(err.message);
			throw err;
		}
	},
});

export const TOOLS = [
	// reads
	getDay,
	getSummary,
	searchFoods,
	suggestRecipesTool,
	getRecipe,
	// writes
	logFood,
	editEntry,
	createFood,
	logWeight,
	saveRecipe,
	rateRecipe,
].map(forWhoeverAsks);
