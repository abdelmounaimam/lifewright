// /api/backup: the whole content of the app, given to the person's own computer or replaced by it
// (`pnpm lw backup`, `pnpm lw restore`). door.ts says who may come in.
//
// The rows are one text. The pictures (files.ts) go one by one, under their name, so that neither side ever
// holds them all:
//
//   GET  /api/backup             the rows; those of stored_files say which pictures there are
//   GET  /api/backup?file=<id>   the bytes of one
//   GET  /api/backup?files       the names of those that are here, whole
//   PUT  /api/backup?file=<id>   brings one, before the rows that name it
//   POST /api/backup             the rows, refused when one names a picture that is not here
//   POST /api/backup?earlier     the same, when they are those of an earlier day and not of another place: the
//                                pictures erased since stay on the list, the removed ones have their 30 days

import {
	BackupError,
	type Database,
	type Migration,
	restoreBackup,
	type Schema,
	type SqlTx,
	writeBackup,
} from "@lifewright/platform/db";
import {
	BACKUP_MAX,
	jsonResponse,
	loggable,
	readBody,
	readTextBody,
} from "@lifewright/platform/http";

import type { Door } from "./door";
import { FILE_ID, FILE_MAX, fileId, type StoredBytes, typeOf } from "./files";
import { namedBy } from "./files-sweep";

/** What belongs to a server and its address, not to the person: who is connected, which phone gets
 * notifications. Never in a backup, and a restore leaves it as it is. */
const OF_THE_SERVER = [
	"oauth_clients",
	"oauth_codes",
	"oauth_tokens",
	"push_subscriptions",
];

/** What the pictures are made of: beside the rows, never in them. */
const BYTES = "stored_bytes";

