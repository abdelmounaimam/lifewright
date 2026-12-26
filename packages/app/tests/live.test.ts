// Live screens on the real database: a committed write reaches its owner's open screens and nobody
// else's, a rolled back one reaches nobody. On PGlite always, on a real Postgres too when
// TEST_POSTGRES_URL names one.

import assert from "node:assert/strict";
import { test } from "node:test";

import { live } from "../src/server/routes";
import { freshPostgresDatabase } from "../src/testing";
import { BASE, cookieOf, exampleApp, notes } from "./example";

/** The events of a stream, as they come. */
function follow(res: Response) {
	const seen: string[] = [];
	const reader = res.body?.getReader();
	assert.ok(reader);
	const text = new TextDecoder();
	const ended = (async () => {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			for (const m of text.decode(value).matchAll(/data: (.*)/g))
				seen.push(m[1] ?? "");
		}
	})();
	return { seen, ended, stop: () => reader.cancel() };
}
const settle = () => new Promise((r) => setTimeout(r, 200));

const POSTGRES = process.env.TEST_POSTGRES_URL;
for (const where of POSTGRES ? ["pglite", "postgres"] : ["pglite"])
	test(`${where}: a write reaches its owner's open screens, and only theirs`, async () => {
		const pg =
			where === "postgres" ? await freshPostgresDatabase(POSTGRES ?? "") : null;
		if (pg) process.env.DATABASE_URL = pg.url;
		const server = exampleApp();
		const open = async (who: "alex" | "sam") =>
			follow(
				await live.GET({
					request: new Request(`${BASE}/api/live`, {
						headers: { cookie: cookieOf(server, who) },
					}),
				}),
			);
		try {
			const alex = await open("alex");
			const sam = await open("sam");
			await settle();
			// a stream opens on "read again": what was written before it is not missed
			assert.deepEqual(alex.seen.splice(0), ['{"table":null}']);
			assert.deepEqual(sam.seen.splice(0), ['{"table":null}']);

			const db = await server.getDb();
			const note = (id: string) => ({
				id,
				owner: "alex",
				day: "2026-04-09",
				body: "x",
			});
			await db.insert(notes).values([note("a"), note("b"), note("c")]);
			await settle();
			assert.deepEqual(alex.seen.splice(0), ['{"table":"notes"}']);

			await assert.rejects(
				db.transaction(async (tx) => {
					await tx.insert(notes).values(note("d"));
					throw new Error("rolled back");
				}),
			);
			await settle();
			assert.deepEqual(alex.seen, []);
			assert.deepEqual(sam.seen, []);
			await alex.stop();
			// the server stops: a stream left open would hold it
			await server.live.endAll();
			await sam.ended;
		} finally {
			await server.closeDb();
			delete process.env.DATABASE_URL;
			await pg?.drop();
		}
	});
