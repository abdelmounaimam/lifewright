// Run: pnpm test. Published views (published.server.ts), on real migrated databases: two small apps,
// "scale" (publishes its body weight as a view, by a migration) and "diary" (reads it), each migrated by
// the runner into its own schema of ONE database, PGlite in a folder, and a real Postgres server too
// when TEST_POSTGRES_URL names one. The reader gets one owner's rows, typed; { available: false } on a
// database without the view; nothing can be written through a read; a broken contract throws. The
// view checks of the testing kit, the owner and day rule and the drift test (which read tables only),
// the owner purge (which never touches a view) and the upgrade of an old layout database whose newer
// migration publishes a view.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
	doublePrecision,
	pgSchema,
	primaryKey,
	text,
} from "drizzle-orm/pg-core";
import { z } from "zod";

import { openDatabase } from "./client.server";
import type { Migration } from "./migrate";
import { defineView, readPublishedView } from "./published.server";
import { purgeUnknownOwners } from "./purge.server";
import {
	freshPostgresDatabase,
	ownerDayViolations,
	publishedViewProblems,
	schemaDrift,
	upgradeFromPublic,
} from "./testing";

// ---- the publisher: "scale", one weigh-in per owner and day, and its published view ----

const scale = pgSchema("scale");
const weights = scale.table(
	"weights",
	{
		owner: text("owner").notNull(),
		day: text("day").notNull(),
		kg: doublePrecision("kg").notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.day] })],
);
const SCALE = { weights };
const SCALE_MIGRATIONS: Migration[] = [
	{
		name: "0001_weights.sql",
		sql: "CREATE TABLE weights (owner text NOT NULL, day text NOT NULL, kg double precision NOT NULL, PRIMARY KEY (owner, day));",
	},
	{
		name: "0002_published.sql",
		sql: "CREATE VIEW body_weights AS SELECT owner, day, kg FROM weights;",
	},
];
/** What scale declares it publishes. */
const PUBLISHED = defineView({
	schema: "scale",
	name: "body_weights",
	columns: { owner: z.string(), day: z.string(), kg: z.number() },
	types: { owner: "text", day: "text", kg: "double precision" },
});

// ---- the reader: "diary", which has nothing of scale's but its own copy of the contract ----

const diary = pgSchema("diary");
const pages = diary.table("pages", {
	owner: text("owner").notNull(),
	day: text("day").notNull(),
});
const DIARY = { pages };
const DIARY_MIGRATIONS: Migration[] = [
	{
		name: "0001_sets.sql",
		sql: "CREATE TABLE pages (owner text NOT NULL, day text NOT NULL);",
	},
];
/** The columns diary reads (a subset: it never needs the owner back, but declares it). */
const BODY_WEIGHT = defineView({
	schema: "scale",
	name: "body_weights",
	columns: { owner: z.string(), day: z.string(), kg: z.number() },
	types: { owner: "text", day: "text", kg: "double precision" },
});

// ---- where: PGlite folders, and Postgres when TEST_POSTGRES_URL is set ----

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "platform-published-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
type Where = { dataDir: string } | { url: string };
const places: [
	string,
	() => Promise<{ where: Where; drop?: () => Promise<void> }>,
][] = [
	["pglite", async () => ({ where: { dataDir: path.join(tmp, `db-${++n}`) } })],
];
const PG = process.env.TEST_POSTGRES_URL;
if (PG)
	places.push([
		"postgres",
		async () => {
			const db = await freshPostgresDatabase(PG);
			return { where: { url: db.url }, drop: db.drop };
		},
	]);

const openScale = (where: Where, migrations = SCALE_MIGRATIONS) =>
	openDatabase(SCALE, { ...where, migrations, pgSchema: "scale" });
const openDiary = (where: Where) =>
	openDatabase(DIARY, {
		...where,
		migrations: DIARY_MIGRATIONS,
		pgSchema: "diary",
	});

