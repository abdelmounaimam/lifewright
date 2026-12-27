// The database: Postgres when DATABASE_URL is set, PGlite otherwise (Postgres compiled to
// WebAssembly, in-process): persisted under DATA_DIR/pglite for local runs, in memory under
// `node --test`. Both speak the same SQL and go through the same drizzle API, so nothing above this
// file knows which one runs. Each app builds its one database in src/db/client.server.ts:
//
//   export type Db = PlatformDb<typeof schema>;
//   export const { getDb, getDatabase, closeDb, dbHealth, openDatabase } =
//     createDatabase({ app: "food", config, pgSchema: food, schema, migrations: bundledMigrations });
//
// `pgSchema` is the app's Postgres schema (pgSchema("food") in its src/db/schema.ts): every table of the
// app lives there (migrate.ts). Every connection also gets `search_path = <schema>, public`, a safety
// net for raw SQL naming a table unqualified; the app's queries are qualified anyway (drizzle writes
// "food"."entries" for a table declared with food.table).
//
// The first getDb() connects and applies the pending migrations (migrate.ts) before anything else can
// query; the boot plugin calls it at server start, so a broken migration fails the deploy's health
// check instead of the first request.

import fs from "node:fs";
import path from "node:path";

import { takeLock } from "@lifewright/core/process";
import { is, sql } from "drizzle-orm";
import {
	getTableConfig,
	type PgDatabase,
	type PgQueryResultHKT,
	type PgSchema,
	PgTable,
} from "drizzle-orm/pg-core";

import type { PlatformConfig } from "../config.server";
import type { PlatformEnvReader } from "../env.server";
import {
	type AppSchema,
	checkSchemaName,
	ident,
	type Migration,
	runMigrations,
	type SqlRunner,
} from "./migrate";

/** An app's drizzle schema: its tables (and relations), by name. */
export type Schema = Record<string, unknown>;

/** The query API every caller uses (drizzle, either driver), typed by the app's schema. */
export type Db<S extends Schema> = PgDatabase<PgQueryResultHKT, S>;

export type Database<S extends Schema> = {
	db: Db<S>;
	kind: "postgres" | "pglite";
	/** the app's Postgres schema, where all its tables are */
	schema: string;
	/** raw transactions for scripts (the migration runner) */
	runner: SqlRunner;
	/** Gives back the room of the rows deleted from a table of the app. */
	vacuum(table: string): Promise<void>;
	/**
	 * Follows a NOTIFY channel on a connection of its own. `onReady` runs once listening, and again each
	 * time a lost connection is back: what was notified in between is gone, the caller must catch up.
	 * Resolves to the way to stop.
	 */
	listen(
		channel: string,
		onMessage: (payload: string) => void,
		onReady: () => void,
	): Promise<() => Promise<void>>;
	close(): Promise<void>;
};

export type OpenOptions = {
	/** a Postgres URL; absent: PGlite */
	url?: string;
	/** PGlite only: a directory, or ":memory:" */
	dataDir?: string;
	/** defaults to the app's migration files */
	migrations?: Migration[];
};

/**
 * The tables an app declares in its schema, by name: what an adoption may move out of public. A table
 * declared in another schema (or with pgTable, in public) is refused: everything of an app is in its
 * schema.
 */
export function declaredTables(schema: Schema, appSchema: string): string[] {
	const names: string[] = [];
	for (const [key, value] of Object.entries(schema)) {
		if (!is(value, PgTable)) continue;
		const config = getTableConfig(value);
		if (config.schema !== appSchema)
			throw new Error(
				`[db] table ${config.name} (${key}) is declared in ${config.schema ?? "public"}, not in ${appSchema}: declare it with the app's pgSchema`,
			);
		names.push(config.name);
	}
	return names;
}

/** Opens a database with `schema` and brings it up to date with `migrations`, in the app's Postgres schema. */
export async function openDatabase<S extends Schema>(
	schema: S,
	opts: OpenOptions & {
		migrations: Migration[];
		/** the app's Postgres schema */
		pgSchema: string;
		poolMax?: number;
	},
): Promise<Database<S>> {
	const app: AppSchema = {
		name: checkSchemaName(opts.pgSchema),
		tables: declaredTables(schema, opts.pgSchema),
	};
	const database = await connectDatabase(schema, {
		...opts,
		pgSchema: app.name,
	});
	try {
		const applied = await runMigrations(database.runner, opts.migrations, {
			schema: app,
		});
		if (applied.length)
			console.log(`[db] applied ${applied.join(", ")} (${database.kind})`);
	} catch (err) {
		await database.close().catch(() => {});
		throw err;
	}
	return database;
}

/**
 * Connects without migrating (openDatabase is connect, then migrate): the connection's search_path
 * starts with `pgSchema`. For openDatabase, and for tests that build a database of the old layout.
 */
