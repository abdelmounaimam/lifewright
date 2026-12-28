// The migration runner. Plain numbered SQL files (an app's src/db/migrations/0001_infra.sql, 0002_…), applied in
// name order, each once, recorded in `<schema>._migrations`. Everything pending runs in ONE transaction under an
// advisory lock: two instances booting together (a redeploy often overlaps the old one) never apply
// the same file twice, and a failing file leaves the database as it was (Postgres DDL is transactional).
// No imports from the app: the runner gets a minimal SQL interface, so PGlite and postgres-js both fit.
//
// Each app owns ONE Postgres schema named after it (food, money, notes): its tables, its copy of the
// infrastructure tables and its _migrations live there, so several apps can share one database. The
// migration files keep unqualified table names (a file never changes once a database has
// recorded its checksum): the runner sets `search_path` to the app's schema, and only to it, inside its
// transaction, so `CREATE TABLE foods` lands in food.foods and `ALTER TABLE entries` can never reach a
// table of another schema.
//
// Before that, an existing database of the old layout (everything in `public`) is adopted: see
// adoptPublicLayout below, the one piece of this file that touches production data.

import { createHash } from "node:crypto";

export type Migration = { name: string; sql: string };

/** What the runner needs from a driver, inside one transaction. */
export type SqlTx = {
	/** a whole script, several statements, no parameters */
	exec(script: string): Promise<void>;
	/** one statement with $1, $2… parameters */
	query<R extends Record<string, unknown>>(
		text: string,
		params?: unknown[],
	): Promise<R[]>;
};
export type SqlRunner = {
	transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>;
};

/** Where an app's tables live: its schema, and the tables its drizzle schema declares there. */
export type AppSchema = {
	/** the app's Postgres schema (lowercase letters, digits, underscores: "food") */
	name: string;
	/** the tables the app declares in it (drizzle), without _migrations */
	tables: string[];
};

export type MigrateOptions = {
	/** where the app's tables live */
	schema: AppSchema;
	/** where the one line about an adoption goes (console.log by default) */
	log?: (line: string) => void;
};

/** File names the runner accepts: a number, an underscore, a name, .sql (0002_accounts.sql). */
export const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
/** Schema names the runner accepts: a lowercase name, never `public` nor a system schema. */
export const SCHEMA_NAME = /^[a-z][a-z0-9_]{0,62}$/;
/**
 * One lock for the migration step of EVERY app on a database, so never change this number: two
 * apps booting together on a shared database run one after the other, so neither can see the other's
 * adoption half done (A moving its tables out of public while B looks at public), and an instance of
 * an older version booting during a deploy waits for the new one instead of interleaving with it. The
 * step takes milliseconds when nothing is pending, so serialising it costs nothing.
 */
const LOCK_ID = 7_265_413;

/** The checksum recorded per file: the first 16 hex characters of its sha256 (every database holds it: never change it). */
export const migrationChecksum = (sql: string) =>
	createHash("sha256").update(sql).digest("hex").slice(0, 16);

/** A schema or table name as a quoted SQL identifier (names are checked before, quoting is belt and braces). */
export const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** The schema name, checked: the runner refuses anything that is not a plain lowercase name. */
export function checkSchemaName(name: string): string {
	if (
		!SCHEMA_NAME.test(name) ||
		name === "public" ||
		name.startsWith("pg_") ||
		name === "information_schema"
	)
		throw new Error(
			`[db] schema "${name}": name it after the app, lowercase letters, digits and underscores, not public`,
		);
	return name;
}

/** The migrations to run, sorted and checked (a bad name, or the same number twice, is refused). */
export function sortMigrations(list: Migration[]): Migration[] {
	const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name));
	const seen = new Set<string>();
	for (const m of sorted) {
		if (!MIGRATION_NAME.test(m.name))
			throw new Error(
				`[db] migration "${m.name}": name it NNNN_name.sql (lowercase, digits, underscores)`,
			);
		const n = m.name.slice(0, 4);
		if (seen.has(n)) throw new Error(`[db] two migrations numbered ${n}`);
		seen.add(n);
	}
	return sorted;
}

/** What an adoption did, for its one log line (names and counts, never data). */
export type Adoption = {
	schema: string;
	/** the tables moved from public into the app's schema, with their row counts */
	moved: { table: string; rows: number }[];
	/** what stays in public (tables of no app of ours, views, sequences, functions, types), by name */
	leftInPublic: string[];
};

