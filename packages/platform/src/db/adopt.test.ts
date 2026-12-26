// Run: pnpm test. Schemas and the adoption of the old layout (migrate.ts), on PGlite in memory, and on a
// real Postgres server when TEST_POSTGRES_URL names one (a role allowed to CREATE DATABASE; the tests
// make their own databases and drop them): a fresh database, an existing one moved from public with
// its rows, indexes, constraints and sequences, a second boot, a failure that changes nothing, the
// tables it does not know, the databases it refuses, two apps on one database, two instances booting
// at once (Postgres only), the owner and day rule and the drift test on a small app.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { sql } from "drizzle-orm";
import {
	bigserial,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
} from "drizzle-orm/pg-core";

import { connectDatabase, type Database, openDatabase } from "./client.server";
import {
	adoptionLine,
	checkSchemaName,
	type Migration,
	runMigrations,
	type SqlRunner,
} from "./migrate";
import { infraTables } from "./schema";
import {
	freshPostgresDatabase,
	migrateLegacyLayout,
	ownerDayViolations,
	schemaDrift,
	seedEveryTable,
	snapshotRows,
	upgradeFromPublic,
	type UpgradeWhere,
} from "./testing";

// ---- a small app "shop": app_meta, a table with a foreign key, a bigserial and a composite key ----

const shop = pgSchema("shop");
const { appMeta } = infraTables(shop);
const carts = shop.table("carts", {
	id: text("id").primaryKey(),
	owner: text("owner").notNull(),
	data: jsonb("data").$type<unknown>(),
});
const items = shop.table("items", {
	id: bigserial("id", { mode: "number" }).primaryKey(),
	owner: text("owner").notNull(),
	cartId: text("cart_id")
		.notNull()
		.references(() => carts.id),
	day: text("day").notNull(),
	qty: integer("qty").notNull(),
});
const days = shop.table(
	"days",
	{ owner: text("owner").notNull(), day: text("day").notNull() },
	(t) => [primaryKey({ columns: [t.owner, t.day] })],
);
const SHOP = { appMeta, carts, items, days };
const SHOP_MIGRATIONS: Migration[] = [
	{
		name: "0001_infra.sql",
		sql: "-- shop\nCREATE TABLE app_meta (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());",
	},
	{
		name: "0002_shop.sql",
		sql: `CREATE TABLE carts (id text PRIMARY KEY, owner text NOT NULL, data jsonb);
CREATE TABLE items (id bigserial PRIMARY KEY, owner text NOT NULL, cart_id text NOT NULL REFERENCES carts (id),
  day text NOT NULL CHECK (day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'), qty integer NOT NULL);
CREATE INDEX items_owner_day_idx ON items (owner, day);
CREATE TABLE days (owner text NOT NULL, day text NOT NULL, PRIMARY KEY (owner, day));`,
	},
];

// ---- a second app "blog" on the same database, with its own app_meta ----

const blog = pgSchema("blog");
const blogMeta = infraTables(blog).appMeta;
const posts = blog.table("posts", {
	owner: text("owner").notNull(),
	day: text("day").notNull(),
	title: text("title").notNull(),
});
const BLOG = { appMeta: blogMeta, posts };
const BLOG_MIGRATIONS: Migration[] = [
	{
		name: "0001_infra.sql",
		sql: "-- blog\nCREATE TABLE app_meta (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());",
	},
	{
		name: "0002_posts.sql",
		sql: "CREATE TABLE posts (owner text NOT NULL, day text NOT NULL, title text NOT NULL);",
	},
];

const openShop = (where: UpgradeWhere, migrations = SHOP_MIGRATIONS) =>
	openDatabase(SHOP, { ...where, pgSchema: "shop", migrations });
const openBlog = (where: UpgradeWhere) =>
	openDatabase(BLOG, {
		...where,
		pgSchema: "blog",
		migrations: BLOG_MIGRATIONS,
	});

