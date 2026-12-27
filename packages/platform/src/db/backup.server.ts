// The whole content of an app's schema as text, and back. One format for Postgres and PGlite, so the same
// file saves an app, brings it back, and moves it from a computer to the internet.
//
// One JSON value per line:
//
//   {"format":1,"app":"food","at":"...","migrations":[{"name","checksum"}],"tables":{"entries":["id","owner"]}}
//   {"t":"entries","r":["12","sam"]}          one row: every value as Postgres writes it, or null
//   {"s":"entries_id_seq","v":"12"}           where a sequence stands
//   {"end":{"entries":1}}                     how many rows: without this line the file is cut
//
// Rows come in the order of their key and values are plain text: two backups of a day apart differ by a few
// lines, which git keeps for almost nothing.
//
// Restoring makes the schema again from the app's own migrations, up to those the backup knew, puts the
// rows back, then applies the later ones: a backup of last year fits the app of today. It is one
// transaction: whatever fails, the database is as it was.

import { z } from "zod";

import type { Database, Schema } from "./client.server";
import {
	applyMigrations,
	checkSchemaName,
	ident,
	lockMigrations,
	type Migration,
	migrationChecksum,
	type SqlTx,
} from "./migrate";

const FORMAT = 1;
const READ_ROWS = 1000;
/** Rows are sent back in groups of about this many characters. */
const WRITE_CHARS = 1_000_000;

const headerSchema = z.object({
	format: z.literal(FORMAT),
	app: z.string(),
	at: z.string(),
	migrations: z.array(z.object({ name: z.string(), checksum: z.string() })),
	tables: z.record(z.string(), z.array(z.string())),
});
export type BackupHeader = z.infer<typeof headerSchema>;

const rowSchema = z.object({
	t: z.string(),
	r: z.array(z.string().nullable()),
});
const sequenceSchema = z.object({
	s: z.string(),
	v: z.string().regex(/^-?\d+$/),
});
const endSchema = z.object({ end: z.record(z.string(), z.number()) });

/** A backup that cannot be restored here. The message is for the person: it says why. */
export class BackupError extends Error {
	override name = "BackupError";
}

type Row = (string | null)[];
type Column = { name: string; type: string };
type Table = { name: string; columns: Column[]; key: string[] };

type Source = Pick<Database<Schema>, "runner" | "schema">;

/** The same text on every server, whatever its settings. */
const PLAIN_TEXT = `SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD';
SET LOCAL IntervalStyle = 'postgres'; SET LOCAL bytea_output = 'hex'; SET LOCAL extra_float_digits = 1`;

async function tablesOf(tx: SqlTx, schema: string): Promise<Table[]> {
	const rows = await tx.query<{
		table: string;
		name: string;
		type: string;
		key: number | null;
	}>(
		`SELECT c.relname AS "table", a.attname AS name,
		        format_type(a.atttypid, a.atttypmod) AS type,
		        array_position(i.indkey::int2[], a.attnum)::int AS key
		   FROM pg_class c
		   JOIN pg_namespace n ON n.oid = c.relnamespace
		   JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
		   LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
		  WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname <> '_migrations' AND a.attgenerated = ''
		  ORDER BY c.relname COLLATE "C", a.attnum`,
		[schema],
	);
	const tables = new Map<string, Table & { places: Map<string, number> }>();
	for (const r of rows) {
		const t = tables.get(r.table) ?? {
			name: r.table,
			columns: [] as Column[],
			key: [],
			places: new Map<string, number>(),
		};
		t.columns.push({ name: r.name, type: r.type });
		if (r.key !== null) t.places.set(r.name, r.key);
		tables.set(r.table, t);
	}
	return [...tables.values()].map(({ places, ...t }) => ({
		...t,
		key: [...places].sort((a, b) => a[1] - b[1]).map(([name]) => name),
	}));
}

