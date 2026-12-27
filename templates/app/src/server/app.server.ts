// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";
import { logOf } from "#/log/log.server";
import { EVENING_REMINDER, reminder } from "#/log/reminder";
import { INSTRUCTIONS, TOOLS } from "#/log/tools";

import module from "../../module.json" with { type: "json" };

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	mcp: {
		instructions: INSTRUCTIONS,
		consent: "read your log, write lines in it and remove them",
		tools: TOOLS,
	},
	notifications: [EVENING_REMINDER],
	background: [reminder],
	onAnswersChanged: (me, was) => logOf(me).answersChanged(was),
});