const q = <R extends Record<string, unknown>>(
	d: { runner: SqlRunner },
	text: string,
	params: unknown[] = [],
) => d.runner.transaction((tx) => tx.query<R>(text, params));

const tablesIn = async (d: { runner: SqlRunner }, schema: string) =>
	(
		await q<{ name: string }>(
			d,
			"SELECT tablename AS name FROM pg_tables WHERE schemaname = $1 ORDER BY 1",
			[schema],
		)
	).map((r) => r.name);

/** Runs `fn` with console.log captured; returns the lines. */
async function logged<T>(fn: () => Promise<T>): Promise<[T, string[]]> {
	const lines: string[] = [];
	const log = console.log;
	console.log = (...args: unknown[]) => {
		lines.push(args.map(String).join(" "));
	};
	try {
		return [await fn(), lines];
	} finally {
		console.log = log;
	}
}

// ---- where the tests run: PGlite folders, and Postgres when TEST_POSTGRES_URL is set ----

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "platform-adopt-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const PG = process.env.TEST_POSTGRES_URL;
const drops: (() => Promise<void>)[] = [];
after(async () => {
	for (const drop of drops) await drop();
});

/** A new empty database: a PGlite folder, or a Postgres database when kind is "postgres". */
async function fresh(kind: "pglite" | "postgres"): Promise<UpgradeWhere> {
	if (kind === "pglite") return { dataDir: path.join(tmp, `db${n++}`) };
	if (!PG) throw new Error("TEST_POSTGRES_URL");
	const db = await freshPostgresDatabase(PG);
	drops.push(db.drop);
	return { url: db.url };
}

/** A raw connection (no migration) to inspect or prepare a database. */
const raw = (where: UpgradeWhere) =>
	connectDatabase({}, { ...where, pgSchema: "public" });

/** The old layout of shop at `where`, with rows. */
async function legacyShop(where: UpgradeWhere) {
	const d = await raw(where);
	try {
		await migrateLegacyLayout(d.runner, SHOP_MIGRATIONS);
		await d.runner.transaction(async (tx) => {
			await tx.exec(`INSERT INTO public.carts VALUES ('c1', 'alice', '{"a": 1}');
INSERT INTO public.items (owner, cart_id, day, qty) VALUES ('alice', 'c1', '2026-12-01', 2), ('alice', 'c1', '2026-12-02', 3);
INSERT INTO public.days VALUES ('alice', '2026-12-01');
INSERT INTO public.app_meta (key, value) VALUES ('build', '"v1"');`);
		});
		return await snapshotRows(d, "public");
	} finally {
		await d.close();
	}
}

const kinds = PG ? (["pglite", "postgres"] as const) : (["pglite"] as const);

test("schema names: the app's name, lowercase, never public", () => {
	assert.equal(checkSchemaName("food"), "food");
	for (const bad of [
		"public",
		"Food",
		"pg_x",
		"information_schema",
		"a-b",
		"",
		"1x",
	])
		assert.throws(() => checkSchemaName(bad), /schema/);
});