/**
 * Brings an existing database of the old layout into the app's schema, inside the runner's transaction
 * and lock. Returns what it moved, or null when there was nothing to adopt. Throws, changing nothing
 * (the caller's transaction rolls back), whenever the database is not plainly this app's.
 *
 * The four states, told apart by where `_migrations` is:
 * - `<schema>._migrations` exists: already adopted, or created in the schema from the start. Nothing to
 *   do, and public is never read for tables: if `public._migrations` exists too (someone copied the
 *   tables by hand, or another app of the old layout lives in public of this database), it is left
 *   exactly as it is and said once per boot.
 * - only `public._migrations` exists: the old layout. It is adopted only if every file it records is
 *   one of this app's files, with the same checksum (the apps' first files differ, so a database of
 *   one app is never taken for another's); then `_migrations` and the tables this app declares are moved
 *   with ALTER TABLE … SET SCHEMA, which keeps every row, index, constraint, default and owned sequence
 *   (bigserial) as it is: nothing is copied, rewritten or dropped.
 * - neither exists: a fresh database, or one where other apps live in their own schemas. The schema is
 *   created by the caller and the migrations run there. If public holds tables with this app's names
 *   but no `_migrations`, that is refused: a second, empty copy would hide the first.
 *
 * Which tables are "this app's": the ones its drizzle schema declares (the drift test proves they are
 * exactly the tables its migrations create), plus `_migrations`. Never "every table in public": on a
 * database another app shares, that would take the other app's tables. A table in public the app does
 * not declare stays there and is named in the log line.
 */
export async function adoptPublicLayout(
	tx: SqlTx,
	app: AppSchema,
	migrations: Migration[],
): Promise<Adoption | { note: string } | null> {
	const schema = checkSchemaName(app.name);
	const [state] = await tx.query<{
		in_schema: boolean;
		in_public: boolean;
	}>(
		`SELECT to_regclass($1) IS NOT NULL AS in_schema,
		        to_regclass('public._migrations') IS NOT NULL AS in_public`,
		[`${ident(schema)}._migrations`],
	);
	if (state.in_schema)
		return state.in_public
			? {
					note: `[db] public._migrations exists too and is left alone: ${schema} keeps its own in ${schema}._migrations`,
				}
			: null;

	const publicTables = (
		await tx.query<{ name: string }>(
			"SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
		)
	).map((r) => r.name);
	const declared = new Set(app.tables);

	if (!state.in_public) {
		// fresh: nothing to move, but tables with this app's names in public and no record of how they got
		// there would be hidden by a new empty copy in the schema: refuse rather than guess
		const lookalikes = publicTables.filter((t) => declared.has(t));
		if (lookalikes.length)
			throw new Error(
				`[db] public holds ${lookalikes.join(", ")} but no _migrations: not creating a second, empty copy in ${schema}. Nothing was changed. Move them into ${schema} by hand, or remove them (packages/platform/AGENTS.md, Adoption).`,
			);
		return null;
	}

	// The old layout. Is it this app's? Every recorded file must be one of ours, unchanged.
	const files = new Map(
		migrations.map((m) => [m.name, migrationChecksum(m.sql)]),
	);
	const recorded = await tx.query<{ name: string; checksum: string }>(
		"SELECT name, checksum FROM public._migrations ORDER BY name",
	);
	const foreign = recorded
		.filter((r) => files.get(r.name) !== r.checksum)
		.map((r) => r.name);
	if (recorded.length === 0 || foreign.length)
		throw new Error(
			`[db] public._migrations is not plainly ${schema}'s (${
				recorded.length === 0
					? "it is empty"
					: `${foreign.join(", ")} unknown to this app or changed since`
			}): nothing was moved, nothing was changed. If another app of the platform lives in public on this database, start its new version first (it moves itself into its schema); otherwise see packages/platform/AGENTS.md, Adoption.`,
		);

	// The schema must not hold anything yet: SET SCHEMA would fail on a name taken, and anything there
	// was put by hand. Refuse with the names rather than merge.
	const occupied = (
		await tx.query<{ name: string }>(
			`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f') ORDER BY 1`,
			[schema],
		)
	).map((r) => r.name);
	if (occupied.length)
		throw new Error(
			`[db] schema ${schema} already holds ${occupied.join(", ")} but no _migrations: not merging the tables of public into it. Nothing was changed.`,
		);

	const toMove = [
		"_migrations",
		...publicTables.filter((t) => declared.has(t)),
	];
	const moved: Adoption["moved"] = [];
	await tx.exec(`CREATE SCHEMA IF NOT EXISTS ${ident(schema)}`);
	for (const table of toMove) {
		const [{ n }] = await tx.query<{ n: number }>(
			`SELECT count(*)::int AS n FROM public.${ident(table)}`,
		);
		// moves the table with its rows, indexes, constraints, defaults and owned sequences; foreign keys
		// and views that point at it follow it (they hold its oid, not its name)
		await tx.exec(
			`ALTER TABLE public.${ident(table)} SET SCHEMA ${ident(schema)}`,
		);
		moved.push({ table, rows: n });
	}

	// What stays in public, named: tables no app of ours declares, and the objects SET SCHEMA does not
	// carry (views, standalone sequences, functions, types). The migrations create none of these.
	const left = await tx.query<{ name: string }>(
		`SELECT c.relname || ' (' || CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'table'
		   WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view' WHEN 'S' THEN 'sequence'
		   ELSE 'foreign table' END || ')' AS name
		 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
		 UNION ALL
		 SELECT p.proname || ' (function)' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
		 WHERE n.nspname = 'public'
		   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
		 UNION ALL
		 SELECT t.typname || ' (type)' FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
		 WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'r', 'm')
		   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e')
		 ORDER BY 1`,
	);
	return { schema, moved, leftInPublic: left.map((r) => r.name) };
}

