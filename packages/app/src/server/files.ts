// The pictures an app keeps, in its database: the one place that a folder, Docker and the internet all have.
//
//   const { id } = await me.files.put(bytes);          // the id is the sha256 of the bytes
//   <img src={`/api/files/${id}`} />
//
// The app writes the id, as it is, in a row of its own, in the same transaction:
//
//   await me.db.transaction(async (tx) => {
//     const { id } = await me.within(tx).files.put(bytes);
//     await tx.insert(photos).values({ owner: me.owner, file: id });
//   });
//
// That is all: a file that no row of the app names any more goes away 30 days later. To remove a picture,
// remove the row; an Undo within the 30 days finds the file where it was.

import { createHash } from "node:crypto";

import type { Db, Schema } from "@lifewright/platform/db";
import { ts } from "@lifewright/platform/db/schema";
import {
	plainResponse,
	readBody,
	UPLOAD_MAX,
	UserError,
} from "@lifewright/platform/http";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import {
	customType,
	getTableConfig,
	integer,
	type PgSchema,
	primaryKey,
	text,
} from "drizzle-orm/pg-core";

import { namedBy, SKIPPED } from "./files-sweep";

const MB = 1024 * 1024;
/** One file. It is read whole when the app works on it. */
export const FILE_MAX = 10 * MB;
/** All the files of one person, unless the app says otherwise. */
const OWNER_MAX = 2048 * MB;
/** What is sent to a browser is read from the database in parts: many pictures at once, little memory. */
const PART = MB;

const bytea = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

export const fileTables = (schema: PgSchema<string>) => ({
	storedFiles: schema.table(
		"stored_files",
		{
			owner: text("owner").notNull(),
			id: text("id").notNull(),
			type: text("type").$type<FileType>().notNull(),
			size: integer("size").notNull(),
			keptAt: ts("kept_at").notNull().defaultNow(),
			unusedSince: ts("unused_since"),
		},
		(t) => [primaryKey({ columns: [t.owner, t.id] })],
	),
	storedBytes: schema.table("stored_bytes", {
		id: text("id").primaryKey(),
		bytes: bytea("bytes").notNull(),
		arrivedAt: ts("arrived_at").notNull().defaultNow(),
	}),
	erasedFiles: schema.table("erased_files", {
		id: text("id").primaryKey(),
		erasedAt: ts("erased_at").notNull().defaultNow(),
	}),
});
export type FileTables = ReturnType<typeof fileTables>;

/** What a browser shows as a picture and never runs. An SVG is a page: it is not one of them. */
export type FileType = "image/jpeg" | "image/png" | "image/webp" | "image/avif";