for (const kind of kinds) {
	test(`${kind}: a fresh database: the schema, its _migrations, nothing in public`, async () => {
		const where = await fresh(kind);
		const [d, lines] = await logged(() => openShop(where));
		try {
			assert.deepEqual(lines, [
				"[db] applied 0001_infra.sql, 0002_shop.sql (" + d.kind + ")",
			]);
			assert.deepEqual(await tablesIn(d, "shop"), [
				"_migrations",
				"app_meta",
				"carts",
				"days",
				"items",
			]);
			assert.deepEqual(await tablesIn(d, "public"), []);
			// drizzle's queries are qualified; raw SQL naming a table unqualified finds the app's (search_path)
			await d.db.insert(carts).values({ id: "c", owner: "bob" });
			const [row] = await q<{ owner: string }>(d, "SELECT owner FROM carts");
			assert.equal(row?.owner, "bob");
		} finally {
			await d.close();
		}
	});

	test(`${kind}: an old layout database is moved into the schema, rows, keys, indexes and sequence with it, once`, async () => {
		const where = await fresh(kind);
		const before = await legacyShop(where);
		const [d, lines] = await logged(() => openShop(where));
		try {
			assert.deepEqual(lines, [
				"[db] adopted the existing database into schema shop: moved 5 tables (7 rows) from public: _migrations (2), app_meta (1), carts (1), days (1), items (2); left in public: nothing",
			]);
			assert.deepEqual(await snapshotRows(d, "shop"), before);
			assert.deepEqual(await tablesIn(d, "public"), []);
			// the index, the check, the foreign key and the sequence followed their table
			const [idx] = await q<{ schemaname: string }>(
				d,
				"SELECT schemaname FROM pg_indexes WHERE indexname = 'items_owner_day_idx'",
			);
			assert.equal(idx?.schemaname, "shop");
			const [seq] = await q<{ schema: string }>(
				d,
				"SELECT sequence_schema AS schema FROM information_schema.sequences WHERE sequence_name = 'items_id_seq'",
			);
			assert.equal(seq?.schema, "shop");
			await d.db
				.insert(items)
				.values({ owner: "alice", cartId: "c1", day: "2026-12-03", qty: 1 });
			const ids = (await d.db.select({ id: items.id }).from(items)).map(
				(r) => r.id,
			);
			assert.deepEqual(
				ids.sort((x, y) => x - y),
				[1, 2, 3],
			);
			await assert.rejects(
				d.db
					.insert(items)
					.values({ owner: "a", cartId: "nope", day: "2026-12-03", qty: 1 }),
			);
			await assert.rejects(
				d.db
					.insert(items)
					.values({ owner: "a", cartId: "c1", day: "3 Dec", qty: 1 }),
			);
		} finally {
			await d.close();
		}
		// a second boot: nothing to say, nothing moved
		const [again, more] = await logged(() => openShop(where));
		await again.close();
		assert.deepEqual(more, []);
	});

	test(`${kind}: a failure after the move leaves the database exactly as it was`, async () => {
		const where = await fresh(kind);
		const before = await legacyShop(where);
		await assert.rejects(
			logged(() =>
				openShop(where, [
					...SHOP_MIGRATIONS,
					{
						name: "0003_bad.sql",
						sql: "ALTER TABLE carts ADD COLUMN x nope_type;",
					},
				]),
			),
			/0003_bad\.sql/,
		);
		const d = await raw(where);
		try {
			assert.deepEqual(await snapshotRows(d, "public"), before);
			const [s] = await q<{ n: number }>(
				d,
				"SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'shop'",
			);
			assert.equal(s?.n, 0, "the schema was not left behind");
		} finally {
			await d.close();
		}
	});

	test(`${kind}: tables and views in public that the app does not declare stay there, named`, async () => {
		const where = await fresh(kind);
		await legacyShop(where);
		const d0 = await raw(where);
		await d0.runner.transaction((tx) =>
			tx.exec(`CREATE TABLE public.notes (owner text, body text);
INSERT INTO public.notes VALUES ('alice', 'keep me');
CREATE VIEW public.cart_owners AS SELECT owner FROM public.carts;`),
		);
		await d0.close();
		const [d, lines] = await logged(() => openShop(where));
		try {
			assert.match(lines[0] ?? "", /moved 5 tables/);
			assert.match(
				lines[0] ?? "",
				/left in public: cart_owners \(view\), notes \(table\)$/,
			);
			assert.deepEqual(await tablesIn(d, "public"), ["notes"]);
			// the view follows the table it reads (by oid), and the unknown table kept its row
			const [v] = await q<{ owner: string }>(
				d,
				"SELECT owner FROM public.cart_owners",
			);
			assert.equal(v?.owner, "alice");
			const [note] = await q<{ body: string }>(
				d,
				"SELECT body FROM public.notes",
			);
			assert.equal(note?.body, "keep me");
		} finally {
			await d.close();
		}
	});

	test(`${kind}: a public._migrations that is not plainly this app's is refused, nothing changed`, async () => {
		for (const [what, prepare, message] of [
			[
				"another app's files",
				(r: SqlRunner) => migrateLegacyLayout(r, BLOG_MIGRATIONS),
				/0001_infra\.sql, 0002_posts\.sql unknown to this app or changed since/,
			],
			[
				"a file changed since it was applied",
				async (r: SqlRunner) => {
					await migrateLegacyLayout(r, SHOP_MIGRATIONS);
					await r.transaction((tx) =>
						tx.exec(
							"UPDATE public._migrations SET checksum = 'x' WHERE name = '0002_shop.sql'",
						),
					);
				},
				/0002_shop\.sql unknown to this app or changed since/,
			],
			[
				"an empty one",
				(r: SqlRunner) =>
					r.transaction((tx) =>
						tx.exec(
							"CREATE TABLE public._migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
						),
					),
				/it is empty/,
			],
		] as const) {
			const where = await fresh(kind);
			const d0 = await raw(where);
			await prepare(d0.runner);
			const before = await snapshotRows(d0, "public");
			await d0.close();
			await assert.rejects(
				logged(() => openShop(where)),
				message,
				what,
			);
			const d = await raw(where);
			try {
				assert.deepEqual(await snapshotRows(d, "public"), before, what);
				assert.deepEqual(await tablesIn(d, "shop"), [], what);
			} finally {
				await d.close();
			}
		}
	});

	test(`${kind}: no _migrations anywhere but tables with the app's names in public: refused`, async () => {
		const where = await fresh(kind);
		const d0 = await raw(where);
		await d0.runner.transaction((tx) =>
			tx.exec(
				"CREATE TABLE public.carts (id text PRIMARY KEY); INSERT INTO public.carts VALUES ('c');",
			),
		);
		await d0.close();
		await assert.rejects(
			logged(() => openShop(where)),
			/public holds carts but no _migrations/,
		);
		const d = await raw(where);
		try {
			assert.deepEqual(await tablesIn(d, "public"), ["carts"]);
			assert.deepEqual(await tablesIn(d, "shop"), []);
		} finally {
			await d.close();
		}
	});

	test(`${kind}: a schema already holding tables without _migrations: refused, nothing merged`, async () => {
		const where = await fresh(kind);
		await legacyShop(where);
		const d0 = await raw(where);
		await d0.runner.transaction((tx) =>
			tx.exec("CREATE SCHEMA shop; CREATE TABLE shop.carts (id text);"),
		);
		await d0.close();
		await assert.rejects(
			logged(() => openShop(where)),
			/schema shop already holds carts but no _migrations/,
		);
		const d = await raw(where);
		try {
			assert.ok((await tablesIn(d, "public")).includes("_migrations"));
		} finally {
			await d.close();
		}
	});

	test(`${kind}: _migrations in both public and the schema: public is never touched, the app uses its schema`, async () => {
		const where = await fresh(kind);
		const before = await legacyShop(where);
		// someone copied the app into its schema by hand and left public as it was
		const d0 = await raw(where);
		await migrateLegacyLayout(
			{
				transaction: (fn) =>
					d0.runner.transaction(async (tx) => {
						await tx.exec("CREATE SCHEMA shop");
						return fn({
							exec: (s) =>
								tx.exec(
									s.startsWith("SET LOCAL")
										? "SET LOCAL search_path TO shop"
										: s,
								),
							query: (t, p) => tx.query(t, p),
						});
					}),
			},
			SHOP_MIGRATIONS,
		);
		await d0.close();
		const [d, lines] = await logged(() => openShop(where));
		try {
			assert.deepEqual(lines, [
				"[db] public._migrations exists too and is left alone: shop keeps its own in shop._migrations",
			]);
			assert.deepEqual(await snapshotRows(d, "public"), before);
			assert.deepEqual(await d.db.select().from(carts), []);
		} finally {
			await d.close();
		}
	});

	test(`${kind}: two apps on one database, each in its schema, the same table names apart`, async () => {
		const where = await fresh(kind);
		await legacyShop(where);
		// blog first: public holds shop's old layout, which is not blog's: refused until shop moves out
		await assert.rejects(
			logged(() => openBlog(where)),
			/not plainly blog's/,
		);
		// one app at a time (a PGlite folder takes one instance), then the two schemas side by side
		const [s] = await logged(() => openShop(where));
		await s.close();
		const [b, lines] = await logged(() => openBlog(where));
		try {
			assert.deepEqual(lines, [
				"[db] applied 0001_infra.sql, 0002_posts.sql (" + b.kind + ")",
			]);
			await b.db.insert(blogMeta).values({ key: "build", value: "blog" });
			await b.db
				.insert(posts)
				.values({ owner: "alice", day: "2026-12-01", title: "Hi" });
		} finally {
			await b.close();
		}
		const [s2] = await logged(() => openShop(where));
		try {
			assert.deepEqual(
				(await s2.db.select().from(appMeta)).map((r) => r.value),
				["v1"],
			);
			assert.deepEqual(
				(await s2.db.select().from(blogMeta)).map((r) => r.value),
				["blog"],
			);
			// one query across apps: two apps' data joined on owner and day
			const rows = await q<{ owner: string; title: string; qty: number }>(
				s2,
				`SELECT p.owner, p.title, i.qty FROM blog.posts p
				 JOIN shop.items i ON i.owner = p.owner AND i.day = p.day`,
			);
			assert.deepEqual(rows, [{ owner: "alice", title: "Hi", qty: 2 }]);
			assert.deepEqual(await tablesIn(s2, "public"), []);
		} finally {
			await s2.close();
		}
	});

	test(`${kind}: the upgrade helper the apps use, on the small app`, async () => {
		const where = await fresh(kind);
		const up = await upgradeFromPublic({
			where,
			migrations: SHOP_MIGRATIONS,
			open: (w) => openShop(w),
			tables: SHOP,
			values: { "items.day": "2026-12-01" },
		});
		try {
			assert.deepEqual(up.seeded, { app_meta: 1, carts: 1, days: 1, items: 1 });
		} finally {
			await up.database.close();
		}
		await up.reopen();
	});
}