/** Every row of a table, a group at a time. */
async function* rowsOf(
	tx: SqlTx,
	schema: string,
	table: Table,
): AsyncGenerator<Row[]> {
	const values = table.columns.map((c, i) => `${ident(c.name)}::text AS c${i}`);
	const order = table.key.length
		? table.key.map(ident)
		: table.columns.map((c) => `${ident(c.name)}::text COLLATE "C"`);
	await tx.exec(
		`DECLARE backup_rows NO SCROLL CURSOR FOR SELECT ${values.join(", ")}
		 FROM ${ident(schema)}.${ident(table.name)} ORDER BY ${order.join(", ")}`,
	);
	for (;;) {
		const rows = await tx.query<Record<string, string | null>>(
			`FETCH ${READ_ROWS} FROM backup_rows`,
		);
		if (rows.length)
			yield rows.map((r) => table.columns.map((_, i) => r[`c${i}`]));
		if (rows.length < READ_ROWS) break;
	}
	await tx.exec("CLOSE backup_rows");
}

export type BackupOptions = {
	app: string;
	/** tables left out: what belongs to a server and not to the person (sessions, devices) */
	without?: readonly string[];
	/** tables that are not mentioned while they are empty */
	unlessEmpty?: readonly string[];
	now?: Date;
};

/** The content of the app's schema, at one instant even while people write in it. */
export function writeBackup(
	database: Source,
	{ app, without = [], unlessEmpty = [], now = new Date() }: BackupOptions,
): Promise<string> {
	const { schema } = database;
	return database.runner.transaction(async (tx) => {
		await tx.exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
		await tx.exec(PLAIN_TEXT);
		const tables: Table[] = [];
		for (const table of await tablesOf(tx, schema)) {
			if (without.includes(table.name)) continue;
			if (unlessEmpty.includes(table.name)) {
				const [row] = await tx.query(
					`SELECT 1 FROM ${ident(schema)}.${ident(table.name)} LIMIT 1`,
				);
				if (!row) continue;
			}
			tables.push(table);
		}
		const migrations = await tx.query<BackupHeader["migrations"][number]>(
			`SELECT name, checksum FROM ${ident(schema)}._migrations ORDER BY name COLLATE "C"`,
		);
		const lines = [
			JSON.stringify({
				format: FORMAT,
				app,
				at: now.toISOString(),
				migrations,
				tables: Object.fromEntries(
					tables.map((t) => [t.name, t.columns.map((c) => c.name)]),
				),
			} satisfies BackupHeader),
		];
		const count: Record<string, number> = {};
		for (const table of tables) {
			count[table.name] = 0;
			for await (const rows of rowsOf(tx, schema, table)) {
				count[table.name] += rows.length;
				for (const r of rows) lines.push(JSON.stringify({ t: table.name, r }));
			}
		}
		const sequences = await tx.query<{ s: string; v: string }>(
			`SELECT sequencename AS s, last_value::text AS v FROM pg_sequences
			  WHERE schemaname = $1 AND last_value IS NOT NULL ORDER BY sequencename COLLATE "C"`,
			[schema],
		);
		for (const { s, v } of sequences) lines.push(JSON.stringify({ s, v }));
		lines.push(JSON.stringify({ end: count }), "");
		return lines.join("\n");
	});
}

const NOT_A_BACKUP = "This file is not a backup made by Lifewright.";

/** What a backup says about itself, without reading its rows. */
export function readBackupHeader(text: string): BackupHeader {
	const line = text.slice(0, text.indexOf("\n"));
	try {
		return headerSchema.parse(JSON.parse(line));
	} catch {
		throw new BackupError(NOT_A_BACKUP);
	}
}

