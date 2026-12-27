// The pictures in a backup, and those that go away: none is lost, none is named that is not there. On PGlite
// always, on a real Postgres too when TEST_POSTGRES_URL names one.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq, sql } from "drizzle-orm";

import { fileId } from "../src/server/files";
import { sweepFiles } from "../src/server/files-sweep";
import { backup } from "../src/server/routes";
import { BASE, DATABASES, type exampleApp, jpeg, notes } from "./example";

const TOKEN = "t".repeat(40);
before(() => {
	process.env.BACKUP_TOKEN = TOKEN;
});
after(() => {
	delete process.env.BACKUP_TOKEN;
});

const ask = (
	method: "GET" | "PUT" | "POST",
	query = "",
	body?: string | Uint8Array<ArrayBuffer>,
	token = TOKEN,
) =>
	backup[method]({
		request: new Request(`${BASE}/api/backup${query}`, {
			method,
			headers: { authorization: `Bearer ${token}` },
			body,
		}),
	});
const errorOf = async (res: Response) =>
	((await res.json()) as { error: string }).error;
const rows = async () => (await ask("GET")).text();
const content = (text: string) => text.slice(text.indexOf("\n") + 1);
const held = async () =>
	((await (await ask("GET", "?files")).json()) as { files: string[] }).files;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

/** A picture, and a note that names it. */
async function photo(server: ReturnType<typeof exampleApp>, note: string) {
	const bytes = new Uint8Array(jpeg(1_200_000));
	const me = await server.as("alex");
	const { id } = await me.files.put(bytes);
	await me.db
		.insert(notes)
		.values({ id: note, owner: "alex", day: "2026-04-09", body: `see ${id}.` });
	return { id, bytes };
}