test("the owner and day rule and the drift test catch what they must", async () => {
	const d = await openShop({ dataDir: ":memory:" });
	try {
		assert.deepEqual(
			await ownerDayViolations(d, { app_meta: "server state, no owner" }),
			[],
		);
		assert.deepEqual(await schemaDrift(d, SHOP), []);
		await d.runner.transaction((tx) =>
			tx.exec(`CREATE TABLE shop.loose (id text, day date);
ALTER TABLE shop.carts ADD COLUMN extra text;
ALTER TABLE shop.items ALTER COLUMN qty DROP NOT NULL;
INSERT INTO shop.days (owner, day) VALUES ('a', '1 Dec');`),
		);
		assert.deepEqual(
			await ownerDayViolations(d, {
				app_meta: "server state, no owner",
				carts: "",
				gone: "a table removed since",
			}),
			[
				"carts: allowed without a reason",
				"gone: allowed without owner, but no such table",
				"carts: has an owner text NOT NULL, remove it from the list of tables without owner",
				"days.day: 1 rows not YYYY-MM-DD",
				"loose: no owner column",
				"loose.day: date, expected text",
			],
		);
		const otherQty = shop.table("items", {
			id: bigserial("id", { mode: "number" }).primaryKey(),
			owner: text("owner"),
			cartId: text("cart_id").notNull(),
			day: text("day").notNull(),
			qty: text("qty").notNull(),
			gone: text("gone"),
		});
		assert.deepEqual(
			await schemaDrift(d, {
				...SHOP,
				items: otherQty,
				notHere: blog.table("x", { a: text("a") }),
			}),
			[
				"carts.extra: in the database, not declared in drizzle",
				"items.owner: drizzle says nullable, the database has NOT NULL",
				"items.qty: drizzle says text, the database has integer",
				"items.qty: drizzle says NOT NULL, the database has nullable",
				"items.gone: declared in drizzle, not in the database",
				"x: declared in blog, expected shop",
				"loose: in the database, not declared in drizzle",
			],
		);
		const noPk = shop.table("days", {
			owner: text("owner").notNull(),
			day: text("day"),
		});
		assert.deepEqual(await schemaDrift(d, { ...SHOP, days: noPk }), [
			"carts.extra: in the database, not declared in drizzle",
			"items.qty: drizzle says NOT NULL, the database has nullable",
			"days.day: drizzle says nullable, the database has NOT NULL",
			"days: drizzle's primary key is (), the database's is (day, owner)",
			"loose: in the database, not declared in drizzle",
		]);
	} finally {
		await d.close();
	}
});

