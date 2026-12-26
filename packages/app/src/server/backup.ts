// /api/backup: the whole content of the app, given or replaced. Closed unless BACKUP_TOKEN is set. The
// token belongs to the person's own computer (`pnpm lw backup`, `pnpm lw restore`): it opens the data of
// everyone who uses the app, so no screen and no assistant ever gets it.

import { createHash, timingSafeEqual } from "node:crypto";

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
	clientIp,
	createLimiter,
	jsonResponse,
	loggable,
	readTextBody,
} from "@lifewright/platform/http";

/** What belongs to a server and its address, not to the person: who is connected, which phone gets
 * notifications. Never in a backup, and a restore leaves it as it is. */
const OF_THE_SERVER = [
	"oauth_clients",
	"oauth_codes",
	"oauth_tokens",
	"push_subscriptions",
];

const digest = (s: string) => createHash("sha256").update(s).digest();

export function createBackup(o: {
	app: string;
	token: () => string | undefined;
	getDatabase: () => Promise<Pick<Database<Schema>, "runner" | "schema">>;
	migrations: () => Migration[];
	/** after a restore: the process forgets what it knew */
	replaced: () => Promise<void>;
}) {
	const failures = createLimiter({
		name: "backup",
		perKey: 20,
		windowMs: 10 * 60_000,
		globalPerHour: 200,
	});

	/** The answer to someone who may not come in, null for the holder of the token. */
	function refusal(request: Request): Response | null {
		const token = o.token();
		if (!token) return jsonResponse(404, { error: "Backups are off here." });
		const [, given = ""] =
			/^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "") ?? [];
		// before the count of failures: nobody can lock the owner out
		if (timingSafeEqual(digest(given), digest(token))) return null;
		const from = clientIp(request);
		if (failures.blocked(from))
			return jsonResponse(429, { error: "Too many tries." });
		failures.hit(from);
		return jsonResponse(401, { error: "Wrong token." });
	}

	async function give(request: Request): Promise<Response> {
		const refused = refusal(request);
		if (refused) return refused;
		const text = await writeBackup(await o.getDatabase(), {
			app: o.app,
			without: OF_THE_SERVER,
		});
		return new Response(text, {
			headers: {
				"content-type": "application/x-ndjson; charset=utf-8",
				"cache-control": "private, no-store",
			},
		});
	}

	async function take(request: Request): Promise<Response> {
		const refused = refusal(request);
		if (refused) return refused;
		const text = await readTextBody(request, BACKUP_MAX);
		if (text === null)
			return jsonResponse(413, { error: "This backup is too big." });
		let rows: Record<string, number>;
		try {
			rows = await restoreBackup(await o.getDatabase(), text, {
				app: o.app,
				migrations: o.migrations(),
				keep: OF_THE_SERVER,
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
