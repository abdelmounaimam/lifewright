// createAppServer: what an app gets for a person, and the mistakes that stop the start.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { NEUTRAL_PLACE, profileSchema } from "@lifewright/core/profile";
import { pgSchema } from "drizzle-orm/pg-core";

import { dayIn } from "../src/dates";
import { connectTools, databaseProblems } from "../src/testing";
import { isViewer, NOBODY } from "../src/viewer";
import { exampleApp, MODULE, notes, PROFILE, TOOLS } from "./example";

const server = exampleApp();
after(server.closeDb);
/** One process holds one database: an app that needs its own starts from none. */
const emptied = async (options: Parameters<typeof exampleApp>[0]) => {
	await server.closeDb();
	return exampleApp(options);
};

test("a person comes with their day, their words and their answers", async () => {
	const alex = await server.as("alex");
	assert.equal(alex.subject.name, "Alex");
	assert.equal(alex.timeZone, "Pacific/Auckland");
	assert.equal(alex.today, dayIn("Pacific/Auckland"));
	assert.deepEqual(alex.answers, { goal: 5 });
	const viewer = server.viewer("alex");
	assert.ok(isViewer(viewer));
	assert.equal(viewer.locale, "en-US");
	assert.ok(!JSON.stringify(viewer).includes("sugar"), "principles stay here");
});

test("the same person inside a transaction: all of it, or nothing", async () => {
	const alex = await server.as("alex");
	const count = async () => (await alex.db.select().from(notes)).length;
	const write = (fail: boolean) =>
		alex.db.transaction(async (tx) => {
			const inside = alex.within(tx);
			assert.equal(inside.today, alex.today);
			await inside
				.within(tx)
				.db.insert(notes)
				.values({ id: "n", body: "b", owner: inside.owner, day: inside.today });
			if (fail) throw new Error("no");
		});
	await assert.rejects(write(true), /no/);
	assert.equal(await count(), 0);
	await write(false);
	assert.equal(await count(), 1);
});

test("someone else shares the place, never the name, the principles or the answers", async () => {
	const sam = await server.as("sam");
	assert.equal(sam.timeZone, "Pacific/Auckland");
	assert.equal(sam.subject.name, null);
	assert.deepEqual(sam.subject.principles, []);
	assert.deepEqual(sam.answers, { goal: 3 }, "the default of module.json");
	assert.deepEqual(
		[(await server.as("alex")).isCopyOwner, sam.isCopyOwner],
		[true, false],
	);
});

test("without a profile: neutral, on the server and on a device that knows nobody", async () => {
	const app = exampleApp({ profile: null });
	assert.equal(app.viewer("alex").timeZone, "UTC");
	const { language: _l, country: _c, ...place } = NEUTRAL_PLACE;
	assert.deepEqual(NOBODY, { label: null, name: null, ...place });
});

test("APP_TZ wins over the profile", () => {
	process.env.APP_TZ = "America/Lima";
	try {
		assert.equal(exampleApp().viewer("alex").timeZone, "America/Lima");
		process.env.APP_TZ = "Nowhere/Land";
		assert.throws(() => exampleApp(), /Nowhere\/Land/);
	} finally {
		delete process.env.APP_TZ;
	}
});

test("a wrong profile stops the start and says where; an answer that no longer fits does not", async () => {
	process.env.LIFEWRIGHT_PROFILE = JSON.stringify({
		...PROFILE,
		people: { alex: { ...PROFILE.people.alex, currency: "moon" } },
	});
	try {
		assert.throws(
			() => exampleApp({ profile: undefined }),
			/people\.alex\.currency: not a currency code/,
		);
	} finally {
		delete process.env.LIFEWRIGHT_PROFILE;
	}
	const wrongAnswer = profileSchema.parse({
		...PROFILE,
		people: {
			alex: { ...PROFILE.people.alex, modules: { example: { goal: 900 } } },
		},
	});
	// an update may change a question: the app still starts, with the default
	const app = exampleApp({ profile: wrongAnswer });
	assert.deepEqual((await app.as("alex")).answers, { goal: 3 });
	await app.closeDb();
});

