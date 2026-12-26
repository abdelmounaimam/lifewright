// The database is what src/db/schema.ts says, made by the migrations, in memory.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { databaseProblems } from "@lifewright/app/testing";

import { server } from "#/server/app.server";

after(server.closeDb);

test("the database is what the code says, and open screens hear of every table they show", async () => {
	const chat = "the conversation has a stream of its own";
	assert.deepEqual(
		await databaseProblems(server, {
			quiet: {
				chat_runs: chat,
				agent_sessions: chat,
				plan_drafts: "no screen shows a draft",
				board_members: "the boards are read again each time they open",
			},
		}),
		[],
	);
});
