// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";

import module from "../../module.json" with { type: "json" };
import { purgeRuns } from "./chat-runs.server";
import { instructionsFor } from "./mcp-instructions.server";
import { toolsFor } from "./mcp.server";
import { armScheduler } from "./rest-push.server";
import { purgeSessions } from "./sessions.server";

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	mcp: {
		instructions: instructionsFor,
		consent:
			"read your plan, your workouts and your body weight, log sets, and change your plan",
		tools: toolsFor,
	},
	notifications: [
		{
			id: "rest",
			label: "Rest over",
			detail: "When a rest between two sets ends, on the phone that started it",
		},
		{
			id: "coach",
			label: "Answer ready",
			detail: "When the coach answered while the app was closed",
		},
	],
	background: [
		{
			// a rest that was running when the server restarted still ends on time
			name: "rests",
			everyMinutes: 24 * 60,
			run: armScheduler,
		},
		{
			name: "old conversations",
			everyMinutes: 24 * 60,
			run: () => Promise.all([purgeRuns(), purgeSessions()]),
		},
	],
	// the picture of a video, and its player, for the sources of the coach
	security: {
		imgSrc: "https://i.ytimg.com",
		frameSrc: "https://www.youtube-nocookie.com",
	},
	// the whole logbook goes with a sync and with a message to the coach
	bodyLimits: { "/api/logbook": 8_000_000, "/api/chat": 4_000_000 },
});
