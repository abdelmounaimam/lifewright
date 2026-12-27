// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";

import module from "../../module.json" with { type: "json" };
import { answersChanged } from "./finance/answers.server";
import { invalidateSnapshot } from "./finance/core.server";
import { NOTIFICATIONS } from "./finance/notify.server";
import { bankSync } from "./finance/scheduler.server";
import { instructionsFor } from "./mcp/instructions";
import { toolsFor } from "./mcp/tools";

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	mcp: {
		instructions: instructionsFor,
		consent:
			"read your accounts, your spending and your plan, and change the plan, the goals and how lines are sorted. It can never move money",
		tools: toolsFor,
	},
	notifications: NOTIFICATIONS,
	background: [bankSync],
	onAnswersChanged: answersChanged,
	onChange: invalidateSnapshot,
	// what opens the person's bank stays on the server that holds it
	notInBackups: ["finBankSessions"],
	personErrors: ["FinanceError"],
});