for (const { where, on } of DATABASES)
	describe(where, () => {
		test(
			"an app without a picture: its backup does not speak of them",
			on({}, async (server) => {
				await (
					await server.as("alex")
				).db
					.insert(notes)
					.values({ id: "a", owner: "alex", day: "2026-04-09", body: "a" });
				const text = await rows();
				assert.ok(!content(text).includes("stored_"));
				assert.ok(
					!Object.hasOwn(
						JSON.parse(text.split("\n")[0]).tables,
						"stored_files",
					),
				);
				assert.equal((await ask("POST", "", text)).status, 200);
				assert.equal(content(await rows()), content(text));

				// made before the frame knew pictures
				const [head, ...rest] = text.split("\n");
				const old = JSON.parse(head);
				old.migrations = old.migrations.filter(
					(m: { name: string }) => m.name !== "0004_files.sql",
				);
				const before = [JSON.stringify(old), ...rest].join("\n");
				const { id } = await (await server.as("alex")).files.put(jpeg(50));
				assert.equal((await ask("POST", "", before)).status, 200);
				const me = await server.as("alex");
				assert.deepEqual(await me.files.list(), []);
				assert.deepEqual(await held(), [id], "for the sweep");
				await me.files.put(jpeg(50));
			}),
		);

		test(
			"pictures arrive before the rows that name them, or nothing changes",
			on({}, async (server) => {
				const { id, bytes } = await photo(server, "a");
				const text = await rows();
				assert.ok(text.length < 5000, "the bytes are not in the rows");
				assert.deepEqual(await held(), [id]);
				const given = await ask("GET", `?file=${id}`);
				assert.deepEqual(new Uint8Array(await given.arrayBuffer()), bytes);
				assert.equal((await ask("GET", "?file=nope")).status, 404);
				for (const [method, query] of [
					["GET", "?files"],
					["GET", `?file=${id}`],
					["PUT", `?file=${id}`],
				] as const) {
					const body = method === "PUT" ? bytes : undefined;
					assert.equal((await ask(method, query, body, "guess")).status, 401);
				}

				// lost: another computer, an empty app
				const db = await server.getDb();
				const { storedBytes, storedFiles } = server.tables;
				const empty = async () => {
					for (const table of [storedBytes, storedFiles, notes])
						await db.delete(table);
				};
				await empty();
				const early = await ask("POST", "", text);
				assert.equal(early.status, 422);
				assert.match(await errorOf(early), /1 pictures .* did not arrive/);
				assert.deepEqual(await db.select().from(notes), []);

				const damaged = bytes.slice();
				damaged[99] ^= 1;
				const no = await ask("PUT", `?file=${id}`, damaged);
				assert.equal(no.status, 422);
				assert.match(await errorOf(no), /damaged/);
				assert.equal((await ask("PUT", `?file=${id}`, bytes)).status, 200);
				// the database lost a bit since
				await db.update(storedBytes).set({ bytes: damaged });
				assert.equal((await ask("POST", "", text)).status, 422);
				assert.deepEqual(await held(), [], "a damaged one is asked for again");
				await ask("PUT", `?file=${id}`, bytes);

				assert.equal((await ask("POST", "", text)).status, 200);
				assert.equal(content(await rows()), content(text));
				const back = await (await server.as("alex")).files.read(id);
				assert.deepEqual(back?.bytes, bytes);
			}),
		);

		test(
			"a picture goes 30 days after nothing names it, and an Undo finds it",
			on({}, async (server) => {
				const kept = await photo(server, "kept");
				const { id } = await photo(server, "gone");
				const d = await server.getDatabase();
				const me = await server.as("alex");
				const inUse = async () =>
					(await me.files.list())
						.filter((f) => !f.unusedSince)
						.map((f) => f.id)
						.sort();
				await sweepFiles(d);
				assert.deepEqual(await inUse(), [id, kept.id].sort());

				const gone = eq(notes.id, "gone");
				const [row] = await me.db.delete(notes).where(gone).returning();
				await sweepFiles(d);
				assert.deepEqual(await inUse(), [kept.id]);
				await sweepFiles(d, inDays(29));
				assert.ok(await me.files.read(id));
				// an Undo at the last moment
				await me.db.insert(notes).values(row);
				assert.equal(await sweepFiles(d, inDays(31)), 0);
				assert.deepEqual(await inUse(), [id, kept.id].sort());

				await me.db.delete(notes).where(gone);
				await me.files.remove(id);
				assert.equal(await sweepFiles(d, inDays(31)), 1);
				assert.equal(await me.files.read(id), null);
				assert.deepEqual(await held(), [kept.id]);
				assert.ok(await me.files.read(kept.id));
			}),
		);

		test(
			"erased: gone at once, with the row or not at all, and someone else keeps theirs",
			on({}, async (server) => {
				const { id, bytes } = await photo(server, "me");
				const [alex, sam] = [await server.as("alex"), await server.as("sam")];
				const erase = (fails: boolean) =>
					alex.db.transaction(async (tx) => {
						await tx.delete(notes).where(eq(notes.id, "me"));
						assert.equal(await alex.within(tx).files.erase(id), true);
						if (fails) throw new Error("something else failed");
					});
				await assert.rejects(erase(true));
				assert.ok(await alex.files.read(id));
				assert.equal(await sam.files.erase(id), false, "not theirs");
				assert.deepEqual(await held(), [id]);

				const old = await rows();
				await erase(false);
				assert.equal(await alex.files.read(id), null);
				assert.deepEqual(await held(), []);
				const asked = new Request(`${BASE}/api/files/${id}`);
				assert.equal((await alex.files.give(asked, id)).status, 404);
				assert.equal(await alex.files.erase(id), false);
				const text = await rows();
				assert.ok(!text.includes('"t":"stored_files"'));
				assert.ok(text.includes(`{"t":"erased_files","r":["${id}"`));

				// a backup of before brings it back, and it is erased no more
				await ask("PUT", `?file=${id}`, bytes);
				assert.equal((await ask("POST", "", old)).status, 200);
				const [me, other] = [await server.as("alex"), await server.as("sam")];
				assert.ok(await me.files.read(id));
				assert.ok(!content(await rows()).includes("erased_files"));

				await other.files.put(bytes);
				assert.equal(await me.files.erase(id), true);
				assert.equal(await me.files.read(id), null);
				assert.ok(await other.files.read(id));
				assert.ok(!content(await rows()).includes("erased_files"));

				await other.files.erase(id);
				await other.files.put(bytes);
				assert.ok(
					!content(await rows()).includes("erased_files"),
					"kept again",
				);
				await other.files.erase(id);
				await sweepFiles(await server.getDatabase(), inDays(91));
				assert.ok(
					!content(await rows()).includes("erased_files"),
					"its name goes too",
				);
			}),
		);

		test(
			"erased, when someone else had let the same picture go: nobody has it any more",
			on({}, async (server) => {
				const { id, bytes } = await photo(server, "me");
				const [alex, sam] = [await server.as("alex"), await server.as("sam")];
				const samHasIt = async (note: string) => {
					await sam.files.put(bytes);
					await sam.db.insert(notes).values({
						id: note,
						owner: "sam",
						day: "2026-04-09",
						body: id,
					});
				};
				await samHasIt("theirs");
				await sam.db.delete(notes).where(eq(notes.id, "theirs"));
				await sam.files.remove(id);
				await alex.db.delete(notes).where(eq(notes.id, "me"));
				assert.equal(await alex.files.erase(id), true);
				assert.ok(!(await sam.files.read(id)));
				assert.deepEqual(await held(), []);
				assert.ok((await rows()).includes(`{"t":"erased_files","r":["${id}"`));

				// but an Undo names it again, and the sweep has not seen it yet
				await samHasIt("theirs");
				await sam.files.remove(id);
				await alex.files.put(bytes);
				assert.equal(await alex.files.erase(id), true);
				assert.ok(await sam.files.read(id));
				assert.ok(!content(await rows()).includes("erased_files"));
			}),
		);

		test(
			"an earlier day comes back: what was erased since stays on the list, what was removed has its 30 days",
			on({}, async (server) => {
				const back = await photo(server, "back");
				const me = await server.as("alex");
				const removed = await me.files.put(jpeg(500));
				await me.files.remove(removed.id);
				await (
					await server.getDb()
				).execute(
					sql`UPDATE stored_files SET unused_since = now() - interval '40 days' WHERE unused_since IS NOT NULL`,
				);
				const without = async (id: string) => {
					await me.db.delete(notes).where(eq(notes.body, `see ${id}.`));
					await me.files.erase(id);
				};
				const old = await rows();
				const since = await photo(server, "since");
				await without(since.id);
				await without(back.id);
				await ask("PUT", `?file=${back.id}`, back.bytes);

				const kept = async () => {
					const text = await rows();
					return [since.id, back.id].filter((id) =>
						text.includes(`{"t":"erased_files","r":["${id}"`),
					);
				};
				assert.deepEqual(await kept(), [since.id, back.id]);
				assert.equal((await ask("POST", "?earlier", old)).status, 200);
				assert.deepEqual(await kept(), [since.id], "one of them is here again");
				assert.equal(await sweepFiles(await server.getDatabase()), 0);
				const again = await server.as("alex");
				assert.ok(await again.files.read(removed.id), "Undo has its 30 days");

				// from one place to another, what left is what arrives
				assert.equal((await ask("POST", "", old)).status, 200);
				assert.equal(content(await rows()), content(old));
			}),
		);

		test(
			"many pictures, and many rows that hold as long a text: the sweep stays short",
			on({}, async (server) => {
				const d = await server.getDatabase();
				// the sweep has nothing to do before the first one
				await (await server.as("alex")).files.put(jpeg(500));
				await d.runner.transaction((tx) =>
					tx.exec(
						`INSERT INTO "${d.schema}".stored_files (owner, id, type, size)
						   SELECT 'alex', encode(sha256(('f' || i)::bytea), 'hex'), 'image/jpeg', 1 FROM generate_series(1, 5000) i;
						 CREATE TABLE "${d.schema}".long AS
						   SELECT encode(sha256(i::text::bytea), 'hex') || 'ab' AS v FROM generate_series(1, 1000) i;
						 CREATE TABLE "${d.schema}".exact AS
						   SELECT encode(sha256(i::text::bytea), 'hex') AS v FROM generate_series(1, 30000) i`,
					),
				);
				const start = performance.now();
				await sweepFiles(d);
				const took = performance.now() - start;
				assert.ok(took < 15_000, `${Math.round(took)} ms`);
			}),
		);

		test(
			"erased while someone else is keeping the same picture: theirs is whole",
			on({}, async (server) => {
				const { id, bytes } = await photo(server, "me");
				const [alex, sam] = [await server.as("alex"), await server.as("sam")];
				let erasing: Promise<boolean> | undefined;
				await sam.db.transaction(async (tx) => {
					await sam.within(tx).files.put(bytes);
					erasing = alex.files.erase(id);
					await new Promise((done) => setTimeout(done, 200));
				});
				assert.equal(await erasing, true);
				assert.equal(await alex.files.read(id), null);
				assert.deepEqual((await sam.files.read(id))?.bytes, bytes);
			}),
		);

		test(
			"bytes that wait for their rows are left a day; someone else's copy stays",
			on({}, async (server) => {
				const bytes = new Uint8Array(jpeg(500));
				const d = await server.getDatabase();
				await ask("PUT", `?file=${fileId(bytes)}`, bytes);
				await sweepFiles(d);
				assert.equal((await held()).length, 1);
				await sweepFiles(d, inDays(2));
				assert.deepEqual(await held(), []);

				const [alex, sam] = [await server.as("alex"), await server.as("sam")];
				const { id } = await alex.files.put(bytes);
				await sweepFiles(d);
				await sam.files.put(bytes);
				assert.equal(await sweepFiles(d, inDays(30.5)), 1);
				assert.equal(await alex.files.read(id), null);
				assert.ok(await sam.files.read(id));
			}),
		);

		test(
			"a picture is in use whatever the row that names it looks like",
			on({}, async (server) => {
				const me = await server.as("alex");
				const d = await server.getDatabase();
				const named = new Map<string, string>();
				// Postgres writes a column of bytes in another way when it is told to
				await d.runner.transaction((tx) =>
					tx.exec("SELECT set_config('bytea_output', 'escape', false)"),
				);
				for (const [columns, values] of [
					["r text, v text", "'red', '$'"],
					[
						"r int, f int, m int, run int, hex int, s int, v text",
						"1, 2, 3, 4, 5, 6, '$'",
					],
					["m text[], v text", "ARRAY['red'], '$'"],
					["id text, owner text", "'$', 'sam'"],
					["v jsonb", `'{"a": [{"b": "$"}]}'`],
					["v text[]", "ARRAY['x', '$']"],
					["v bytea", "'\\x$'"],
					["v bytea", "'\\xab$cd'"],
					["v text", "'thumb$'"],
					["v text", `'${"0".repeat(64)}$'`],
					["v text", "upper('$')"],
				]) {
					const { id } = await me.files.put(jpeg(500));
					const table = `"the ""r"" ${named.size}"`;
					await d.runner.transaction((tx) =>
						tx.exec(
							`CREATE TABLE "${d.schema}".${table} (${columns});
							 INSERT INTO "${d.schema}".${table} VALUES (${values.replace("$", id)})`,
						),
					);
					named.set(id, `(${columns}) VALUES (${values})`);
				}
				for (const table of ["r", "f", "hex", "named", "seen"]) {
					const { id } = await me.files.put(jpeg(500));
					await d.runner.transaction((tx) =>
						tx.exec(
							`CREATE TABLE "${d.schema}".${table} AS SELECT '${id}' AS ${table}`,
						),
					);
					named.set(id, table);
				}
				const none = await me.files.put(jpeg(500));
				await sweepFiles(d);
				assert.equal(await sweepFiles(d, inDays(31)), 1);
				assert.equal(await me.files.read(none.id), null);
				for (const [id, how] of named)
					assert.equal((await me.files.find(id))?.unusedSince, null, how);
			}),
		);

		test(
			"one table that cannot be read: nothing goes away",
			on({}, async (server) => {
				const me = await server.as("alex");
				const d = await server.getDatabase();
				const { id } = await me.files.put(jpeg(500));
				await sweepFiles(d);
				const run = (script: string) =>
					d.runner.transaction((tx) => tx.exec(script));
				await run(
					`CREATE FOREIGN DATA WRAPPER nothing; CREATE SERVER far FOREIGN DATA WRAPPER nothing;
					 CREATE FOREIGN TABLE "${d.schema}".far (v text) SERVER far`,
				);
				await assert.rejects(sweepFiles(d, inDays(31)));
				await assert.rejects(sweepFiles(d, inDays(62)));
				assert.ok(await me.files.read(id));
				await run("DROP FOREIGN DATA WRAPPER nothing CASCADE");
				assert.equal(await sweepFiles(d, inDays(31)), 1);
			}),
		);

		test(
			"a table that never leaves the server keeps its picture when an older backup comes back",
			on({ notInBackups: ["notes"] }, async (server) => {
				const old = await rows();
				const { id, bytes } = await photo(server, "a");
				const me = await server.as("alex");
				const gone = await me.files.put(jpeg(500));
				assert.equal((await ask("POST", "", old)).status, 200);
				const after = await server.as("alex");
				assert.deepEqual((await after.files.read(id))?.bytes, bytes);
				assert.equal(await after.files.find(gone.id), null);
				await sweepFiles(await server.getDatabase(), inDays(31));
				assert.ok(await after.files.read(id));
			}),
		);

		if (where === "postgres")
			test(
				"the sweep never takes what someone is at work on, and stops nobody",
				on({}, async (server) => {
					const me = await server.as("alex");
					const d = await server.getDatabase();
					const db = await server.getDb();
					const { id } = await me.files.put(jpeg(500));
					await sweepFiles(d);
					// an Undo, written and not finished when the last day passes
					await me.db.transaction(async (tx) => {
						await tx
							.insert(notes)
							.values({ id: "u", owner: "alex", day: "2026-04-09", body: id });
						assert.equal(await sweepFiles(d, inDays(31)), 0);
						// the other table, that the sweep holds first
						await me.within(tx).files.put(jpeg(500));
					});
					assert.ok(await me.files.read(id));

					for (let i = 0; i < 15; i++) {
						const bytes = jpeg(500);
						const again = await me.files.put(bytes);
						await db.execute(
							sql`UPDATE stored_files SET unused_since = now() - interval '40 days' WHERE id = ${again.id}`,
						);
						await db.execute(
							sql`UPDATE stored_bytes SET arrived_at = now() - interval '40 days'`,
						);
						await Promise.all([
							sweepFiles(d),
							me.db.transaction(async (tx) => {
								await me.within(tx).files.put(bytes);
								await new Promise((done) => setTimeout(done, i % 5));
								await tx.insert(notes).values({
									id: `n${i}`,
									owner: "alex",
									day: "2026-04-09",
									body: again.id,
								});
							}),
						]);
						assert.ok(await me.files.read(again.id));
					}
				}),
			);
	});