test("the owner rule takes an owner column per table, for an app keyed by account", async () => {
	const d = await openShop({ dataDir: ":memory:" });
	try {
		await d.runner.transaction((tx) =>
			tx.exec(`CREATE TABLE shop.notes (id text PRIMARY KEY, owner_id text NOT NULL);
CREATE TABLE shop.runs (id text PRIMARY KEY, user_id text);
CREATE TABLE shop.votes (id text PRIMARY KEY, visitor text NOT NULL);`),
		);
		const allow = {
			app_meta: "server state, no owner",
			votes: "anonymous visitors",
		};
		// an app keyed by label passes nothing new and sees the plain rule
		assert.deepEqual(await ownerDayViolations(d, allow), [
			"notes: no owner column",
			"runs: no owner column",
		]);
		assert.deepEqual(
			await ownerDayViolations(d, allow, {
				notes: "owner_id",
				runs: { column: "user_id", nullable: "kept for the month's total" },
			}),
			[],
		);
		assert.deepEqual(
			await ownerDayViolations(
				d,
				{ ...allow, notes: "no owner" },
				{
					notes: "owner_id",
					runs: "user_id",
					carts: "owner_id",
					days: { column: "owner", nullable: "" },
					items: { column: "owner", nullable: "never null" },
					gone: "user_id",
				},
			),
			[
				"notes: declared both without owner and with an owner column",
				"gone: owner column declared, but no such table",
				"carts: has an owner column and declares owner_id as its owner",
				"carts.owner_id: declared owner column, no such column",
				"days.owner: may be null, but without a reason",
				"days.owner: NOT NULL, remove the reason it may be null",
				"items.owner: NOT NULL, remove the reason it may be null",
				"runs.user_id: nullable, expected NOT NULL (or a reason it may be null)",
			],
		);
	} finally {
		await d.close();
	}
});

