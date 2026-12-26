// /api/backup: closed without its token, and a restore under open screens: they read again, the
// connected assistant stays connected, the person's data is the one of the backup. On PGlite always, on
// a real Postgres too when TEST_POSTGRES_URL names one.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { backup, live } from "../src/server/routes";
import { freshPostgresDatabase } from "../src/testing";
import { BASE, cookieOf, exampleApp, notes } from "./example";

const TOKEN = "t".repeat(40);
const call = (body?: string, token: string | null = TOKEN) => ({
	request: new Request(`${BASE}/api/backup`, {
		method: body === undefined ? "GET" : "POST",
		headers: token ? { authorization: `Bearer ${token}` } : {},
		body,
	}),
});
const note = (id: string) => ({
	id,
	owner: "alex",
	day: "2026-04-09",
	body: id,
});

afterEach(() => {
	delete process.env.BACKUP_TOKEN;
});

test("closed without a token, or with another one", async () => {
	const server = exampleApp();
	try {
		assert.equal((await backup.GET(call())).status, 404);
		process.env.BACKUP_TOKEN = TOKEN;
		for (const wrong of [null, "", "t", `${TOKEN}t`]) {
			assert.equal((await backup.GET(call(undefined, wrong))).status, 401);
			assert.equal((await backup.POST(call("{}", wrong))).status, 401);
		}
		assert.equal((await backup.GET(call())).status, 200);
		for (let i = 0; i < 20; i++) await backup.GET(call(undefined, "guess"));
		assert.equal((await backup.GET(call(undefined, "guess"))).status, 429);
		assert.equal(
			(await backup.GET(call())).status,
			200,
			"nobody locks the owner out",
		);
	} finally {
		await server.closeDb();
	}
});

test("a table the app names never leaves, and a restore leaves it alone", async () => {
	process.env.BACKUP_TOKEN = TOKEN;
	const server = exampleApp({ notInBackups: ["notes"] });
	try {
		const me = await server.as("alex");
		await me.db.insert(notes).values([note("a session with a bank")]);
		const said = await (await backup.GET(call())).text();
		assert.ok(!said.includes("a session with a bank"));
		const done = await backup.POST(call(said));
		assert.equal(done.status, 200);
		const db = await server.getDb();
		assert.deepEqual(await db.select().from(notes), [
			note("a session with a bank"),
		]);
	} finally {
		await server.closeDb();
	}
});

const POSTGRES = process.env.TEST_POSTGRES_URL;
for (const where of POSTGRES ? ["pglite", "postgres"] : ["pglite"])
	test(`${where}: a restore under open screens`, async () => {
		process.env.BACKUP_TOKEN = TOKEN;
		const pg =
			where === "postgres" ? await freshPostgresDatabase(POSTGRES ?? "") : null;
		if (pg) process.env.DATABASE_URL = pg.url;
		const forgotten: string[] = [];
		let first = 0;
		const server = exampleApp({
			onChange: (owner) => forgotten.push(owner),
			onFirstAccess: async () => first++,
		});
		const { oauthClients } = server.tables;
		const client = (clientId: string) => ({
			clientId,
			redirectUris: [],
			auth: "none" as const,
		});
		try {
			await (await server.as("alex")).db.insert(notes).values([note("a")]);
			await (await server.getDb()).insert(oauthClients).values(client("then"));
			const res = await backup.GET(call());
			assert.equal(res.headers.get("cache-control"), "private, no-store");
			const said = await res.text();
			assert.ok(!said.includes("oauth"), "who is connected is not in it");

			const db = await server.getDb();
			await db.insert(notes).values([note("b")]);
			await db.insert(oauthClients).values(client("now"));
			const refused = await backup.POST(call(said.slice(0, -20)));
			assert.equal(refused.status, 422);
			assert.match(await refused.text(), /not complete|cannot be read/);

			const screen = await live.GET({
				request: new Request(`${BASE}/api/live`, {
					headers: { cookie: cookieOf(server, "alex") },
				}),
			});
			const ended = screen.text();
			const done = await backup.POST(call(said));
			assert.equal(done.status, 200);
			assert.equal((await done.json()).rows.notes, 1);
			await ended; // the browser opens another one, and reads again

			const after = await server.getDb();
			assert.deepEqual(await after.select().from(notes), [note("a")]);
			assert.equal((await after.select().from(oauthClients)).length, 2);
			assert.deepEqual(forgotten.slice(-2).sort(), ["alex", "sam"]);
			await server.as("alex");
			assert.equal(first, 2, "the starting content is looked at again");
		} finally {
			await server.live.endAll();
			await server.closeDb();
			delete process.env.DATABASE_URL;
			await pg?.drop();
		}
	});
