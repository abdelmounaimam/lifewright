import assert from "node:assert/strict";
import { after, test } from "node:test";

import { databaseProblems } from "@lifewright/app/testing";

import { server } from "#/server/app.server";

after(server.closeDb);

test("the database is what the code says", async () => {
	assert.deepEqual(await databaseProblems(server), []);
});