test("the drift test reads array columns", async () => {
	const d = await openShop({ dataDir: ":memory:" });
	try {
		await d.runner.transaction((tx) =>
			tx.exec("ALTER TABLE shop.carts ADD COLUMN tags text[]"),
		);
		const withTags = shop.table("carts", {
			id: text("id").primaryKey(),
			owner: text("owner").notNull(),
			data: jsonb("data").$type<unknown>(),
			tags: text("tags").array(),
		});
		assert.deepEqual(await schemaDrift(d, { ...SHOP, carts: withTags }), []);
		const intTags = shop.table("carts", {
			id: text("id").primaryKey(),
			owner: text("owner").notNull(),
			data: jsonb("data").$type<unknown>(),
			tags: integer("tags").array(),
		});
		assert.deepEqual(await schemaDrift(d, { ...SHOP, carts: intTags }), [
			"carts.tags: drizzle says integer[], the database has text[]",
		]);
	} finally {
		await d.close();
	}
});

test("the adoption line names tables and counts, never data", () => {
	assert.equal(
		adoptionLine({
			schema: "food",
			moved: [
				{ table: "_migrations", rows: 9 },
				{ table: "entries", rows: 120 },
			],
			leftInPublic: [],
		}),
		"[db] adopted the existing database into schema food: moved 2 tables (129 rows) from public: _migrations (9), entries (120); left in public: nothing",
	);
});