/** What the bytes are, whatever the sender says; null when it is none of the types above. */
export function typeOf(bytes: Uint8Array): FileType | null {
	const text = (from: number, to: number) =>
		String.fromCharCode(...bytes.subarray(from, to));
	if (text(0, 3) === "\xff\xd8\xff") return "image/jpeg";
	if (text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
	if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
	if (text(4, 8) === "ftyp" && /^avi[fs]$/.test(text(8, 12)))
		return "image/avif";
	return null;
}

export const FILE_ID = /^[0-9a-f]{64}$/;
export const fileId = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");

/** A file, without its bytes. */
export type KeptFile = {
	id: string;
	type: FileType;
	size: number;
	keptAt: Date;
	/** it goes away 30 days after; null: it is in use */
	unusedSince: Date | null;
};

export type FilesOptions = {
	/**
	 * What is done to a picture that a person sends, before it is kept: turned the right way up, and cleaned of
	 * the place where it was taken. `cleanPicture` of `@lifewright/app/pictures` does it. Without it the app
	 * takes no upload: the photos of a phone say where someone lives.
	 */
	clean?: (bytes: Uint8Array) => Promise<Uint8Array>;
	/** the most one person may keep, in bytes (2 GB) */
	ownerMax?: number;
};

const inWords = (bytes: number) =>
	bytes >= 1024 * MB
		? `${Math.round((bytes / 1024 / MB) * 10) / 10} GB`
		: `${Math.round(bytes / MB)} MB`;
const tooBig = (max: number) =>
	new UserError(
		"invalid",
		`This picture is too big: ${inWords(max)} at most. Send a smaller one.`,
	);

/** The bytes themselves, whoever they belong to: for this file and for the backup, never for an app. */
export function createBytes(
	{ storedBytes }: FileTables,
	getDb: () => Promise<Db<Schema>> | Db<Schema>,
) {
	async function part(id: string, from: number) {
		const [row] = await (
			await getDb()
		)
			.select({
				size: sql<number>`octet_length(${storedBytes.bytes})`,
				bytes: sql<Uint8Array>`substring(${storedBytes.bytes} from ${from + 1}::int for ${PART}::int)`,
			})
			.from(storedBytes)
			.where(eq(storedBytes.id, id));
		return row ?? null;
	}

	return {
		/** Kept once. Written again when they are there: the sweep never takes what is being kept, and a copy
		 * that was damaged is right again. */
		async keep(id: string, bytes: Uint8Array) {
			await (
				await getDb()
			)
				.insert(storedBytes)
				.values({ id, bytes })
				.onConflictDoUpdate({
					target: storedBytes.id,
					set: { bytes: sql`excluded.bytes`, arrivedAt: sql`now()` },
				});
		},

		/** Whole; null: they are not here. */
		async read(id: string): Promise<Uint8Array | null> {
			const [row] = await (
				await getDb()
			)
				.select({ bytes: storedBytes.bytes })
				.from(storedBytes)
				.where(eq(storedBytes.id, id));
			return row ? new Uint8Array(row.bytes) : null;
		},

		/** In parts, each read when the one before has left; null: they are not here. */
		async stream(id: string): Promise<ReadableStream<Uint8Array> | null> {
			let next = await part(id, 0);
			if (!next) return null;
			let sent = 0;
			return new ReadableStream<Uint8Array>(
				{
					async pull(to) {
						if (!next) throw new Error(`the file ${id} went away`);
						to.enqueue(new Uint8Array(next.bytes));
						sent += next.bytes.byteLength;
						if (sent >= next.size) to.close();
						else next = await part(id, sent);
					},
				},
				{ highWaterMark: 0 },
			);
		},

		/** Those that are here and are what their name says: all are read, by the database alone. */
		async held(): Promise<string[]> {
			const all = await (
				await getDb()
			)
				.select({ id: storedBytes.id })
				.from(storedBytes)
				.where(
					sql`encode(sha256(${storedBytes.bytes}), 'hex') = ${storedBytes.id}`,
				);
			return all.map(({ id }) => id);
		},
	};
}
export type StoredBytes = ReturnType<typeof createBytes>;

/** Whether a row of the app holds this id now, whoever it belongs to. */
async function isNamed(
	tx: Db<Schema>,
	{ storedFiles }: FileTables,
	id: string,
) {
	const schema = getTableConfig(storedFiles).schema ?? "";
	await tx.execute(sql`SET LOCAL bytea_output = 'hex'`);
	const found = await tx
		.select({ name: sql<string>`c.relname` })
		.from(sql`pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace`)
		.where(
			sql`n.nspname = ${schema} AND c.relkind IN ('r', 'p', 'f') AND c.relname NOT IN ${SKIPPED}`,
		);
	const names = found.map(({ name }) => name);
	const [row] = await tx
		.select({ id: storedFiles.id })
		.from(storedFiles)
		.where(
			and(
				eq(storedFiles.id, id),
				sql`${storedFiles.id} IN (${sql.raw(namedBy(schema, names))})`,
			),
		)
		.limit(1);
	return Boolean(row);
}

/** Gives `me.files`, for a person and a database or a transaction. */
export function createFiles(
	tables: FileTables,
	{ clean, ownerMax = OWNER_MAX }: FilesOptions = {},
) {
	const { storedFiles: files, storedBytes, erasedFiles: erased } = tables;
	return (db: Db<Schema>, owner: string) => {
		const content = createBytes(tables, () => db);
		const missing = (id: string) =>
			new Error(`the bytes of the file ${id} are missing`);
		const mine = (id: string) => and(eq(files.owner, owner), eq(files.id, id));
		const shown = {
			id: files.id,
			type: files.type,
			size: files.size,
			keptAt: files.keptAt,
			unusedSince: files.unusedSince,
		};

		async function find(id: string): Promise<KeptFile | null> {
			const [file] = await db.select(shown).from(files).where(mine(id));
			return file ?? null;
		}

		return {
			/**
			 * Keeps a picture and gives its id. The same bytes twice are one file. A UserError when it is not a
			 * picture, or when the person has no room left.
			 */
			async put(bytes: Uint8Array): Promise<KeptFile> {
				const type = typeOf(bytes);
				if (!type)
					throw new UserError(
						"invalid",
						"This is not a picture that can be kept: JPEG, PNG, WebP or AVIF.",
					);
				const size = bytes.byteLength;
				if (size > FILE_MAX) throw tooBig(FILE_MAX);
				const id = fileId(bytes);
				return db.transaction(async (tx) => {
					// one at a time for a person: each sees the room that the one before took
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtextextended(${`files:${owner}`}, 0))`,
					);
					const [{ used }] = await tx
						.select({
							used: sql<number>`coalesce(sum(${files.size}), 0)::float8`,
						})
						.from(files)
						.where(
							and(
								eq(files.owner, owner),
								isNull(files.unusedSince),
								ne(files.id, id),
							),
						);
					if (used + size > ownerMax)
						throw new UserError(
							"conflict",
							`No room left: your pictures take ${inWords(used)}, and ${inWords(ownerMax)} is the most. Remove some first.`,
						);
					await createBytes(tables, () => tx).keep(id, bytes);
					await tx.delete(erased).where(eq(erased.id, id));
					const [file] = await tx
						.insert(files)
						.values({ owner, id, type, size })
						.onConflictDoUpdate({
							target: [files.owner, files.id],
							set: { unusedSince: null },
						})
						.returning(shown);
					return file;
				});
			},

			/** A file with its bytes, or null: no such file for this person. */
			async read(
				id: string,
			): Promise<(KeptFile & { bytes: Uint8Array }) | null> {
				const file = await find(id);
				if (!file) return null;
				const bytes = await content.read(id);
				if (!bytes) throw missing(id);
				return { ...file, bytes };
			},

			/** A file without its bytes, or null. */
			find,

			/** Every file of this person, the last kept first, without the bytes. */
			list: (): Promise<KeptFile[]> =>
				db
					.select(shown)
					.from(files)
					.where(eq(files.owner, owner))
					.orderBy(desc(files.keptAt), files.id),

			/**
			 * Lets a file go now instead of when the frame notices that nothing names it: its room is free at once.
			 * It can still be read for 30 days, and stays when a row names it again. False: no such file.
			 */
			async remove(id: string): Promise<boolean> {
				const gone = await db
					.update(files)
					.set({ unusedSince: sql`coalesce(${files.unusedSince}, now())` })
					.where(mine(id))
					.returning({ id: files.id });
				return gone.length > 0;
			},

			/**
			 * Erases a picture now and for good: no 30 days, no Undo. For someone who wants a photo of themselves
			 * gone; remove the rows that name it in the same transaction. When someone else keeps the same picture,
			 * theirs stays; when they had removed it too, their 30 days end. False: no such file. What is left elsewhere: packages/app/AGENTS.md, "Pictures".
			 */
			erase: (id: string): Promise<boolean> =>
				db.transaction(async (tx) => {
					// someone may be keeping the same bytes: their row is waited for, and seen by what follows
					await tx
						.select({ id: storedBytes.id })
						.from(storedBytes)
						.where(eq(storedBytes.id, id))
						.for("update");
					const gone = await tx
						.delete(files)
						.where(mine(id))
						.returning({ id: files.id });
					if (!gone.length) return false;
					const others = await tx
						.select({ unusedSince: files.unusedSince })
						.from(files)
						.where(eq(files.id, id));
					// someone who let it go does not keep it, unless a row names it since (an Undo)
					if (others.some((o) => !o.unusedSince)) return true;
					if (others.length && (await isNamed(tx, tables, id))) return true;
					await tx.delete(files).where(eq(files.id, id));
					await tx.delete(storedBytes).where(eq(storedBytes.id, id));
					await tx.insert(erased).values({ id }).onConflictDoNothing();
					return true;
				}),

			/**
			 * The picture that a request carries as its body, read up to the limit and cleaned, ready for `put`. For
			 * a route of the app that takes a picture with something else; alone, POST /api/files does it.
			 */
			async receive(request: Request): Promise<Uint8Array> {
				if (!clean)
					throw new Error(
						"[files] this app takes no picture: say how one is cleaned, files: { clean: cleanPicture } in createAppServer",
					);
				const bytes = await readBody(request, UPLOAD_MAX);
				if (!bytes) throw tooBig(UPLOAD_MAX);
				if (!typeOf(bytes))
					throw new UserError(
						"invalid",
						"This is not a picture that can be read. Send it as JPEG, PNG or WebP.",
					);
				return clean(bytes);
			},

			/**
			 * The answer to a GET or a HEAD of one file of this person. The frame's route gives it to them alone. To
			 * show one to someone else (a public link), a route of the app decides, then answers with this for
			 * the owner: `(await server.as(link.owner)).files.give(request, link.file)`.
			 */
			async give(request: Request, id: string): Promise<Response> {
				const file = FILE_ID.test(id) ? await find(id) : null;
				if (!file) return plainResponse(404, "No such picture.");
				const headers = {
					"content-type": file.type,
					"content-length": String(file.size),
					"x-content-type-options": "nosniff",
					// opened by itself in a tab, it can do nothing
					"content-security-policy": "default-src 'none'; sandbox",
					// a browser keeps no copy: Back shows what it kept without asking, to the next person on this
					// device, and after an erase
					"cache-control": "private, no-store",
				};
				if (request.method === "HEAD") return new Response(null, { headers });
				const body = await content.stream(id);
				if (!body) throw missing(id);
				return new Response(body, { headers });
			},
		};
	};
}
export type Files = ReturnType<ReturnType<typeof createFiles>>;