export async function connectDatabase<S extends Schema>(
	schema: S,
	opts: Pick<OpenOptions, "url" | "dataDir"> & {
		pgSchema: string;
		poolMax?: number;
	},
): Promise<Database<S>> {
	return opts.url
		? openPostgres(schema, opts.url, opts.poolMax ?? 5, opts.pgSchema)
		: openPglite(schema, opts.dataDir ?? ":memory:", opts.pgSchema);
}

const vacuumOf = (schema: string, table: string) =>
	`VACUUM ${ident(schema)}.${ident(table)}`;

async function openPostgres<S extends Schema>(
	schema: S,
	url: string,
	max: number,
	pgSchema: string,
): Promise<Database<S>> {
	const { default: postgres } = await import("postgres");
	const { drizzle } = await import("drizzle-orm/postgres-js");
	const client = postgres(url, {
		max,
		onnotice: () => {},
		// sent at connection start: unqualified names resolve in the app's schema first
		connection: { search_path: `${ident(pgSchema)}, public` },
	});
	const db = drizzle(client, { schema }) as unknown as Db<S>;
	const runner: SqlRunner = {
		transaction: async (fn) =>
			(await client.begin((tx) =>
				fn({
					// no parameters: postgres-js sends it with the simple protocol, several statements allowed
					exec: async (script) => {
						await tx.unsafe(script).simple();
					},
					// a plain array of rows (postgres-js answers its own Result class)
					query: async (text, params = []) =>
						[...(await tx.unsafe(text, params as never[]))] as never,
				}),
			)) as never,
	};
	return {
		db,
		kind: "postgres",
		schema: pgSchema,
		runner,
		vacuum: async (table) => {
			await client.unsafe(vacuumOf(pgSchema, table));
		},
		listen: async (channel, onMessage, onReady) => {
			const following = await client.listen(channel, onMessage, onReady);
			return () => following.unlisten();
		},
		close: () => client.end(),
	};
}

/** A second server is using the folder of this database. Waiting does not help: the start stops. */
export class DatabaseInUse extends Error {
	override name = "DatabaseInUse";
}

/** PGlite does not notice a second server on the same folder: both write, and one loses its rows. */
function lockFolder(dataDir: string): () => void {
	const lock = takeLock(`${dataDir}.lock`);
	if ("release" in lock) return lock.release;
	// `vite dev` opens the database again in the same process, after a change of code
	if (lock.heldBy.pid === process.pid) return () => {};
	throw new DatabaseInUse(
		`${dataDir} is used by another server (process ${lock.heldBy.pid}). Stop it first.`,
	);
}

/** The type bytea, as Postgres numbers it. */
const BYTEA = 17;
/** Bytes, written and read by Node: PGlite does it a character at a time, and a photo would hold the whole
 * server for half a second. */
const FAST_BYTES = {
	serializers: {
		[BYTEA]: (bytes: Uint8Array) =>
			`\\x${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex")}`,
	},
	parsers: {
		[BYTEA]: (text: string) => Buffer.from(text.slice(2), "hex"),
	},
};

/**
 * PGlite keeps 160 MB aside for its cache, whatever it holds: six apps on one laptop would take a gigabyte
 * for nothing. One person's data reads as fast with 16.
 */
const small = (PGlite: { defaultStartParams: string[] }) => ({
	...FAST_BYTES,
	startParams: [...PGlite.defaultStartParams, "-c", "shared_buffers=16MB"],
});

async function openPglite<S extends Schema>(
	schema: S,
	dataDir: string,
	pgSchema: string,
): Promise<Database<S>> {
	const { PGlite } = await import("@electric-sql/pglite");
	const { drizzle } = await import("drizzle-orm/pglite");
	let client: InstanceType<typeof PGlite>;
	let release = () => {};
	if (dataDir === ":memory:") client = new PGlite(small(PGlite));
	else {
		// PGlite makes its files readable and writable by every account: the folder is what closes them
		fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
		fs.chmodSync(dataDir, 0o700);
		release = lockFolder(dataDir);
		try {
			client = new PGlite(dataDir, small(PGlite));
			await client.waitReady;
		} catch (err) {
			release();
			throw err;
		}
	}
	await client.waitReady;
	// one connection, for the life of the process: unqualified names resolve in the app's schema first
	// (a schema not created yet is skipped until the migrations create it)
	await client.exec(`SET search_path TO ${ident(pgSchema)}, public`);
	const db = drizzle(client, { schema }) as unknown as Db<S>;
	const runner: SqlRunner = {
		transaction: (fn) =>
			client.transaction((tx) =>
				fn({
					exec: async (script) => {
						await tx.exec(script);
					},
					query: async (text, params = []) =>
						(await tx.query(text, params)).rows as never,
				}),
			),
	};
	return {
		db,
		kind: "pglite",
		schema: pgSchema,
		runner,
		vacuum: async (table) => {
			await client.exec(vacuumOf(pgSchema, table));
		},
		// in this process: the connection is never lost, onReady runs once
		listen: async (channel, onMessage, onReady) => {
			const stop = await client.listen(channel, onMessage);
			onReady();
			return () => stop();
		},
		close: async () => {
			await client.close();
			release();
		},
	};
}

