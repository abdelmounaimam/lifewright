// The database is what src/db/schema.ts says, made by the migrations, in memory.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { databaseProblems } from "@lifewright/app/testing";

import { server } from "#/server/app.server";

after(server.closeDb);

test("the database is what the code says, and open screens hear of every table they show", async () => {
	const sync = "the machinery of a sync: what it brings is in the other tables";
	assert.deepEqual(
		await databaseProblems(server, {
			quiet: {
				fin_sync_runs: sync,
				fin_jobs: sync,
				fin_leases: sync,
				fin_bank_sessions: sync,
			},
		}),
		[],
	);
});
