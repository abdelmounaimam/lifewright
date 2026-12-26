// /api/backup: the whole content of the app, given to the person's own computer or replaced by it
// (`pnpm lw backup`, `pnpm lw restore`). door.ts says who may come in.

import {
	BackupError,
	type Database,
	type Migration,
	restoreBackup,
	type Schema,
	writeBackup,
} from "@lifewright/platform/db";
import {
	BACKUP_MAX,
	jsonResponse,
	loggable,
	readTextBody,
} from "@lifewright/platform/http";

import type { Door } from "./door";

/** What belongs to a server and its address, not to the person: who is connected, which phone gets
 * notifications. Never in a backup, and a restore leaves it as it is. */
const OF_THE_SERVER = [
	"oauth_clients",
	"oauth_codes",
	"oauth_tokens",
	"push_subscriptions",
];

export function createBackup(o: {
	app: string;
	door: Door;
	getDatabase: () => Promise<Pick<Database<Schema>, "runner" | "schema">>;
	migrations: () => Migration[];
	/** tables of the app that never leave its server either */
	keepHere?: readonly string[];
	/** after a restore: the process forgets what it knew */
	replaced: () => Promise<void>;
}) {
	const stays = [...OF_THE_SERVER, ...(o.keepHere ?? [])];

	async function give(request: Request): Promise<Response> {
		const refused = o.door(request);
		if (refused) return refused;
		const text = await writeBackup(await o.getDatabase(), {
			app: o.app,
			without: stays,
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
		try {
			rows = await restoreBackup(await o.getDatabase(), text, {
				app: o.app,
				migrations: o.migrations(),
				keep: stays,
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

	return { give, take };
}
