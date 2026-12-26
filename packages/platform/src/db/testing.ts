// Database helpers for the apps' tests (exported by @lifewright/platform/testing), never imported by app code:
// - ownerDayViolations: the `owner` and `day` rule, read from the real migrated database;
// - schemaDrift: what the migrations really created against what the drizzle schema declares;
// - upgradeFromPublic: an old layout database (everything in public, filled with one row per table)
//   upgraded by the app's own openDatabase, with every check of the adoption;
// - freshPostgresDatabase: a throwaway database on a real Postgres server (TEST_POSTGRES_URL);
// - publishedViewProblems: the views of the app's schema against what it declares it publishes.
//
// Views are not tables: the owner and day rule and the drift test read BASE TABLEs only, and a view
// of the app's schema is checked by publishedViewProblems instead (every view is a published one).

import assert from "node:assert/strict";
import crypto from "node:crypto";

import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import { connectDatabase, type Database, type Schema } from "./client.server";
import {
	ident,
	type Migration,
	migrationChecksum,
	sortMigrations,
	type SqlRunner,
} from "./migrate";
import type { ViewColumnType } from "./published.server";

/** A migrated database to inspect: its raw runner and the app's schema. */
type Inspectable = { runner: SqlRunner; schema: string };

const read = <R extends Record<string, unknown>>(
	d: { runner: SqlRunner },
	text: string,
	params: unknown[] = [],
) => d.runner.transaction((tx) => tx.query<R>(text, params));

type ColumnRow = {
	table_name: string;
	column_name: string;
	data_type: string;
	udt_name: string;
	is_nullable: "YES" | "NO";
};

async function columnsOf(d: { runner: SqlRunner }, schema: string) {
	const rows = await read<ColumnRow>(
		d,
		`SELECT c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable
		 FROM information_schema.columns c
		 JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
		 WHERE c.table_schema = $1 AND t.table_type = 'BASE TABLE' AND c.table_name <> '_migrations'
		 ORDER BY c.table_name, c.ordinal_position`,
		[schema],
	);
	const byTable = new Map<string, ColumnRow[]>();
	for (const r of rows)
		byTable.set(r.table_name, [...(byTable.get(r.table_name) ?? []), r]);
	return byTable;
}

/** Element types of array columns, as drizzle writes them (information_schema says ARRAY and _<udt>). */
const ARRAY_ELEMENT: Record<string, string> = {
	_text: "text",
	_int4: "integer",
	_int8: "bigint",
	_bool: "boolean",
	_float8: "double precision",
	_jsonb: "jsonb",
};

/** The type as information_schema names it (USER-DEFINED: the type's own name; ARRAY: `<element>[]`). */
const dbType = (c: ColumnRow) =>
	c.data_type === "USER-DEFINED"
		? c.udt_name
		: c.data_type === "ARRAY"
			? `${ARRAY_ELEMENT[c.udt_name] ?? c.udt_name.slice(1)}[]`
			: c.data_type;

/**
 * A table whose owner is a column other than `owner` (an app that identifies people by account id
 * names it `user_id`, `owner_id`): the column, text NOT NULL; or the column and why it may be null
 * (a row kept for a total after its owner's account is deleted, say).
 */
export type OwnerColumn = string | { column: string; nullable: string };

/**
 * The `owner` and `day` rule, on the real database the app's migrations built (call it on a database
 * opened by the app's openDatabase): every table of the app's schema has an `owner` column, text NOT
 * NULL, except the tables `allow` names, each with its reason; any column named `day` is text and
 * holds YYYY-MM-DD. `_migrations` is the runner's and needs no entry. Returns what breaks it, empty
 * when nothing does. An entry for a table that does not exist, or that has a proper owner, is stale
 * and reported too, so the list stays true.
 *
 * `ownerColumns` (optional, empty for the apps keyed by label) names, per table, the column that holds
 * its one owner when it is not called `owner`: that column must be text, NOT NULL unless a reason says
 * why it may be null, and the table must have no other `owner` column.
 */