/** Where the app's database lives, from the environment. */
export function dbConfig(env: PlatformEnvReader): OpenOptions {
	const url = env("DATABASE_URL")?.trim();
	if (url) return { url };
	// `node --test` sets NODE_TEST_CONTEXT in every test process: tests never touch a real database
	const dir = env("DATA_DIR");
	if (env("NODE_TEST_CONTEXT") || dir === ":memory:")
		return { dataDir: ":memory:" };
	return {
		dataDir: path.join(dir ?? path.join(process.cwd(), ".data"), "pglite"),
	};
}

/**
 * What production says about a database without DATABASE_URL, or null for Postgres or memory. PGlite
 * in a folder on a Railway volume (RAILWAY_VOLUME_MOUNT_PATH, set by Railway when one is attached)
 * survives a redeploy: the line says where it is and that the volume is the one copy. Anywhere else
 * the container's disk is wiped by a redeploy: the line says the data is lost.
 */
export function pgliteWarning(
	where: OpenOptions,
	env: PlatformEnvReader,
): string | null {
	if (where.url || !where.dataDir || where.dataDir === ":memory:") return null;
	const mount = env("RAILWAY_VOLUME_MOUNT_PATH")?.trim();
	const dir = path.resolve(where.dataDir);
	if (mount) {
		const root = path.resolve(mount);
		if (dir === root || dir.startsWith(`${root}${path.sep}`))
			return `[db] DATABASE_URL is not set: using PGlite in ${dir}, on the volume mounted at ${root}. It survives redeploys; the volume is its only copy, back it up.`;
	}
	return "[db] DATABASE_URL is not set: using PGlite on the local disk. Data is lost on redeploy.";
}

/**
 * The app's one database, opened (and migrated) on first use. One per process, on globalThis under
 * `__<app>Db`: in dev the Nitro plugins and the routes may load separate copies of the app's modules,
 * and two PGlite instances on one directory would corrupt it.
 */
export function createDatabase<S extends Schema>(o: {
	app: string;
	config: PlatformConfig;
	/** the app's Postgres schema (pgSchema("<app>")): all its tables live there */
	pgSchema: PgSchema<string>;
	schema: S;
	/** the app's migration files (its src/db/migrations.ts) */
	migrations: () => Migration[];
}) {
	const key = `__${o.app}Db`;
	const G = globalThis as typeof globalThis &
		Record<string, Promise<Database<S>> | undefined>;
	const env = o.config.env;

	/** Opens a database of this app's schema (a test's own, a script's), its migrations by default. */
	const open = (opts: OpenOptions = {}) =>
		openDatabase(o.schema, {
			...opts,
			migrations: opts.migrations ?? o.migrations(),
			pgSchema: o.pgSchema.schemaName,
			poolMax: env("DATABASE_POOL_MAX"),
		});

	function getDatabase(): Promise<Database<S>> {
		let p = G[key];
		if (!p) {
			const where = dbConfig(env);
			const warning = pgliteWarning(where, env);
			if (warning && o.config.isProduction()) console.warn(warning);
			p = open(where).catch((err) => {
				// the next call tries again (Postgres still starting, a network blip)
				G[key] = undefined;
				throw err;
			});
			G[key] = p;
		}
		return p;
	}

	/** The query API of the app's database. */
	const getDb = async (): Promise<Db<S>> => (await getDatabase()).db;

	/** For tests and shutdown: close the app's database (the next getDb opens it again). */
	async function closeDb() {
		const p = G[key];
		G[key] = undefined;
		if (p) await (await p).close();
	}

	/** For the health check: the database answers within `ms`. */
	async function dbHealth(ms = 3000): Promise<"ok" | "error"> {
		try {
			const db = await getDb();
			await Promise.race([
				db.execute(sql`select 1`),
				new Promise((_, reject) =>
					setTimeout(() => reject(new Error("timeout")), ms).unref?.(),
				),
			]);
			return "ok";
		} catch (err) {
			console.error("[db] health", err instanceof Error ? err.message : err);
			return "error";
		}
	}

	/**
	 * For tests: makes `d` (opened by openDatabase on a database the test prepared) the app's database,
	 * so the app's services run on it. The test closes it.
	 */
	function useDatabase(d: Database<S>) {
		G[key] = Promise.resolve(d);
	}

	return {
		openDatabase: open,
		getDatabase,
		getDb,
		closeDb,
		dbHealth,
		useDatabase,
		schemaName: o.pgSchema.schemaName,
	};
}

export type PlatformDatabase<S extends Schema> = ReturnType<
	typeof createDatabase<S>
>;