test("defineView checks names, and that the owner column is declared and text", () => {
	assert.throws(
		() =>
			defineView({
				schema: "public",
				name: "v",
				columns: { owner: z.string() },
				types: { owner: "text" },
			}),
		/not public/,
	);
	assert.throws(
		() =>
			defineView({
				schema: "scale",
				name: "Body weights",
				columns: { owner: z.string() },
				types: { owner: "text" },
			}),
		/plain lowercase name/,
	);
	assert.throws(
		() =>
			defineView({
				schema: "scale",
				name: "v",
				columns: { day: z.string() },
				types: { day: "text" },
			}),
		/declare its owner column "owner"/,
	);
	assert.throws(
		() =>
			defineView({
				schema: "scale",
				name: "v",
				columns: { owner: z.number() },
				types: { owner: "integer" },
			}),
		/must be text/,
	);
	const v = defineView({
		schema: "scale",
		name: "v",
		columns: { who: z.string() },
		types: { who: "text" },
		ownerColumn: "who",
	});
	assert.equal(v.ownerColumn, "who");
});

for (const [kind, place] of places) {
	test(`${kind}: no view in the database (each app on its own): not available`, async () => {
		const { where, drop } = await place();
		try {
			const d = await openDiary(where);
			try {
				assert.deepEqual(
					await readPublishedView(d, BODY_WEIGHT, { owner: "alice" }),
					{ available: false },
				);
			} finally {
				await d.close();
			}
		} finally {
			await drop?.();
		}
	});

	test(`${kind}: two apps on one database: the reader gets one owner's rows, typed, sorted, in range`, async () => {
		const { where, drop } = await place();
		try {
			const s = await openScale(where);
			try {
				await s.runner.transaction((tx) =>
					tx.exec(`INSERT INTO scale.weights VALUES
						('alice', '2026-12-01', 80.4), ('alice', '2026-12-03', 80.1), ('alice', '2026-12-02', 80.2),
						('bob', '2026-12-01', 95.5)`),
				);
				assert.deepEqual(await ownerDayViolations(s, {}), []);
				assert.deepEqual(await schemaDrift(s, SCALE), []);
				assert.deepEqual(await publishedViewProblems(s, [PUBLISHED]), []);
			} finally {
				await s.close();
			}
			const g = await openDiary(where);
			try {
				const alice = await readPublishedView(g, BODY_WEIGHT, {
					owner: "alice",
					orderBy: "day",
				});
				assert.deepEqual(alice, {
					available: true,
					rows: [
						{ owner: "alice", day: "2026-12-01", kg: 80.4 },
						{ owner: "alice", day: "2026-12-02", kg: 80.2 },
						{ owner: "alice", day: "2026-12-03", kg: 80.1 },
					],
				});
				const bob = await readPublishedView(g, BODY_WEIGHT, { owner: "bob" });
				assert.deepEqual(bob, {
					available: true,
					rows: [{ owner: "bob", day: "2026-12-01", kg: 95.5 }],
				});
				const nobody = await readPublishedView(g, BODY_WEIGHT, {
					owner: "carol",
				});
				assert.deepEqual(nobody, { available: true, rows: [] });
				const ranged = await readPublishedView(g, BODY_WEIGHT, {
					owner: "alice",
					range: { column: "day", from: "2026-12-02", to: "2026-12-02" },
				});
				assert.ok(ranged.available);
				assert.deepEqual(
					ranged.rows.map((r) => r.day),
					["2026-12-02"],
				);
				// an owner that would be SQL is a value, never SQL
				const sly = await readPublishedView(g, BODY_WEIGHT, {
					owner: "alice' OR '1'='1",
				});
				assert.deepEqual(sly, { available: true, rows: [] });
				// a column that is not declared (a caller outside the types) is refused before any SQL
				const opts = { owner: "alice" };
				Reflect.set(opts, "orderBy", "day; drop table x");
				await assert.rejects(
					readPublishedView(g, BODY_WEIGHT, opts),
					/not a declared column/,
				);
			} finally {
				await g.close();
			}
		} finally {
			await drop?.();
		}
	});

	test(`${kind}: nothing can be written through a read, and a broken contract throws`, async () => {
		const { where, drop } = await place();
		try {
			const s = await openScale(where, [
				...SCALE_MIGRATIONS,
				{
					// a view whose reading would write: refused by the READ ONLY transaction
					name: "0003_sneaky.sql",
					sql: `CREATE TABLE log (owner text NOT NULL);
CREATE FUNCTION bump() RETURNS text LANGUAGE sql AS $$ INSERT INTO scale.log VALUES ('x') RETURNING owner $$;
CREATE VIEW sneaky AS SELECT bump() AS owner;
CREATE VIEW narrow AS SELECT owner, day FROM weights;
CREATE VIEW wrong AS SELECT owner, day, kg::text AS kg FROM weights;
INSERT INTO weights VALUES ('alice', '2026-12-01', 80.4);`,
				},
			]);
			try {
				await assert.rejects(
					readPublishedView(
						s,
						defineView({
							schema: "scale",
							name: "sneaky",
							columns: { owner: z.string() },
							types: { owner: "text" },
						}),
						{ owner: "x" },
					),
					/read-only transaction/,
				);
				const [{ c }] = await s.runner.transaction((tx) =>
					tx.query<{ c: number }>("SELECT count(*)::int AS c FROM scale.log"),
				);
				assert.equal(c, 0, "nothing was written");
				await assert.rejects(
					readPublishedView(s, defineView({ ...BODY_WEIGHT, name: "narrow" }), {
						owner: "alice",
					}),
					/has no column kg/,
				);
				await assert.rejects(
					readPublishedView(s, defineView({ ...BODY_WEIGHT, name: "wrong" }), {
						owner: "alice",
					}),
					/does not match its declaration: kg/,
				);
				// a table of that name is not a published view
				assert.deepEqual(
					await readPublishedView(
						s,
						defineView({
							schema: "scale",
							name: "weights",
							columns: { owner: z.string() },
							types: { owner: "text" },
						}),
						{ owner: "alice" },
					),
					{ available: false },
				);
				// the testing kit names every problem
				assert.deepEqual(
					(
						await publishedViewProblems(s, [
							PUBLISHED,
							defineView({ ...BODY_WEIGHT, name: "narrow" }),
							{ ...PUBLISHED, name: "wrong" },
							{ ...PUBLISHED, name: "missing" },
						])
					).sort(),
					[
						"missing: declared as published, no such view",
						"narrow.kg: declared, not in the view",
						"sneaky: a view of scale that is not declared as published",
						"wrong.kg: declared double precision, the view has text",
					],
				);
			} finally {
				await s.close();
			}
		} finally {
			await drop?.();
		}
	});
}

