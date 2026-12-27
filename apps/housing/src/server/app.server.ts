// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";
import { foundHomeSchema, REQUESTS } from "#/housing/contract";
import { VISIT_EVE, visitEve } from "#/housing/eve";
import { INSTRUCTIONS } from "#/housing/mcp/instructions";
import { TOOLS } from "#/housing/mcp/tools";
import { answersChanged, housingOf } from "#/housing/service.server";

import module from "../../module.json" with { type: "json" };

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	mcp: {
		instructions: INSTRUCTIONS,
		consent:
			"read your search, add homes, messages and visits to it and change them",
		tools: TOOLS,
	},
	computer: {
		items: foundHomeSchema,
		take: (me, items, run) => housingOf(me).take(items, run),
		requests: REQUESTS,
	},
	notifications: [VISIT_EVE],
	background: [visitEve],
	onAnswersChanged: answersChanged,
	// photos are shown from the site of the advert, whatever it is, and never copied
	security: { imgSrc: "https:" },
});
