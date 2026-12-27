// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";

import module from "../../module.json" with { type: "json" };
import { computer } from "./computer.server";
import { answersChanged, firstCompanies, jobsOf } from "./jobs.server";
import { instructionsFor } from "./mcp/instructions";
import { TOOLS } from "./mcp/tools";
import { WAITING, waitingJob } from "./notify.server";

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	mcp: {
		instructions: async (me) => instructionsFor(await jobsOf(me).search()),
		consent:
			"read your job search, keep its offers, applications and texts up to date, and prepare texts for you to read. It cannot send anything to anyone",
		tools: TOOLS,
	},
	computer,
	notifications: [WAITING],
	background: [waitingJob],
	onFirstAccess: firstCompanies,
	onAnswersChanged: answersChanged,
});
