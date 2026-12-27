// The app, described once. Everything that is not here (sign in, database, connector, live screens,
// notifications, security) comes from @lifewright/app.

import { cleanPicture } from "@lifewright/app/pictures";
import { createAppServer } from "@lifewright/app/server";

import { migrations } from "#/db/migrations";
import { db, tables } from "#/db/schema";
import { appEnv } from "#/env.server";
import { purgeVotes } from "#/friends/votes.server";
import { purgeCollections } from "#/outfits/collections.server";
import { purgeOutfits } from "#/outfits/outfits.server";
import { sayCut, startWaiting } from "#/pictures/queue.server";
import { answersChanged } from "#/profile/profile.server";
import { RACK_LIMITS } from "#/rack/contract";
import { purgeRack } from "#/rack/rack.server";
import { purgeStylist } from "#/stylist/stylist.server";

import module from "../../module.json" with { type: "json" };
import { INSTRUCTIONS } from "./mcp/instructions";
import { TOOLS } from "./mcp/tools";

export const server = createAppServer({
	module,
	env: appEnv,
	pgSchema: db,
	tables,
	migrations,
	files: { clean: cleanPicture },
	onAnswersChanged: answersChanged,
	bodyLimits: { "/api/upload": RACK_LIMITS.uploadBytes },
	mcp: {
		instructions: INSTRUCTIONS,
		consent:
			"read your rack and your outfits, change them, and make pictures at a price you agree to",
		tools: () => TOOLS,
	},
	background: [
		{
			// what waits is started at once by the request itself: this is for what a restart left
			name: "pictures",
			everyMinutes: 0.5,
			async run() {
				await sayCut();
				await startWaiting();
			},
		},
		{
			name: "tidy",
			everyMinutes: 24 * 60,
			async run() {
				const db = await server.getDb();
				for (const purge of [
					purgeRack,
					purgeOutfits,
					purgeCollections,
					purgeVotes,
					purgeStylist,
				])
					await purge(db);
			},
		},
	],
	notifications: [
		{
			id: "picture_ready",
			label: "A picture is ready",
			detail: "When a picture you asked for is made, or could not be",
			defaultOn: false,
		},
	],
});
