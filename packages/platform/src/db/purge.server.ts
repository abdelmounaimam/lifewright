// One-off maintenance, opt-in only: PURGE_UNKNOWN_OWNERS=1 deletes the rows of every owner that is no
// longer a valid label (in neither ACCESS_CODES nor, with Google sign-in on, GOOGLE_ACCOUNTS), in every
// table of the app's schema with an `owner` column. Only the app's schema: on a database shared by
// several apps, the others' tables are never touched. Never automatic: removing a code for a moment
// must not erase anyone's history.
// Remove the variable after the run. The boot plugin (nitro.server.ts) calls it.

import { sql } from "drizzle-orm";

import type { Db, Schema } from "./client.server";

/** Deletes the rows of every owner not in `keep`, in the tables of `schema`; does nothing when `keep` is empty. */
export async function purgeUnknownOwners<S extends Schema>(
	getDb: () => Promise<Db<S>>,
	keep: string[],
	schema: string,
) {
	if (keep.length === 0) return;
	const db = await getDb();
	const tables = (await db.execute(
		// tables only: a published view of the schema (published.server.ts) holds no rows of its own
		sql`select c.table_name from information_schema.columns c
			join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
			where c.column_name = 'owner' and c.table_schema = ${schema} and t.table_type = 'BASE TABLE' order by 1`,
	)) as unknown as
		| { table_name: string }[]
		| { rows: { table_name: string }[] };
	const rows = Array.isArray(tables) ? tables : tables.rows;
	for (const { table_name } of rows) {
		await db.execute(
			sql`delete from ${sql.identifier(schema)}.${sql.identifier(table_name)} where owner not in (${sql.join(
				keep.map((k) => sql`${k}`),
				sql`, `,
			)})`,
		);
	}
	console.log(
		`[maintenance] kept owners ${keep.join(", ")} in ${rows.length} tables of ${schema}`,
	);
}
