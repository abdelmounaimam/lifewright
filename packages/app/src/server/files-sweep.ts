// Once a day: the files that nothing names any more go away, 30 days after the frame saw it.
//
// An app declares nothing. An id is 64 characters that nothing else looks like, so every row of the app is
// read, whatever its columns are: a file is in use as long as one row holds its id, in capitals or not, alone
// or in the middle of something. A row that is marked removed still counts. A list that an app had to keep
// right would one day delete a photo in use. A table that cannot be read stops the whole of it: nothing goes.

import { type Database, isBusy, type Schema } from "@lifewright/platform/db";

/** An Undo, a row brought back, a mistake seen on the next visit: all of it finds the picture. */
export const UNUSED_DAYS = 30;
/** Bytes that arrived for a restore wait for their rows, even when it is cut and done again. */
const ARRIVING_DAYS = 1;
/** By then every computer that saves the app has made a backup, and let go of what was erased. */
const ERASED_DAYS = 90;

/** Tables of the frame that never name a file: large, or none of the app's business. */
export const SKIPPED = [
	"_migrations",
	"stored_files",
	"stored_bytes",
	"erased_files",
	"knowledge_packs",
	"oauth_clients",
	"oauth_codes",
	"oauth_tokens",
	"push_subscriptions",
];

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** SQL: the ids of the files of `schema` that a row of these tables holds. */
export function namedBy(schema: string, tables: string[]): string {
	// (r.*) is the row, even when a column is named r. Something written in hex may touch the id, or hold it
	const hex = tables.map(
		(name) =>
			`SELECT f.m[1] AS run FROM ${quoted(schema)}.${quoted(name)} AS r,
			   regexp_matches(lower((r.*)::text), '[0-9a-f]{64,}', 'g') AS f(m)`,
	);
	// joined and not looked up: many files and many such rows would be compared one by one
	return `WITH hex AS MATERIALIZED (${["SELECT NULL AS run", ...hex].join(" UNION ALL ")})
		SELECT s.id FROM ${quoted(schema)}.stored_files s JOIN hex ON run = s.id
		UNION
		SELECT s.id FROM ${quoted(schema)}.stored_files s
		  JOIN (SELECT run FROM hex WHERE length(run) > 64) long ON strpos(run, s.id) > 0`;
}

/** Returns how many files went away. */
export async function sweepFiles(
	database: Pick<Database<Schema>, "runner" | "schema" | "vacuum">,
	now = new Date(),
): Promise<number> {
	const schema = quoted(database.schema);
	const daysAgo = (days: number) =>
		new Date(now.getTime() - days * 86_400_000).toISOString();
	const work = database.runner.transaction(async (tx) => {
		// Nobody keeps a picture meanwhile. The sweep is the one that gives up when someone is at work, long
		// before Postgres sees a deadlock and picks who loses. A row that it may not see is an error
		await tx.exec(
			`SET LOCAL lock_timeout = '300ms'; SET LOCAL row_security = off; SET LOCAL bytea_output = 'hex';
			 LOCK TABLE ${schema}.stored_bytes, ${schema}.stored_files, ${schema}.erased_files IN EXCLUSIVE MODE`,
		);
		await tx.query(
			`DELETE FROM ${schema}.erased_files WHERE erased_at < $1::text::timestamptz`,
			[daysAgo(ERASED_DAYS)],
		);
		// no room taken: never a picture, or none since the last time
		const [{ some }] = await tx.query<{ some: boolean }>(
			`SELECT pg_relation_size('${schema}.stored_bytes') > 0 AS some`,
		);
		if (!some) return null;
		const tables = (
			await tx.query<{ name: string }>(
				`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
				  WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'f') AND c.relname <> ALL ($2::text[])`,
				[database.schema, SKIPPED],
			)
		).map(({ name }) => name);
		// an Undo that is being written is waited for, and none starts until those files are gone
		const [{ due }] = await tx.query<{ due: boolean }>(
			`SELECT EXISTS (SELECT 1 FROM ${schema}.stored_files WHERE unused_since < $1::text::timestamptz) AS due`,
			[daysAgo(UNUSED_DAYS)],
		);
		if (due && tables.length)
			await tx.exec(
				`LOCK TABLE ${tables.map((t) => `${schema}.${quoted(t)}`).join(", ")} IN SHARE MODE`,
			);
		await tx.query(
			`WITH named AS MATERIALIZED (${namedBy(database.schema, tables)}),
			 seen AS (SELECT owner, id, id IN (SELECT id FROM named) AS used FROM ${schema}.stored_files)
			 UPDATE ${schema}.stored_files f
			    SET unused_since = CASE WHEN seen.used THEN NULL ELSE $1::text::timestamptz END
			   FROM seen
			  WHERE seen.owner = f.owner AND seen.id = f.id AND seen.used = (f.unused_since IS NOT NULL)`,
			[now.toISOString()],
		);
		const gone = await tx.query(
			`DELETE FROM ${schema}.stored_files WHERE unused_since < $1::text::timestamptz RETURNING 1`,
			[daysAgo(UNUSED_DAYS)],
		);
		await tx.query(
			`DELETE FROM ${schema}.stored_bytes b WHERE arrived_at < $1::text::timestamptz
			    AND NOT EXISTS (SELECT 1 FROM ${schema}.stored_files f WHERE f.id = b.id)`,
			[daysAgo(ARRIVING_DAYS)],
		);
		return gone.length;
	});
	const files = await work.catch((err: unknown) => {
		if (!isBusy(err)) throw err;
		console.log("[files] someone is at work: the next time");
		return null;
	});
	if (files === null) return 0;
	// PGlite never does it by itself: the next pictures take the room of those that went away or were erased.
	// Here and not when one is erased: PGlite answers nobody meanwhile. It reads only what changed since.
	await database.vacuum("stored_bytes");
	if (files) console.log(`[files] ${files} that nothing named went away`);
	return files;
}
