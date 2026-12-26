// The door of the person's own computer: /api/backup, /api/computer and /api/knowledge. Closed unless
// BACKUP_TOKEN is set.
// The token is shared with the `lw` command and nobody else: it opens the data of everyone who uses the
// app, so no screen and no assistant ever gets it.

import { createHash, timingSafeEqual } from "node:crypto";

import {
	clientIp,
	createLimiter,
	jsonResponse,
} from "@lifewright/platform/http";

/** The answer to someone who may not come in, null for the holder of the token. */
export type Door = (request: Request) => Response | null;

const digest = (s: string) => createHash("sha256").update(s).digest();

export function createDoor(expected: () => string | undefined): Door {
	const failures = createLimiter({
		name: "wrong computer tokens",
		perKey: 20,
		windowMs: 10 * 60_000,
		globalPerHour: 200,
	});
	return (request) => {
		const token = expected();
		if (!token) return jsonResponse(404, { error: "This is off here." });
		const [, given = ""] =
			/^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "") ?? [];
		// before the count of failures: nobody can lock the owner out
		if (timingSafeEqual(digest(given), digest(token))) return null;
		const from = clientIp(request);
		if (failures.blocked(from))
			return jsonResponse(429, { error: "Too many tries." });
		failures.hit(from);
		return jsonResponse(401, { error: "Wrong token." });
	};
}
