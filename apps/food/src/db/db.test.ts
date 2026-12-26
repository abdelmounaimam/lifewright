// The database is what src/db/schema.ts says, made by the migrations, in memory.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { databaseProblems } from "@lifewright/app/testing";

import { PUBLISHED_VIEWS } from "#/db/published";
import { server } from "#/server/app.server";

after(server.closeDb);

test("the database is what the code says, its views too, and open screens hear of every table they show", async () => {
	const cache = "answers of Open Food Facts, the same for everyone";
	assert.deepEqual(
		await databaseProblems(server, {
			views: PUBLISHED_VIEWS,
			withoutOwner: {
				foods:
					"a food of Ciqual or Open Food Facts is everyone's: its owner is null",
				remote_search_cache: cache,
			},
			quiet: {
				food_usage: "counts what a write of entries already announces",
				remote_search_cache: cache,
			},
		}),
		[],
	);
});
