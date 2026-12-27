// The build the app runs, and the rules to tell when the server has a newer one. Pure: the browser
// side (checks, the service worker, the reload) lives in app-update.ts.

import { formatMoment } from "./dates";

/** One build of the app: baked into the client and the server at build time (see vite.config.ts). */
export type Build = {
	/** unique per build: the build time in base 36, plus the git commit when known */
	id: string;
	/** build time, epoch ms */
	builtAt: number;
	/** short git commit, when the build knew it */
	sha?: string;
};

/** A build as the server sent it, checked: anything else is ignored. */
export function isBuild(x: unknown): x is Build {
	if (!x || typeof x !== "object") return false;
	const b = x as Record<string, unknown>;
	return (
		typeof b.id === "string" &&
		b.id.length > 0 &&
		typeof b.builtAt === "number" &&
		Number.isFinite(b.builtAt) &&
		(b.sha === undefined || typeof b.sha === "string")
	);
}

/**
 * The server runs another build than this page: an update. Any other build counts, older ones too:
 * the server only ever serves the build deployed last (a rollback is an update as well).
 */
export function isUpdate(local: Build, remote: unknown): remote is Build {
	return isBuild(remote) && remote.id !== local.id;
}

/** Time for another check: `gap` ms since the last one, or the clock went back. */
export function due(last: number, now: number, gap: number) {
	return now - last >= gap || now < last;
}

/** When the build was made, in the person's format: "19 Nov, 10:32"; the year only when it is not this one. */
export function buildLabel(
	b: Build,
	who: { locale: string; timeZone: string },
	now = new Date(),
) {
	const at = new Date(b.builtAt);
	return formatMoment(at, who, {
		day: "numeric",
		month: "short",
		year: at.getFullYear() === now.getFullYear() ? undefined : "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}