export function createBackup(o: {
	app: string;
	door: Door;
	getDatabase: () => Promise<Pick<Database<Schema>, "runner" | "schema">>;
	bytes: StoredBytes;
	migrations: () => Migration[];
	/** tables of the app that never leave its server either */
	keepHere?: readonly string[];
	/** after a restore: the process forgets what it knew */
	replaced: () => Promise<void>;
}) {
	const keepHere = [...(o.keepHere ?? [])];
	const stays = [...OF_THE_SERVER, ...keepHere];

	/** A row that stays on the server names a picture that the backup may not know: that picture stays too. */
	async function namedByWhatStays(tx: SqlTx, schema: string) {
		if (!keepHere.length) return [];
		return tx.query(
			`SELECT owner, id, type, size, kept_at::text FROM stored_files WHERE id IN (${namedBy(schema, keepHere)})`,
		);
	}
	/** What the app had erased is still to be taken out of every copy, on each computer that makes one, except
	 * what this day brings back. Its Undo starts again too: the day may be months old. */
	async function onAnEarlierDay(tx: SqlTx, erased: object[]) {
		await tx.query(
			`INSERT INTO erased_files (id, erased_at)
			 SELECT id, erased_at FROM json_populate_recordset(NULL::erased_files, $1::text::json) e
			  WHERE NOT EXISTS (SELECT 1 FROM stored_files f WHERE f.id = e.id)
			 ON CONFLICT DO NOTHING`,
			[JSON.stringify(erased)],
		);
		await tx.query(
			"UPDATE stored_files SET unused_since = now() WHERE unused_since IS NOT NULL",
		);
	}
	async function bringBack(tx: SqlTx, files: object[]) {
		if (!files.length) return;
		await tx.query(
			`INSERT INTO stored_files (owner, id, type, size, kept_at)
			 SELECT owner, id, type, size, kept_at
			   FROM json_populate_recordset(NULL::stored_files, $1::text::json) f
			  WHERE EXISTS (SELECT 1 FROM stored_bytes b WHERE b.id = f.id)
			 ON CONFLICT (owner, id) DO UPDATE SET unused_since = NULL`,
			[JSON.stringify(files)],
		);
		await tx.query(
			"DELETE FROM erased_files WHERE id IN (SELECT id FROM stored_files)",
		);
	}

	/** The rows name only pictures that are here, and that are what their name says. */
	async function complete(tx: SqlTx) {
		// a picture at a time in the memory of the database, and none here
		const [{ missing }] = await tx.query<{ missing: number }>(
			`SELECT count(*)::int AS missing FROM (SELECT DISTINCT id, size FROM stored_files) f
			  WHERE NOT EXISTS (SELECT 1 FROM stored_bytes b WHERE b.id = f.id
			    AND octet_length(b.bytes) = f.size AND encode(sha256(b.bytes), 'hex') = f.id)`,
		);
		if (missing)
			throw new BackupError(
				`${missing} pictures that this backup names did not arrive. Nothing has changed.`,
			);
	}

	async function give(request: Request): Promise<Response> {
		const refused = o.door(request);
		if (refused) return refused;
		const asked = new URL(request.url).searchParams;
		if (asked.has("files"))
			return jsonResponse(200, { files: await o.bytes.held() });
		const id = asked.get("file");
		if (id !== null) {
			const body = FILE_ID.test(id) ? await o.bytes.stream(id) : null;
			return body
				? new Response(body, {
						headers: {
							"content-type": "application/octet-stream",
							"cache-control": "private, no-store",
						},
					})
				: jsonResponse(404, { error: `The picture ${id} is not here.` });
		}
		const text = await writeBackup(await o.getDatabase(), {
			app: o.app,
			without: [...stays, BYTES],
			unlessEmpty: ["stored_files", "erased_files"],
		});
		return new Response(text, {
			headers: {
				"content-type": "application/x-ndjson; charset=utf-8",
				"cache-control": "private, no-store",
			},
		});
	}

	async function take(request: Request): Promise<Response> {
		const refused = o.door(request);
		if (refused) return refused;
		const text = await readTextBody(request, BACKUP_MAX);
		if (text === null)
			return jsonResponse(413, { error: "This backup is too big." });
		let rows: Record<string, number>;
		const earlier = new URL(request.url).searchParams.has("earlier");
		let stay: object[] = [];
		let erased: object[] = [];
		try {
			const database = await o.getDatabase();
			rows = await restoreBackup(database, text, {
				app: o.app,
				migrations: o.migrations(),
				keep: stays,
				inPlace: [BYTES],
				before: async (tx) => {
					stay = await namedByWhatStays(tx, database.schema);
					if (earlier)
						erased = await tx.query(
							"SELECT id, erased_at::text FROM erased_files",
						);
				},
				check: async (tx) => {
					await complete(tx);
					await bringBack(tx, stay);
					if (earlier) await onAnEarlierDay(tx, erased);
				},
			});
		} catch (err) {
			if (err instanceof BackupError)
				return jsonResponse(422, { error: err.message });
			console.error("[backup] not restored", loggable(err));
			return jsonResponse(500, {
				error: "This backup could not be restored. Nothing has changed.",
			});
		}
		console.log(
			`[backup] restored ${Object.values(rows).reduce((a, b) => a + b, 0)} rows`,
		);
		// it is done, whatever happens next: a screen may have to be opened again
		await o
			.replaced()
			.catch((err: unknown) => console.error("[backup]", loggable(err)));
		return jsonResponse(200, { rows });
	}

	async function takeFile(request: Request): Promise<Response> {
		const refused = o.door(request);
		if (refused) return refused;
		const id = new URL(request.url).searchParams.get("file") ?? "";
		const bytes = await readBody(request, FILE_MAX);
		if (!bytes) return jsonResponse(413, { error: `${id} is too big.` });
		if (fileId(bytes) !== id || !typeOf(bytes))
			return jsonResponse(422, {
				error: `What arrived is not the picture ${id}: its copy is damaged.`,
			});
		await o.bytes.keep(id, bytes);
		return jsonResponse(200, { id });
	}

	return { give, take, takeFile };
}