export async function ownerDayViolations(
	d: Inspectable,
	allow: Record<string, string>,
	ownerColumns: Record<string, OwnerColumn> = {},
): Promise<string[]> {
	const problems: string[] = [];
	const tables = await columnsOf(d, d.schema);
	for (const [table, reason] of Object.entries(allow)) {
		if (!reason.trim()) problems.push(`${table}: allowed without a reason`);
		if (!tables.has(table))
			problems.push(`${table}: allowed without owner, but no such table`);
	}
	for (const table of Object.keys(ownerColumns)) {
		if (table in allow)
			problems.push(
				`${table}: declared both without owner and with an owner column`,
			);
		if (!tables.has(table))
			problems.push(`${table}: owner column declared, but no such table`);
	}
	for (const [table, columns] of tables) {
		const declared = ownerColumns[table];
		if (declared !== undefined) {
			problems.push(...ownerColumnProblems(table, columns, declared));
		} else if (table in allow) {
			const owner = columns.find((c) => c.column_name === "owner");
			if (
				owner !== undefined &&
				owner.data_type === "text" &&
				owner.is_nullable === "NO"
			)
				problems.push(
					`${table}: has an owner text NOT NULL, remove it from the list of tables without owner`,
				);
		} else {
			const owner = columns.find((c) => c.column_name === "owner");
			if (!owner) problems.push(`${table}: no owner column`);
			else if (owner.data_type !== "text" || owner.is_nullable !== "NO")
				problems.push(
					`${table}.owner: ${owner.data_type}${owner.is_nullable === "YES" ? " nullable" : ""}, expected text NOT NULL`,
				);
		}
		problems.push(...(await dayProblems(d, table, columns)));
	}
	return problems;
}

/** What is wrong with the owner column a table declares (empty when nothing is). */
function ownerColumnProblems(
	table: string,
	columns: ColumnRow[],
	declared: OwnerColumn,
): string[] {
	const problems: string[] = [];
	const name = typeof declared === "string" ? declared : declared.column;
	const nullable = typeof declared === "string" ? null : declared.nullable;
	if (nullable !== null && !nullable.trim())
		problems.push(`${table}.${name}: may be null, but without a reason`);
	if (name !== "owner" && columns.some((c) => c.column_name === "owner"))
		problems.push(
			`${table}: has an owner column and declares ${name} as its owner`,
		);
	const c = columns.find((x) => x.column_name === name);
	if (!c) {
		problems.push(`${table}.${name}: declared owner column, no such column`);
		return problems;
	}
	if (c.data_type !== "text")
		problems.push(`${table}.${name}: ${c.data_type}, expected text`);
	if (c.is_nullable === "YES" && nullable === null)
		problems.push(
			`${table}.${name}: nullable, expected NOT NULL (or a reason it may be null)`,
		);
	if (c.is_nullable === "NO" && nullable !== null)
		problems.push(
			`${table}.${name}: NOT NULL, remove the reason it may be null`,
		);
	return problems;
}