/** The one line an adoption writes: what moved (names, row counts), what stayed. */
export function adoptionLine(a: Adoption): string {
	const rows = a.moved.reduce((n, m) => n + m.rows, 0);
	return `[db] adopted the existing database into schema ${a.schema}: moved ${a.moved.length} tables (${rows} rows) from public: ${a.moved
		.map((m) => `${m.table} (${m.rows})`)
		.join(", ")}; left in public: ${a.leftInPublic.join(", ") || "nothing"}`;
}

/** One change of structure at a time in a database, until the end of the transaction. */
export const lockMigrations = (tx: SqlTx) =>
	tx.query("SELECT pg_advisory_xact_lock($1)", [LOCK_ID]);

/** Applies what is pending in the app's schema; returns the names applied now (empty when up to date). */
export async function runMigrations(
	runner: SqlRunner,
	list: Migration[],
	options: MigrateOptions,
): Promise<string[]> {
	const all = sortMigrations(list);
	const log = options.log ?? ((line: string) => console.log(line));
	return runner.transaction(async (tx) => {
		await lockMigrations(tx);
		const adoption = await adoptPublicLayout(tx, options.schema, all);
		if (adoption)
			log("note" in adoption ? adoption.note : adoptionLine(adoption));
		await refuseLaterVersion(tx, options.schema.name, all);
		return applyMigrations(tx, options.schema.name, all);
	});
}

/** Code older than its database would write rows that the later version does not expect: it does not start. */
async function refuseLaterVersion(
	tx: SqlTx,
	schema: string,
	list: Migration[],
) {
	const [{ there }] = await tx.query<{ there: boolean }>(
		"SELECT to_regclass($1) IS NOT NULL AS there",
		[`${ident(checkSchemaName(schema))}._migrations`],
	);
	if (!there) return;
	const names = new Set(list.map((m) => m.name));
	const later = (
		await tx.query<{ name: string }>(
			`SELECT name FROM ${ident(schema)}._migrations ORDER BY name`,
		)
	).filter((r) => !names.has(r.name));
	if (later.length)
		throw new Error(
			`[db] this database was used by a later version of the app (${later.map((r) => r.name).join(", ")}): bring the code up to date`,
		);
}

/** The same, inside a transaction that holds the lock. */
export async function applyMigrations(
	tx: SqlTx,
	schemaName: string,
	list: Migration[],
): Promise<string[]> {
	const schema = ident(checkSchemaName(schemaName));
	await tx.exec(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
	// the files name their tables unqualified: they resolve in the app's schema, and only there
	// (SET LOCAL ends with this transaction; the connection keeps its own search_path)
	await tx.exec(`SET LOCAL search_path TO ${schema}`);
	await tx.exec(`CREATE TABLE IF NOT EXISTS ${schema}._migrations (
  name       text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`);
	const done = new Map(
		(
			await tx.query<{ name: string; checksum: string }>(
				`SELECT name, checksum FROM ${schema}._migrations`,
			)
		).map((r) => [r.name, r.checksum]),
	);
	const applied: string[] = [];
	for (const m of sortMigrations(list)) {
		const sum = migrationChecksum(m.sql);
		const was = done.get(m.name);
		if (was) {
			if (was !== sum)
				console.warn(
					`[db] ${m.name} changed after it was applied: never edit a deployed migration, add the next one`,
				);
			continue;
		}
		try {
			await tx.exec(m.sql);
		} catch (err) {
			throw new Error(
				`[db] migration ${m.name} failed: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		await tx.query(
			`INSERT INTO ${schema}._migrations (name, checksum) VALUES ($1, $2)`,
			[m.name, sum],
		);
		applied.push(m.name);
	}
	return applied;
}
