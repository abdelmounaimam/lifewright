// Run: pnpm test. The database layer on PGlite in memory (no DATABASE_URL under node --test): where the
// database lives, the migration runner, the one database per process, app_meta and the owner purge.
// The adoption of the old layout and the schemas are in adopt.test.ts. Each app's own test
// (src/db/db.test.ts) checks its migration files and tables.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { eq, sql } from "drizzle-orm";
import { pgSchema, text } from "drizzle-orm/pg-core";

import { createConfig } from "../config.server";
import { defineEnv } from "../env.server";
import { createDatabase, dbConfig, pgliteWarning } from "./client.server";
import { createMeta } from "./meta.server";
import { type Migration, runMigrations, sortMigrations } from "./migrate";
import { migrationsFromDisk, migrationsFromGlob } from "./migrations.server";
import { purgeUnknownOwners } from "./purge.server";
import { infraTables } from "./schema";

const readerOf = (values: Record<string, string | undefined>) =>
	defineEnv({}, { source: () => values }).platform;

const platformtest = pgSchema("platformtest");
const { appMeta } = infraTables(platformtest);
const notes = platformtest.table("notes", {
	owner: text("owner").notNull(),
	body: text("body").notNull(),
});
const schema = { appMeta, notes };
const app = { name: "platformtest", tables: ["app_meta", "notes"] };
const MIGRATIONS: Migration[] = [
	{
		name: "0001_infra.sql",
		sql: `CREATE TABLE app_meta (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());`,
	},
	{
		name: "0002_notes.sql",
		sql: "CREATE TABLE notes (owner text NOT NULL, body text NOT NULL);",
	},
];

const config = createConfig(defineEnv({}).platform);
const database = createDatabase({
	app: "platformtest",
	config,
	pgSchema: platformtest,
	schema,
	migrations: () => MIGRATIONS,
});
after(database.closeDb);

test("the PGlite line in production: lost on a plain disk, kept on a Railway volume", () => {
	assert.equal(
		pgliteWarning({ url: "postgres://x" }, readerOf({})),
		null,
		"Postgres: nothing to say",
	);
	assert.equal(pgliteWarning({ dataDir: ":memory:" }, readerOf({})), null);
	assert.match(
		pgliteWarning({ dataDir: "/app/.data/pglite" }, readerOf({})) ?? "",
		/Data is lost on redeploy/,
	);
	const onVolume =
		pgliteWarning(
			{ dataDir: "/data/pglite" },
			readerOf({ RAILWAY_VOLUME_MOUNT_PATH: "/data" }),
		) ?? "";
	assert.match(onVolume, /on the volume mounted at \/data/);
	assert.doesNotMatch(onVolume, /lost/);
	// a volume elsewhere does not keep a folder outside it ("/data2" is not under "/data")
	assert.match(
		pgliteWarning(
			{ dataDir: "/data2/pglite" },
			readerOf({ RAILWAY_VOLUME_MOUNT_PATH: "/data" }),
		) ?? "",
		/Data is lost on redeploy/,
	);
});

test("tests never touch a real database", () => {
	assert.deepEqual(dbConfig(readerOf({ NODE_TEST_CONTEXT: "child-v8" })), {
		dataDir: ":memory:",
	});
	assert.deepEqual(dbConfig(readerOf({ DATABASE_URL: "postgres://x" })), {
		url: "postgres://x",
	});
	assert.deepEqual(dbConfig(readerOf({ DATABASE_URL: "  postgres://y " })), {
		url: "postgres://y",
	});
	assert.match(
		dbConfig(readerOf({ DATA_DIR: "/srv/data" })).dataDir ?? "",
		/\/srv\/data\/pglite$/,
	);
	assert.deepEqual(dbConfig(readerOf({ DATA_DIR: ":memory:" })), {
		dataDir: ":memory:",
	});
	assert.equal(
		dbConfig(readerOf({})).dataDir,
		path.join(process.cwd(), ".data", "pglite"),
	);
});

test("migration names: numbered, lowercase, never the same number twice", () => {
	assert.doesNotThrow(() => sortMigrations(MIGRATIONS));
	assert.deepEqual(
		sortMigrations([...MIGRATIONS].reverse()).map((m) => m.name),
		["0001_infra.sql", "0002_notes.sql"],
	);
	assert.throws(() => sortMigrations([{ name: "1_bad.sql", sql: "" }]));
	assert.throws(() =>
		sortMigrations([
			{ name: "0002_a.sql", sql: "" },
			{ name: "0002_b.sql", sql: "" },
		]),
	);
});