/** The backup, read and checked whole before anything is touched. */
function readBackup(text: string) {
	const header = readBackupHeader(text);
	const rows = new Map<string, Row[]>(
		Object.keys(header.tables).map((name) => [name, []]),
	);
	const sequences: z.infer<typeof sequenceSchema>[] = [];
	let end: Record<string, number> | undefined;
	const lines = text.split("\n");
	for (let i = 1; i < lines.length; i++) {
		if (!lines[i].trim()) continue;
		const wrong = () =>
			new BackupError(`Line ${i + 1} of this backup cannot be read.`);
		let line: unknown;
		try {
			line = JSON.parse(lines[i]);
		} catch {
			throw wrong();
		}
		const row = rowSchema.safeParse(line);
		if (row.success) {
			const { t, r } = row.data;
			const known = rows.get(t);
			if (!known || r.length !== header.tables[t].length) throw wrong();
			known.push(r);
			continue;
		}
		const sequence = sequenceSchema.safeParse(line);
		if (sequence.success) {
			sequences.push(sequence.data);
			continue;
		}
		const last = endSchema.safeParse(line);
		if (!last.success) throw wrong();
		end = last.data.end;
	}
	if (!end)
		throw new BackupError("This backup is not complete: its end is missing.");
	for (const [name, list] of rows)
		if (end[name] !== list.length)
			throw new BackupError(
				`This backup is not complete: ${name} has ${list.length} rows out of ${end[name] ?? 0}.`,
			);
	return { header, rows, sequences };
}

async function insertRows(
	tx: SqlTx,
	schema: string,
	table: string,
	columns: Column[],
	rows: Row[],
) {
	const into = `INSERT INTO ${ident(schema)}.${ident(table)} (${columns.map((c) => ident(c.name)).join(", ")})
		OVERRIDING SYSTEM VALUE
		SELECT ${columns.map((c, i) => `(r->>${i})::${c.type}`).join(", ")} FROM json_array_elements($1::text::json) r`;
	let group: string[] = [];
	let size = 0;
	const send = async () => {
		if (group.length) await tx.query(into, [`[${group.join(",")}]`]);
		group = [];
		size = 0;
	};
	for (const r of rows) {
		const row = JSON.stringify(r);
		group.push(row);
		size += row.length;
		if (size > WRITE_CHARS) await send();
	}
	await send();
}

export type RestoreOptions = {
	app: string;
	/** the app's migrations: the schema is made from them, never from the file */
	migrations: Migration[];
	/** tables whose rows of now stay, whatever the backup says: sessions, devices */
	keep?: readonly string[];
	/** tables that stay where they are, however large: the content of files, which arrived before the rows */
	inPlace?: readonly string[];
	/** in the same transaction, while everything is still there */
	before?: (tx: SqlTx) => Promise<void>;
	/** once the rows are in: throws a BackupError when something they need is missing */
	check?: (tx: SqlTx) => Promise<void>;
};

/** Postgres gave up waiting for a lock (lock_timeout). */
export const isBusy = (err: unknown) =>
	(err as { code?: unknown } | null)?.code === "55P03";
const LOCK_WITHIN_MS = 300;
const TRIES = 30;

/** Takes every table before anything is touched. Someone who writes in two of them may hold one that comes
 * later: the restore is the one that lets go, long before Postgres sees a deadlock and picks who loses. */
async function takeTables(tx: SqlTx, schema: string) {
	const tables = await tx.query<{ name: string }>(
		`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		  WHERE n.nspname = $1 AND c.relkind IN ('r', 'p')`,
		[schema],
	);
	if (!tables.length) return;
	const all = tables.map((t) => `${ident(schema)}.${ident(t.name)}`).join(", ");
	await tx.exec(
		`SET LOCAL lock_timeout = ${LOCK_WITHIN_MS}; LOCK TABLE ${all}; SET LOCAL lock_timeout = 0`,
	);
}