test("an app that names its schema or its migrations wrong does not start", async () => {
	assert.throws(
		() => exampleApp({ pgSchema: pgSchema("other") }),
		/module\.json says "example"/,
	);
	const app = await emptied({
		migrations: () => [{ name: "0002_mine.sql", sql: "SELECT 1" }],
	});
	await assert.rejects(app.getDb(), /start at 0100/);
	assert.throws(
		() =>
			exampleApp({
				notifications: [{ id: "updates", label: "x", detail: "x" }],
			}),
		/same id/,
	);
	assert.throws(() => exampleApp({ module: { ...MODULE, id: "Bad Id" } }));
});

test("onFirstAccess runs once for each person, again after a failure, before anything else", async () => {
	const calls: string[] = [];
	let fail = true;
	const app = exampleApp({
		onFirstAccess: async (me) => {
			calls.push(me.owner);
			if (fail) throw new Error("no");
		},
	});
	try {
		await assert.rejects(app.as("alex"), /no/);
		fail = false;
		await Promise.all([app.as("alex"), app.as("alex"), app.as("sam")]);
		await app.as("alex");
		assert.deepEqual(calls, ["alex", "alex", "sam"]);
	} finally {
		await app.closeDb();
	}
});

test("the database is what the code says, and databaseProblems sees when it is not", async () => {
	assert.deepEqual(await databaseProblems(server), []);
	const app = await emptied({
		migrations: () => [
			{
				name: "0100_bad.sql",
				sql: `CREATE TABLE notes (id text PRIMARY KEY, owner text NOT NULL, day date NOT NULL);
CREATE TABLE extra (id text PRIMARY KEY);
CREATE VIEW peek AS SELECT id FROM extra;`,
			},
		],
	});
	try {
		const problems = (await databaseProblems(app)).join("\n");
		for (const expected of [
			/notes.*body/,
			/notes.*day/,
			/extra.*owner/,
			/peek/,
			/notes: open screens never hear/,
		])
			assert.match(problems, expected);
	} finally {
		await app.closeDb();
	}
});

test("The assistant's tools work for the person signed in, and know how to talk to them", async () => {
	const alex = await connectTools(server, "alex");
	const sam = await connectTools(server, "sam");
	try {
		const { tools } = await alex.client.listTools();
		assert.deepEqual(
			tools.map((t) => t.name),
			["read_notes", "add_note"],
		);
		const said = alex.client.getInstructions() ?? "";
		assert.match(said, /^Notes, one line each\./);
		for (const x of ["Alex", "en-US", "Pacific/Auckland", "NZD", "No sugar."])
			assert.ok(said.includes(x), x);
		assert.ok(!(sam.client.getInstructions() ?? "").includes("Alex"));

		assert.equal(
			(await alex.call("add_note", { id: "n1", body: "mine" })).error,
			false,
		);
		assert.match((await alex.call("read_notes")).out.join(), /mine/);
		assert.ok(!(await sam.call("read_notes")).out.join().includes("mine"));
	} finally {
		await alex.close();
		await sam.close();
	}
});

test("an app may say less, and give fewer tools, to who asked for less", async () => {
	const app = await emptied({
		mcp: {
			instructions: (me) => `${me.owner} wants ${String(me.answers.goal)}.`,
			consent: "read notes",
			tools: async (me) => (me.answers.goal === 5 ? TOOLS : TOOLS.slice(0, 1)),
		},
	});
	const seen = async (owner: string) => {
		const c = await connectTools(app, owner);
		try {
			return {
				said: (c.client.getInstructions() ?? "").split("\n")[0],
				tools: (await c.client.listTools()).tools.map((t) => t.name),
			};
		} finally {
			await c.close();
		}
	};
	try {
		assert.deepEqual(await seen("alex"), {
			said: "alex wants 5.",
			tools: ["read_notes", "add_note"],
		});
		assert.deepEqual(await seen("sam"), {
			said: "sam wants 3.",
			tools: ["read_notes"],
		});
	} finally {
		await app.closeDb();
	}
});