test("migration files: from Vite's glob or from disk, named by their file", () => {
	assert.deepEqual(
		migrationsFromGlob({ "./migrations/0001_infra.sql": "SELECT 1;" }),
		[{ name: "0001_infra.sql", sql: "SELECT 1;" }],
	);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "platform-migrations-"));
	try {
		fs.writeFileSync(path.join(dir, "0001_a.sql"), "SELECT 1;");
		fs.writeFileSync(path.join(dir, "README.md"), "not a migration");
		assert.deepEqual(migrationsFromDisk(pathToFileURL(`${dir}/`)), [
			{ name: "0001_a.sql", sql: "SELECT 1;" },
		]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("migrations apply once, in order, and a failing batch changes nothing", async () => {
	const extra: Migration = {
		name: "0099_test.sql",
		sql: "CREATE TABLE t_test (id int PRIMARY KEY); INSERT INTO t_test VALUES (1);",
	};
	const d = await database.openDatabase({
		dataDir: ":memory:",
		migrations: [...MIGRATIONS, extra],
	});
	try {
		assert.deepEqual(
			await runMigrations(d.runner, [...MIGRATIONS, extra], { schema: app }),
			[],
		);
		const recorded = await d.runner.transaction((tx) =>
			tx.query<{ name: string; checksum: string }>(
				"SELECT name, checksum FROM platformtest._migrations ORDER BY name",
			),
		);
		assert.deepEqual(
			recorded.map((r) => r.name),
			["0001_infra.sql", "0002_notes.sql", "0099_test.sql"],
		);
		// the checksum: the first 16 hex characters of the file's sha256 (stable: every database holds it)
		assert.ok(recorded.every((r) => /^[0-9a-f]{16}$/.test(r.checksum)));
		await assert.rejects(
			runMigrations(
				d.runner,
				[
					...MIGRATIONS,
					extra,
					{ name: "0100_good.sql", sql: "CREATE TABLE t_good (id int);" },
					{ name: "0101_bad.sql", sql: "CREATE TABLE nope (;" },
				],
				{ schema: app },
			),
			/0101_bad\.sql/,
		);
		const left = await d.runner.transaction((tx) =>
			tx.query<{ n: number }>(
				"SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 't_good'",
			),
		);
		assert.equal(left[0].n, 0);
	} finally {
		await d.close();
	}
});

test("one database per process, on globalThis under the app's key", async () => {
	const first = database.getDatabase();
	assert.equal(database.getDatabase(), first);
	assert.equal(Reflect.get(globalThis, "__platformtestDb"), first);
	assert.equal((await first).kind, "pglite");
	assert.equal(await database.dbHealth(), "ok");
	// a second module copy (dev) built from the same app name finds the same one
	const copy = createDatabase({
		app: "platformtest",
		config,
		pgSchema: platformtest,
		schema,
		migrations: () => MIGRATIONS,
	});
	assert.equal(copy.getDatabase(), first);
	await database.closeDb();
	assert.equal(Reflect.get(globalThis, "__platformtestDb"), undefined);
	assert.notEqual(database.getDatabase(), first);
});

test("app_meta: one JSON value per key, replaced on write", async () => {
	const { getMeta, setMeta } = createMeta(database.getDb, appMeta);
	assert.equal(await getMeta("build"), null);
	await setMeta("build", { version: "a" });
	await setMeta("build", { version: "b" });
	assert.deepEqual(await getMeta<{ version: string }>("build"), {
		version: "b",
	});
	const db = await database.getDb();
	const rows = await db.select().from(appMeta).where(eq(appMeta.key, "build"));
	assert.equal(rows.length, 1);
	assert.ok(rows[0].updatedAt instanceof Date);
});

test("the owner purge: only rows of owners no longer listed, and nothing with no owner listed", async () => {
	const db = await database.getDb();
	await db.delete(notes);
	await db.insert(notes).values([
		{ owner: "alice", body: "a" },
		{ owner: "bob", body: "b" },
		{ owner: "gone", body: "c" },
	]);
	const log = console.log;
	console.log = () => {};
	try {
		// an empty ACCESS_CODES never erases everyone
		await purgeUnknownOwners(database.getDb, [], "platformtest");
		assert.equal((await db.select().from(notes)).length, 3);
		// another app's table of the same database, with an owner column: never touched
		await db.execute(sql`create schema other`);
		await db.execute(sql`create table other.notes (owner text not null)`);
		await db.execute(sql`insert into other.notes values ('gone')`);
		await purgeUnknownOwners(database.getDb, ["alice", "bob"], "platformtest");
	} finally {
		console.log = log;
	}
	const left = await db.select().from(notes).orderBy(notes.owner);
	assert.deepEqual(
		left.map((r) => r.owner),
		["alice", "bob"],
	);
	// tables without an owner column are left alone (the row the app_meta test wrote)
	assert.equal((await db.select().from(appMeta)).length, 1);
	const { runner } = await database.getDatabase();
	const other = await runner.transaction((tx) =>
		tx.query("select owner from other.notes"),
	);
	assert.equal(other.length, 1, "the purge stays in the app's schema");
});