/** Replaces the content of the app's schema with a backup. Returns how many rows each table got. */
export async function restoreBackup(
	database: Source,
	text: string,
	{ app, migrations, keep = [], inPlace = [], before, check }: RestoreOptions,
): Promise<Record<string, number>> {
	const { header, rows, sequences } = readBackup(text);
	if (header.app !== app)
		throw new BackupError(
			`This is a backup of "${header.app}", not of "${app}".`,
		);
	const known = new Map(migrations.map((m) => [m.name, m]));
	for (const { name, checksum } of header.migrations) {
		const m = known.get(name);
		if (!m)
			throw new BackupError(
				`This backup was made by a later version of the app (${name}): update the app first.`,
			);
		if (migrationChecksum(m.sql) !== checksum)
			throw new BackupError(
				`This backup was made with another ${name}: its tables may not be the same.`,
			);
	}
	const then = migrations.filter((m) =>
		header.migrations.some((b) => b.name === m.name),
	);

	const schema = checkSchemaName(database.schema);
	const replace = async (tx: SqlTx) => {
		await lockMigrations(tx);
		await takeTables(tx, schema);
		await tx.exec(PLAIN_TEXT);
		await before?.(tx);
		// rows come back as they were: no trigger runs, no order between the tables to respect
		await tx.exec("SET LOCAL session_replication_role = replica");

		const kept: { table: Table; rows: Row[] }[] = [];
		for (const table of await tablesOf(tx, schema)) {
			if (!keep.includes(table.name)) continue;
			const all: Row[] = [];
			for await (const some of rowsOf(tx, schema, table)) all.push(...some);
			kept.push({ table, rows: all });
		}

		// out of the schema while it is made again, without a copy
		const aside = ident(`${schema}_in_place`);
		if (inPlace.length) await tx.exec(`CREATE SCHEMA ${aside}`);
		for (const name of inPlace)
			await tx.exec(
				`ALTER TABLE ${ident(schema)}.${ident(name)} SET SCHEMA ${aside}`,
			);

		await tx.exec(`DROP SCHEMA IF EXISTS ${ident(schema)} CASCADE`);
		await applyMigrations(tx, schema, then);
		const made = new Map(
			(await tablesOf(tx, schema)).map((t) => [t.name, t.columns]),
		);
		// a migration may write rows of its own: the backup has them already, as the person left them
		if (made.size)
			await tx.exec(
				`TRUNCATE ${[...made.keys()].map((t) => `${ident(schema)}.${ident(t)}`).join(", ")}`,
			);
		const count: Record<string, number> = {};
		for (const [name, list] of rows) {
			if (keep.includes(name)) continue;
			const byName = new Map(made.get(name)?.map((c) => [c.name, c]));
			const columns = header.tables[name].flatMap((c) => byName.get(c) ?? []);
			if (columns.length !== header.tables[name].length)
				throw new BackupError(
					`The table ${name} of this backup does not match its own migrations.`,
				);
			await insertRows(tx, schema, name, columns, list);
			count[name] = list.length;
		}
		for (const { s, v } of sequences)
			await tx.query(
				`SELECT setval(c.oid, $3::text::bigint) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
				  WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = 'S'`,
				[schema, s, v],
			);
		// the later migrations work on rows, as they did the first time: triggers and checks are back
		await tx.exec("SET LOCAL session_replication_role = origin");
		await applyMigrations(tx, schema, migrations);
		await tx.exec("SET LOCAL session_replication_role = replica");
		for (const { table, rows: list } of kept)
			await insertRows(tx, schema, table.name, table.columns, list);
		for (const name of inPlace)
			await tx.exec(
				`DROP TABLE ${ident(schema)}.${ident(name)};
				 ALTER TABLE ${aside}.${ident(name)} SET SCHEMA ${ident(schema)}`,
			);
		if (inPlace.length) await tx.exec(`DROP SCHEMA ${aside}`);
		await check?.(tx);
		return count;
	};
	for (let tries = 1; ; tries++)
		try {
			return await database.runner.transaction(replace);
		} catch (err) {
			if (!isBusy(err)) throw err;
			if (tries === TRIES)
				throw new BackupError(
					"Someone is using the app without a pause. Nothing has changed: the same command again in a moment.",
				);
			await new Promise((done) => setTimeout(done, 100));
		}
}
