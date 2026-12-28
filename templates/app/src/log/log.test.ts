// What the app must never get wrong. The frame (sign in, connector, live screens) has its own tests.
// The database is a real Postgres, in memory, made by the migrations.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { connectTools, databaseProblems } from "@lifewright/app/testing";

import { dailyCounts } from "#/db/published";
import { server } from "#/server/app.server";

import { logOf } from "./log.server";

after(server.closeDb);

const log = async (owner: string) => logOf(await server.as(owner));
const bodies = async (owner: string) =>
	(await (await log(owner)).read()).entries.map((e) => e.body);

test("the database is what the code says", async () => {
	assert.deepEqual(
		await databaseProblems(server, { views: [dailyCounts] }),
		[],
	);
});

test("lines are added, removed, brought back, the newest day first", async () => {
	const mine = await log("alex");
	const { today } = await mine.read();
	await mine.add({ body: " first " });
	const old = await mine.add({ body: "earlier", day: "2026-01-31" });
	assert.deepEqual(await bodies("alex"), ["first", "earlier"]);
	assert.equal((await mine.read()).entries[0]?.day, today);
	await mine.remove(old.id);
	assert.deepEqual(await bodies("alex"), ["first"]);
	await mine.restore(old.id);
	assert.deepEqual(await bodies("alex"), ["first", "earlier"]);
	await assert.rejects(mine.add({ body: "  " }));
	await assert.rejects(mine.add({ body: "x", day: "2026-02-30" }));
});

test("nobody sees or changes the lines of someone else", async () => {
	const mine = await (await log("alex")).add({ body: "private" });
	const sam = await log("sam");
	assert.deepEqual(await bodies("sam"), []);
	assert.equal(await sam.remove(mine.id), null);
	assert.ok((await bodies("alex")).includes("private"));
});

test("the goal: the answer given at setup, until Settings says otherwise", async () => {
	const kim = await log("kim");
	assert.equal((await kim.read()).goal, 1);
	await kim.setGoal(4);
	assert.equal((await kim.read()).goal, 4);
	assert.equal((await (await log("sam")).read()).goal, 1);
});

test("the goal told to the assistant after Settings is the one that counts", async () => {
	const me = await server.as("noa");
	const noa = logOf({ ...me, answers: { linesPerDay: 6 } });
	await noa.setGoal(4);
	await noa.answersChanged({});
	assert.equal((await noa.read()).goal, 4, "nothing new was said");
	await noa.answersChanged({ linesPerDay: 2 });
	assert.equal((await noa.read()).goal, 6);
});

test("The assistant writes a line, and can undo it", async () => {
	const assistant = await connectTools(server, "lee");
	try {
		const added = await assistant.call("add_entry", { body: "Planted basil" });
		assert.match(added.out[0] ?? "", /^Written for/);
		const { entry } = JSON.parse(added.out[1] ?? "") as {
			entry: { id: string };
		};
		assert.match(
			(await assistant.call("read_log")).out.join(),
			/1 of 1.*basil/s,
		);
		await assistant.call("remove_entry", { id: entry.id });
		assert.deepEqual(await bodies("lee"), []);
		await assistant.call("remove_entry", { id: entry.id, restore: true });
		assert.deepEqual(await bodies("lee"), ["Planted basil"]);
		assert.equal(
			(await assistant.call("remove_entry", { id: "no" })).error,
			true,
		);
	} finally {
		await assistant.close();
	}
});
