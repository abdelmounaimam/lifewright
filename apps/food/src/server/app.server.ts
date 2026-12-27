// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";

import module from "../../module.json" with { type: "json" };
import { answersChanged, firstWeighIn } from "./food/answers.server";
import { notifications, purge } from "./food/jobs.server";
import { NOTIFICATIONS } from "./food/notify.server";
import { foodOf } from "./food/service.server";
import { instructionsFor } from "./mcp/instructions";
import { TOOLS } from "./mcp/tools";

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	mcp: {
		instructions: async (me) =>
			instructionsFor(me, await foodOf(me).settings()),
		consent:
			"read your food log, your weigh-ins and your targets, add, change and remove what you log, and keep recipes. It can never change your targets",
		tools: TOOLS,
	},
	notifications: NOTIFICATIONS,
	background: [notifications, purge],
	onFirstAccess: firstWeighIn,
	onAnswersChanged: answersChanged,
	security: {
		// the pictures of packaged products
		imgSrc: "https://images.openfoodfacts.org https://static.openfoodfacts.org",
		// the barcode scanner, and its reader on browsers that have none
		camera: true,
		scriptSrcExtra: ["'wasm-unsafe-eval'"],
	},
	personErrors: ["FoodError"],
});