test("runMigrations refuses a schema that is not a plain name", async () => {
	const d: Database<Record<string, never>> = await connectDatabase(
		{},
		{ dataDir: ":memory:", pgSchema: "x" },
	);
	try {
		await assert.rejects(
			runMigrations(d.runner, SHOP_MIGRATIONS, {
				schema: { name: "public", tables: [] },
			}),
			/not public/,
		);
		await assert.rejects(
			runMigrations(d.runner, SHOP_MIGRATIONS, {
				schema: { name: 'x"; drop table y; --', tables: [] },
			}),
			/schema/,
		);
	} finally {
		await d.close();
	}
});

test("a table declared outside the app's schema is refused when the app opens its database", async () => {
	await assert.rejects(
		openDatabase(
			{ ...SHOP, posts },
			{ dataDir: ":memory:", pgSchema: "shop", migrations: SHOP_MIGRATIONS },
		),
		/posts \(posts\) is declared in blog, not in shop/,
	);
});

if (PG) {
	test("postgres: two instances of the same app booting at once adopt the database once", async () => {
		const where = await fresh("postgres");
		const before = await legacyShop(where);
		const [[a, b], lines] = await logged(() =>
			Promise.all([openShop(where), openShop(where)]),
		);
		try {
			assert.equal(lines.filter((l) => l.includes("[db] adopted")).length, 1);
			assert.equal(lines.length, 1, lines.join("\n"));
			assert.deepEqual(await snapshotRows(a, "shop"), before);
			assert.deepEqual(await tablesIn(b, "public"), []);
		} finally {
			await a.close();
			await b.close();
		}
	});

	test("postgres: two different apps booting at once on one database never interleave", async () => {
		const where = await fresh("postgres");
		await legacyShop(where);
		// one lock for every app's migration step: whoever takes it first decides. Shop first: shop moves
		// out of public, then blog finds it empty and starts fresh. Blog first: public still holds shop's
		// old layout, blog refuses and changes nothing; its next try (the next request) succeeds.
		const [[shopResult, blogResult]] = await logged(() =>
			Promise.allSettled([openShop(where), openBlog(where)]),
		);
		assert.equal(shopResult.status, "fulfilled");
		if (shopResult.status === "fulfilled") await shopResult.value.close();
		if (blogResult.status === "fulfilled") await blogResult.value.close();
		else assert.match(String(blogResult.reason), /not plainly blog's/);
		const [b] = await logged(() => openBlog(where));
		try {
			assert.deepEqual(await tablesIn(b, "blog"), [
				"_migrations",
				"app_meta",
				"posts",
			]);
			assert.deepEqual(await tablesIn(b, "shop"), [
				"_migrations",
				"app_meta",
				"carts",
				"days",
				"items",
			]);
			assert.deepEqual(await tablesIn(b, "public"), []);
		} finally {
			await b.close();
		}
	});

	test("postgres: every connection of the pool resolves unqualified names in the app's schema", async () => {
		const where = await fresh("postgres");
		const d = await openShop(where);
		try {
			const paths = await Promise.all(
				Array.from({ length: 5 }, () => d.db.execute(sql`show search_path`)),
			);
			for (const p of paths)
				assert.match(JSON.stringify(p), /\\?"shop\\?", public/);
		} finally {
			await d.close();
		}
	});
}

test("seedEveryTable fills one row per table, referenced tables first", async () => {
	const d = await connectDatabase(
		{},
		{ dataDir: ":memory:", pgSchema: "public" },
	);
	try {
		await migrateLegacyLayout(d.runner, SHOP_MIGRATIONS);
		assert.deepEqual(
			await seedEveryTable(d.runner, "public", { day: "2026-12-05" }),
			{ app_meta: 1, carts: 1, days: 1, items: 1 },
		);
		const [item] = await q<{ cart_id: string; day: string }>(
			d,
			"SELECT cart_id, day FROM items",
		);
		assert.deepEqual(item, { cart_id: "id-1", day: "2026-12-05" });
	} finally {
		await d.close();
	}
});