test("the owner purge deletes in tables only, never through a view", async () => {
	const where = { dataDir: path.join(tmp, "purge") };
	const s = await openScale(where, [
		...SCALE_MIGRATIONS,
		{
			// not updatable: a DELETE on it would fail the purge
			name: "0003_totals.sql",
			sql: "CREATE VIEW totals AS SELECT owner, count(*)::int AS n FROM weights GROUP BY owner;",
		},
	]);
	try {
		await s.runner.transaction((tx) =>
			tx.exec(
				"INSERT INTO scale.weights VALUES ('alice', '2026-12-01', 80), ('gone', '2026-12-01', 70)",
			),
		);
		const log = console.log;
		const lines: string[] = [];
		console.log = (...a: unknown[]) => {
			lines.push(a.map(String).join(" "));
		};
		try {
			await purgeUnknownOwners(async () => s.db, ["alice"], "scale");
		} finally {
			console.log = log;
		}
		assert.match(lines.join("\n"), /in 1 tables of scale/);
		const left = await s.runner.transaction((tx) =>
			tx.query<{ owner: string }>("SELECT owner FROM scale.body_weights"),
		);
		assert.deepEqual(
			left.map((r) => r.owner),
			["alice"],
		);
	} finally {
		await s.close();
	}
});

test("an old layout database upgrades, then the newer migration publishes its view in the schema", async () => {
	const up = await upgradeFromPublic({
		where: { dataDir: path.join(tmp, "upgrade") },
		migrations: SCALE_MIGRATIONS,
		legacyMigrations: SCALE_MIGRATIONS.slice(0, 1),
		open: (w) => openScale(w),
		tables: SCALE,
	});
	try {
		assert.deepEqual(await publishedViewProblems(up.database, [PUBLISHED]), []);
		assert.deepEqual(
			await readPublishedView(up.database, BODY_WEIGHT, { owner: "seed" }),
			{
				available: true,
				rows: [{ owner: "seed", day: "2026-12-01", kg: 1.5 }],
			},
		);
	} finally {
		await up.database.close();
	}
	await up.reopen();
});