/** Any column named `day` is text and holds YYYY-MM-DD. */
async function dayProblems(
	d: Inspectable,
	table: string,
	columns: ColumnRow[],
): Promise<string[]> {
	const problems: string[] = [];
	for (const c of columns.filter((x) => x.column_name === "day")) {
		if (c.data_type !== "text") {
			problems.push(`${table}.day: ${c.data_type}, expected text`);
			continue;
		}
		const [{ n }] = await read<{ n: number }>(
			d,
			`SELECT count(*)::int AS n FROM ${ident(d.schema)}.${ident(table)} WHERE day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
		);
		if (n) problems.push(`${table}.day: ${n} rows not YYYY-MM-DD`);
	}
	return problems;
}

/** A drizzle SQL type as information_schema writes it. */
function normalizeType(sqlType: string): string {
	const t = sqlType
		.toLowerCase()
		.replace(/\s*\([^)]*\)/g, "")
		.trim();
	const same: Record<string, string> = {
		bigserial: "bigint",
		serial: "integer",
		smallserial: "smallint",
		varchar: "character varying",
		char: "character",
		timestamp: "timestamp without time zone",
		time: "time without time zone",
		"timestamp with time zone": "timestamp with time zone",
		"time with time zone": "time with time zone",
	};
	return same[t] ?? t;
}

/**
 * What makes the database typing trustworthy: compares, table by table and column by column, what the
 * migrated database really has (information_schema: tables, columns, types, nullability, primary
 * keys) with what the drizzle schema declares. Returns every difference, empty when there is none.
 */
export async function schemaDrift(
	d: Inspectable,
	schema: Schema,
): Promise<string[]> {
	const problems: string[] = [];
	const tables = await columnsOf(d, d.schema);
	const pkRows = await read<{ table_name: string; column_name: string }>(
		d,
		`SELECT kcu.table_name, kcu.column_name
		 FROM information_schema.table_constraints tc
		 JOIN information_schema.key_column_usage kcu
		   ON kcu.constraint_schema = tc.constraint_schema AND kcu.constraint_name = tc.constraint_name
		  AND kcu.table_name = tc.table_name
		 WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = $1`,
		[d.schema],
	);
	const dbPk = new Map<string, string[]>();
	for (const r of pkRows)
		dbPk.set(r.table_name, [...(dbPk.get(r.table_name) ?? []), r.column_name]);

	const declared = new Set<string>();
	for (const value of Object.values(schema)) {
		if (!is(value, PgTable)) continue;
		const config = getTableConfig(value);
		const name = config.name;
		declared.add(name);
		if (config.schema !== d.schema) {
			problems.push(
				`${name}: declared in ${config.schema ?? "public"}, expected ${d.schema}`,
			);
			continue;
		}
		const real = tables.get(name);
		if (!real) {
			problems.push(`${name}: declared in drizzle, not in the database`);
			continue;
		}
		const realByName = new Map(real.map((c) => [c.column_name, c]));
		for (const col of config.columns) {
			const r = realByName.get(col.name);
			if (!r) {
				problems.push(
					`${name}.${col.name}: declared in drizzle, not in the database`,
				);
				continue;
			}
			const want = normalizeType(col.getSQLType());
			if (want !== dbType(r))
				problems.push(
					`${name}.${col.name}: drizzle says ${want}, the database has ${dbType(r)}`,
				);
			const notNull = col.notNull || col.primary;
			if (notNull !== (r.is_nullable === "NO"))
				problems.push(
					`${name}.${col.name}: drizzle says ${notNull ? "NOT NULL" : "nullable"}, the database has ${r.is_nullable === "NO" ? "NOT NULL" : "nullable"}`,
				);
		}
		const declaredNames = new Set(config.columns.map((c) => c.name));
		for (const r of real)
			if (!declaredNames.has(r.column_name))
				problems.push(
					`${name}.${r.column_name}: in the database, not declared in drizzle`,
				);
		const wantPk = [
			...config.columns.filter((c) => c.primary).map((c) => c.name),
			...config.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name)),
		].sort();
		const realPk = [...(dbPk.get(name) ?? [])].sort();
		if (wantPk.join(",") !== realPk.join(","))
			problems.push(
				`${name}: drizzle's primary key is (${wantPk.join(", ")}), the database's is (${realPk.join(", ")})`,
			);
	}
	for (const name of tables.keys())
		if (!declared.has(name))
			problems.push(`${name}: in the database, not declared in drizzle`);
	return problems;
}

// ---- the old layout, for upgrade tests ----

/**
 * Migrates in the old layout, without schemas: everything in public, `public._migrations` with the same
 * names and checksums. The database adoptPublicLayout (migrate.ts) moves into the app's schema.
 */
export async function migrateLegacyLayout(
	runner: SqlRunner,
	migrations: Migration[],
) {
	await runner.transaction(async (tx) => {
		await tx.exec("SET LOCAL search_path TO public");
		await tx.exec(`CREATE TABLE IF NOT EXISTS _migrations (
  name       text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`);
		for (const m of sortMigrations(migrations)) {
			await tx.exec(m.sql);
			await tx.query(
				"INSERT INTO _migrations (name, checksum) VALUES ($1, $2)",
				[m.name, migrationChecksum(m.sql)],
			);
		}
	});
}

/** Values the seed cannot guess (CHECK constraints, JSON shapes): "table.column" or "column" → value. */
export type SeedValues = Record<string, unknown>;

/** A value of the column's type, unless `values` gives one (objects and arrays are JSON). */
function seedValue(
	table: string,
	c: ColumnRow,
	values: SeedValues,
	owner: string,
): string | null {
	const key = `${table}.${c.column_name}`;
	const given = key in values ? values[key] : values[c.column_name];
	if (given !== undefined)
		return given === null
			? null
			: typeof given === "string"
				? given
				: typeof given === "number" || typeof given === "boolean"
					? String(given)
					: JSON.stringify(given);
	const name = c.column_name;
	switch (dbType(c)) {
		case "text":
			if (name === "owner") return owner;
			if (name === "day" || /_(day|date)$/.test(name)) return "2026-12-01";
			if (name === "month" || name.endsWith("_month")) return "2026-12";
			return `${name}-1`;
		case "jsonb":
		case "json":
			return JSON.stringify({ seed: name });
		case "boolean":
			return "true";
		case "smallint":
		case "integer":
		case "bigint":
			return "7";
		case "real":
		case "double precision":
		case "numeric":
			return "1.5";
		case "timestamp with time zone":
			return "2026-12-01T10:00:00.000Z";
		case "timestamp without time zone":
			return "2026-12-01 10:00:00";
		case "date":
			return "2026-12-01";
		default:
			throw new Error(
				`seed: no value for ${table}.${name} (${dbType(c)}): give one in the seed values`,
			);
	}
}

const SEED_TYPES = new Set([
	"text",
	"jsonb",
	"json",
	"boolean",
	"smallint",
	"integer",
	"bigint",
	"real",
	"double precision",
	"numeric",
	"timestamp with time zone",
	"timestamp without time zone",
	"date",
]);

/**
 * One row in every table of `schema` (but _migrations), every column filled with a value of its type
 * (text, JSON, booleans, numbers, timestamps), tables referenced by a foreign key first, a foreign key
 * column holding the value of the column it points at. Returns the rows inserted per table.
 */
export async function seedEveryTable(
	runner: SqlRunner,
	schema: string,
	values: SeedValues = {},
	owner = "seed",
): Promise<Record<string, number>> {
	const d = { runner };
	const tables = await columnsOf(d, schema);
	const fks = await read<{
		child: string;
		child_col: string;
		parent: string;
		parent_col: string;
	}>(
		d,
		`SELECT a.relname AS child, ac.attname AS child_col, b.relname AS parent, bc.attname AS parent_col
		 FROM pg_constraint c
		 JOIN pg_class a ON a.oid = c.conrelid JOIN pg_class b ON b.oid = c.confrelid
		 JOIN pg_namespace n ON n.oid = a.relnamespace
		 CROSS JOIN LATERAL generate_subscripts(c.conkey, 1) AS i
		 JOIN pg_attribute ac ON ac.attrelid = c.conrelid AND ac.attnum = c.conkey[i]
		 JOIN pg_attribute bc ON bc.attrelid = c.confrelid AND bc.attnum = c.confkey[i]
		 WHERE c.contype = 'f' AND n.nspname = $1`,
		[schema],
	);
	const order: string[] = [];
	const visit = (t: string, path: string[] = []) => {
		if (order.includes(t) || path.includes(t)) return;
		for (const fk of fks)
			if (fk.child === t && fk.parent !== t) visit(fk.parent, [...path, t]);
		order.push(t);
	};
	for (const t of tables.keys()) visit(t);
	const counts: Record<string, number> = {};
	const given = new Map<string, string | null>();
	await runner.transaction(async (tx) => {
		for (const table of order) {
			const columns = tables.get(table) ?? [];
			const params = columns.map((c) => {
				// a foreign key column holds what its parent row got, unless a value is given for it
				const fk = fks.find(
					(f) => f.child === table && f.child_col === c.column_name,
				);
				const own = `${table}.${c.column_name}`;
				const v =
					fk && !(own in values) && given.has(`${fk.parent}.${fk.parent_col}`)
						? (given.get(`${fk.parent}.${fk.parent_col}`) ?? null)
						: seedValue(table, c, values, owner);
				given.set(own, v);
				return v;
			});
			const casts = columns.map((c, i) => {
				const type = dbType(c);
				if (!SEED_TYPES.has(type))
					throw new Error(`seed: ${table}.${c.column_name} has type ${type}`);
				return `$${i + 1}::text::${type}`;
			});
			await tx.query(
				`INSERT INTO ${ident(schema)}.${ident(table)} (${columns
					.map((c) => ident(c.column_name))
					.join(", ")}) VALUES (${casts.join(", ")})`,
				params,
			);
			counts[table] = 1;
		}
	});
	return counts;
}

/** Every row of every table of `schema`, as JSON text, sorted: two snapshots are equal when no byte changed. */
export async function snapshotRows(
	d: { runner: SqlRunner },
	schema: string,
): Promise<Record<string, string[]>> {
	const names = (
		await read<{ name: string }>(
			d,
			"SELECT tablename AS name FROM pg_tables WHERE schemaname = $1 ORDER BY 1",
			[schema],
		)
	).map((r) => r.name);
	const out: Record<string, string[]> = {};
	for (const name of names)
		out[name] = (
			await read<{ row: string }>(
				d,
				`SELECT to_jsonb(t)::text AS row FROM ${ident(schema)}.${ident(name)} t`,
			)
		)
			.map((r) => r.row)
			.sort();
	return out;
}

/** Where an upgrade test builds its database: a PGlite folder, or a Postgres URL. */
export type UpgradeWhere = { dataDir: string } | { url: string };

/**
 * The upgrade of an existing database, proven: builds the old layout at `where` with the app's real
 * migration files (everything in public), puts one row in every table (seedEveryTable with `values`),
 * then opens it with the app's own openDatabase, which adopts it. Asserts that every row is still
 * there byte for byte (to_jsonb before and after), that public holds none of the app's tables, that
 * the adoption said so in one line, and that every table reads through the app's drizzle schema with
 * the same row count. Returns the open database (the test runs the app's own queries on it, then
 * closes it) and `reopen`, which opens it again once the test closed it, and asserts that this second
 * boot says nothing and changes nothing.
 */
export async function upgradeFromPublic<S extends Schema>(o: {
	where: UpgradeWhere;
	migrations: Migration[];
	/** the app's openDatabase (createDatabase(...).openDatabase) */
	open: (where: UpgradeWhere) => Promise<Database<S>>;
	/** the app's drizzle schema */
	tables: S;
	values?: SeedValues;
	/**
	 * The files the old layout ran (default: every file). A file added after the move to schemas (a
	 * published view, say) never ran in public in production: leave it out, and the app's own boot
	 * applies it in its schema after the adoption, as it will in production.
	 */
	legacyMigrations?: Migration[];
}) {
	const legacy = await connectDatabase({}, { ...o.where, pgSchema: "public" });
	let before: Record<string, string[]>;
	let seeded: Record<string, number>;
	try {
		await migrateLegacyLayout(
			legacy.runner,
			o.legacyMigrations ?? o.migrations,
		);
		seeded = await seedEveryTable(legacy.runner, "public", o.values);
		before = await snapshotRows(legacy, "public");
	} finally {
		await legacy.close();
	}

	const lines: string[] = [];
	const log = console.log;
	console.log = (...args: unknown[]) => {
		lines.push(args.map(String).join(" "));
	};
	let database: Database<S>;
	try {
		database = await o.open(o.where);
	} finally {
		console.log = log;
	}
	const adoption = lines.filter((l) => l.includes("[db] adopted"));
	assert.equal(adoption.length, 1, "one adoption line");
	assert.match(
		adoption[0],
		new RegExp(`moved ${Object.keys(before).length} tables`),
	);
	assert.match(adoption[0], /left in public: nothing$/);

	const after = await snapshotRows(database, database.schema);
	if (o.legacyMigrations) {
		// the newer files ran at this boot, after the adoption: their lines in _migrations are new
		const legacyNames = new Set(o.legacyMigrations.map((m) => m.name));
		const newer = sortMigrations(o.migrations)
			.map((m) => m.name)
			.filter((name) => !legacyNames.has(name));
		const recorded = (after._migrations ?? []).map((row) => {
			const parsed: unknown = JSON.parse(row);
			const name =
				parsed && typeof parsed === "object"
					? Reflect.get(parsed, "name")
					: null;
			return { row, name: typeof name === "string" ? name : "" };
		});
		assert.deepEqual(
			recorded
				.filter((r) => !legacyNames.has(r.name))
				.map((r) => r.name)
				.sort(),
			newer,
			"the newer files applied at the first boot, in the app's schema",
		);
		after._migrations = recorded
			.filter((r) => legacyNames.has(r.name))
			.map((r) => r.row);
	}
	assert.deepEqual(
		after,
		before,
		"every row, byte for byte, in the app's schema",
	);
	assert.deepEqual(
		await snapshotRows(database, "public"),
		{},
		"nothing of the app stays in public",
	);
	for (const value of Object.values(o.tables)) {
		if (!is(value, PgTable)) continue;
		const name = getTableConfig(value).name;
		const rows = await database.db.select().from(value);
		assert.equal(rows.length, before[name]?.length, `${name} through drizzle`);
	}

	async function reopen() {
		// what the database holds now (the test may have written since), seen without the app
		const look = await connectDatabase({}, { ...o.where, pgSchema: "public" });
		let now: Record<string, string[]>;
		try {
			now = await snapshotRows(look, database.schema);
		} finally {
			await look.close();
		}
		const again: string[] = [];
		console.log = (...args: unknown[]) => {
			again.push(args.map(String).join(" "));
		};
		let d: Database<S>;
		try {
			d = await o.open(o.where);
		} finally {
			console.log = log;
		}
		try {
			assert.deepEqual(
				again,
				[],
				"a second boot says nothing and moves nothing",
			);
			assert.deepEqual(await snapshotRows(d, d.schema), now);
		} finally {
			await d.close();
		}
	}

	return { database, seeded, before, reopen };
}

// ---- published views ----

/**
 * The views of the app's schema against the views it declares it publishes (defineView of
 * @lifewright/platform/db), on the real database its migrations built: every declared view exists in the
 * app's schema, as a view; its columns are exactly the declared ones, with the declared SQL types; its
 * owner column is text; a `day` column holds YYYY-MM-DD. A view the app does not declare is reported
 * too: a view in an app's schema is a contract other apps may read, never a private helper. Returns
 * what breaks, empty when nothing does.
 */
export async function publishedViewProblems(
	d: Inspectable,
	views: {
		schema: string;
		name: string;
		types: Record<string, ViewColumnType>;
	}[],
): Promise<string[]> {
	const problems: string[] = [];
	const rows = await read<ColumnRow>(
		d,
		`SELECT c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable
		 FROM information_schema.columns c
		 JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
		 WHERE c.table_schema = $1 AND t.table_type = 'VIEW'
		 ORDER BY c.table_name, c.ordinal_position`,
		[d.schema],
	);
	const real = new Map<string, ColumnRow[]>();
	for (const r of rows)
		real.set(r.table_name, [...(real.get(r.table_name) ?? []), r]);
	const declared = new Set<string>();
	for (const v of views) {
		declared.add(v.name);
		if (v.schema !== d.schema) {
			problems.push(`${v.name}: declared in ${v.schema}, expected ${d.schema}`);
			continue;
		}
		const columns = real.get(v.name);
		if (!columns) {
			problems.push(`${v.name}: declared as published, no such view`);
			continue;
		}
		const byName = new Map(columns.map((c) => [c.column_name, c]));
		for (const [name, type] of Object.entries(v.types)) {
			const c = byName.get(name);
			if (!c) problems.push(`${v.name}.${name}: declared, not in the view`);
			else if (dbType(c) !== type)
				problems.push(
					`${v.name}.${name}: declared ${type}, the view has ${dbType(c)}`,
				);
		}
		for (const c of columns)
			if (!(c.column_name in v.types))
				problems.push(`${v.name}.${c.column_name}: in the view, not declared`);
		problems.push(...(await dayProblems(d, v.name, columns)));
	}
	for (const name of real.keys())
		if (!declared.has(name))
			problems.push(
				`${name}: a view of ${d.schema} that is not declared as published`,
			);
	return problems;
}

/**
 * A throwaway database on a real Postgres server: `adminUrl` (TEST_POSTGRES_URL, a role allowed to
 * CREATE DATABASE) names the server; the database gets a random name and `drop` removes it.
 */
export async function freshPostgresDatabase(adminUrl: string) {
	const { default: postgres } = await import("postgres");
	const name = `life_test_${crypto.randomBytes(6).toString("hex")}`;
	const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
	await admin.unsafe(`CREATE DATABASE ${ident(name)}`);
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	return {
		url: url.toString(),
		drop: async () => {
			await admin.unsafe(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
			await admin.end();
		},
	};
}

/**
 * The tables of the app's schema whose writes are not announced to the open screens (no `live_change`
 * trigger, see live.server.ts). The app's test compares them with the list it means to leave out, so a
 * new table is either announced or left out on purpose.
 */
export async function quietTables(d: Inspectable): Promise<string[]> {
	const rows = await read<{ name: string }>(
		d,
		`SELECT c.relname AS name
		   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		  WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname <> '_migrations'
		    AND NOT EXISTS (SELECT 1 FROM pg_trigger t
		                     WHERE t.tgrelid = c.oid AND t.tgname = 'live_change')
		  ORDER BY 1`,
		[d.schema],
	);
	return rows.map((r) => r.name);
}
