// Published views: how one app shares a piece of its data with another on the same database, without
// either importing the other or naming the other's tables in its code.
//
// The publishing app creates a read-only SQL view in its OWN schema by one of its numbered migrations
// (safe on a database where it lives alone: the view only reads the app's own tables) and declares the
// view's shape with defineView; its db test proves the view matches the declaration
// (publishedViewProblems of @lifewright/platform/testing). A reading app declares the columns it needs from
// that view with defineView too (its own copy of the contract: apps never import each other) and reads
// it with readPublishedView: one owner's rows, typed and checked by zod, in a READ ONLY transaction.
// When the view does not exist in the database the reader is connected to (each app on its own
// database), the answer is { available: false } and the reader keeps its own
// behaviour.
//
// Every published view has an owner column (text, the access label): a reader only ever asks for one
// owner's rows, the owner of its own session.

import { z } from "zod";

import { checkSchemaName, ident, type SqlRunner } from "./migrate";

/** The column types a published view may expose (what both drivers return as plain JS values). */
export type ViewColumnType =
	| "text"
	| "double precision"
	| "integer"
	| "boolean"
	| "timestamp with time zone";

const NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** A published view: where it is, its columns (zod, for the rows) and their SQL types. */
export type PublishedView<S extends z.ZodRawShape> = {
	/** the publishing app's Postgres schema */
	schema: string;
	/** the view's name in that schema */
	name: string;
	/** each column and what its value must be (zod) */
	columns: S;
	/** each column's SQL type, as information_schema names it */
	types: { [K in keyof S]: ViewColumnType };
	/** the column that holds the owner (default "owner") */
	ownerColumn: string;
	/** the row parser */
	row: z.ZodObject<S>;
};

/** The rows of a published view, as a reader gets them. */
export type ViewRow<V> =
	V extends PublishedView<infer S> ? z.infer<z.ZodObject<S>> : never;

/**
 * Declares a published view (the publisher: what its migration creates; a reader: the columns it
 * reads, a subset is fine). Names are checked: lowercase letters, digits and underscores.
 */
export function defineView<S extends z.ZodRawShape>(o: {
	schema: string;
	name: string;
	columns: S;
	types: { [K in keyof S]: ViewColumnType };
	ownerColumn?: string;
}): PublishedView<S> {
	checkSchemaName(o.schema);
	const ownerColumn = o.ownerColumn ?? "owner";
	for (const n of [o.name, ...Object.keys(o.columns)])
		if (!NAME.test(n))
			throw new Error(
				`[db] published view ${o.schema}.${o.name}: "${n}" is not a plain lowercase name`,
			);
	if (!(ownerColumn in o.columns))
		throw new Error(
			`[db] published view ${o.schema}.${o.name}: declare its owner column "${ownerColumn}"`,
		);
	if (o.types[ownerColumn] !== "text")
		throw new Error(
			`[db] published view ${o.schema}.${o.name}: its owner column "${ownerColumn}" must be text`,
		);
	return {
		schema: o.schema,
		name: o.name,
		columns: o.columns,
		types: o.types,
		ownerColumn,
		row: z.object(o.columns),
	};
}

export type ReadViewOptions<S extends z.ZodRawShape> = {
	/** whose rows: the owner of the reader's session, never a value from the client */
	owner: string;
	/** rows where `column` is between `from` and `to`, both included (days are YYYY-MM-DD text) */
	range?: { column: keyof S & string; from?: string; to?: string };
	/** sorted by this column, ascending */
	orderBy?: keyof S & string;
};

export type ViewRead<Row> =
	| { available: false }
	| { available: true; rows: Row[] };

/**
 * One owner's rows of a published view, or { available: false } when the view is not in this
 * database. Runs in a READ ONLY transaction: nothing can be written through it. Throws when the view
 * exists but lacks a declared column, or a row does not match the declaration: the contract broke,
 * which a reader should log rather than hide.
 */
export async function readPublishedView<S extends z.ZodRawShape>(
	database: { runner: SqlRunner },
	view: PublishedView<S>,
	opts: ReadViewOptions<S>,
): Promise<ViewRead<z.infer<z.ZodObject<S>>>> {
	const columns = Object.keys(view.columns);
	for (const c of [opts.range?.column, opts.orderBy])
		if (c !== undefined && !columns.includes(c))
			throw new Error(
				`[db] published view ${view.schema}.${view.name}: "${c}" is not a declared column`,
			);
	const where = `${ident(view.schema)}.${ident(view.name)}`;
	const raw = await database.runner.transaction(async (tx) => {
		await tx.exec("SET TRANSACTION READ ONLY");
		const found = await tx.query<{ attname: string }>(
			`SELECT a.attname FROM pg_class c
			 JOIN pg_namespace n ON n.oid = c.relnamespace
			 JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
			 WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('v', 'm')`,
			[view.schema, view.name],
		);
		if (found.length === 0) return null;
		const has = new Set(found.map((r) => r.attname));
		const missing = columns.filter((c) => !has.has(c));
		if (missing.length)
			throw new Error(
				`[db] published view ${view.schema}.${view.name} has no column ${missing.join(", ")}: the publisher changed its contract`,
			);
		const params: unknown[] = [opts.owner];
		const conditions = [`${ident(view.ownerColumn)} = $1`];
		if (opts.range?.from !== undefined) {
			params.push(opts.range.from);
			conditions.push(`${ident(opts.range.column)} >= $${params.length}`);
		}
		if (opts.range?.to !== undefined) {
			params.push(opts.range.to);
			conditions.push(`${ident(opts.range.column)} <= $${params.length}`);
		}
		return tx.query<Record<string, unknown>>(
			`SELECT ${columns.map(ident).join(", ")} FROM ${where} WHERE ${conditions.join(" AND ")}${
				opts.orderBy ? ` ORDER BY ${ident(opts.orderBy)}` : ""
			}`,
			params,
		);
	});
	if (raw === null) return { available: false };
	const rows: z.infer<z.ZodObject<S>>[] = [];
	for (const r of raw) {
		const parsed = view.row.safeParse(r);
		if (!parsed.success)
			throw new Error(
				`[db] a row of the published view ${view.schema}.${view.name} does not match its declaration: ${parsed.error.issues
					.map((i) => `${i.path.join(".")}: ${i.message}`)
					.join("; ")}`,
			);
		rows.push(parsed.data);
	}
	return { available: true, rows };
}
