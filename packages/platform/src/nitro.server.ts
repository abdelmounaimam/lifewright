// The Nitro plugins and middleware of an app, as factories: each app keeps one small file per plugin
// (vite.config.ts names files), which only calls the factory with what its platform.server.ts built.
//
//   // src/server/cache.plugin.ts
//   export default cachePlugin();

import { defineHandler, definePlugin } from "nitro";

import type { PlatformAccess } from "./access.server";
import type { PlatformConfig } from "./config.server";
import { DatabaseInUse, type Db, type Schema } from "./db/client.server";
import { purgeUnknownOwners } from "./db/purge.server";
import { EnvError } from "./env.server";
import { cacheControlFor } from "./http/cache";

/**
 * Static assets are served before any route or middleware runs, and an error page is built after
 * them: the `response` hook is the one place that sees every response. It adds the security headers a
 * response does not carry yet; a page already has them, with its own nonce, from the request
 * middleware of the app's src/start.ts.
 */
export const securityPlugin = (headers: () => Record<string, string>) =>
	definePlugin((nitroApp) => {
		const entries = Object.entries(headers());
		nitroApp.hooks.hook("response", (res) => {
			for (const [name, value] of entries) {
				try {
					if (!res.headers.has(name)) res.headers.set(name, value);
				} catch {
					// immutable headers (a redirect built by Response.redirect): nothing to add
				}
			}
		});
	});

/** The cache rules of http/cache.ts on every response that carries no Cache-Control. */
export const cachePlugin = () =>
	definePlugin((nitroApp) => {
		nitroApp.hooks.hook("response", (res, event) => {
			try {
				if (res.headers.has("cache-control")) return;
				const value = cacheControlFor(
					new URL(event.req.url).pathname,
					res.headers.get("content-type"),
				);
				if (value) res.headers.set("cache-control", value);
			} catch {
				// immutable headers (a redirect built by Response.redirect): nothing to add
			}
		});
	});

/**
 * A Nitro middleware on every path (it lets anything outside /_serverFn/ through at once): it runs
 * before the route that hands requests to TanStack Start, so a server function call without a session,
 * or to a path that names no function, gets a plain answer instead of a 500 and a stack in the log.
 * Returning nothing lets the request go on. `guard` is the gate's serverFnGuard.
 */
export const serverFnMiddleware = (
	guard: (request: Request) => Response | null | Promise<Response | null>,
) => defineHandler(async (event) => (await guard(event.req)) ?? undefined);

/**
 * At server start: check the environment (an EnvError naming every variable that is wrong, never its
 * value), warn about weak production codes, open the database and apply pending migrations (a failure
 * is logged, and /api/health answers 503 until the next try succeeds), run the owner purge when
 * PURGE_UNKNOWN_OWNERS=1 asks for it, and announce this build to the devices that want app updates
 * (once, after PUSH_ANNOUNCE_DELAY_MS: a real build only, never under `vite dev`).
 */
export function bootPlugin<S extends Schema>(o: {
	env: { assertValid(): void };
	config: PlatformConfig;
	access: Pick<PlatformAccess, "warnWeakAccessCodes" | "labelList">;
	/** reads who was signed out, once the database is there (sessions.server.ts) */
	sessions?: { ready(): Promise<unknown> };
	database: {
		/** the app's database, with its Postgres schema (the purge stays inside it) */
		getDatabase: () => Promise<{ kind: string; schema: string }>;
		getDb: () => Promise<Db<S>>;
	};
	/** the app's notifications, when it has them */
	push?: {
		/** whether the server can send (VAPID keys set) */
		enabled(): boolean;
		announceBuild(version: string, delayMs: number): unknown;
	};
	/** this build's version (src/version.ts) */
	version?: string;
}) {
	return definePlugin(() => {
		try {
			o.env.assertValid();
		} catch (err) {
			if (!(err instanceof EnvError) || !o.config.isBuilt()) throw err;
			// whoever started it by hand reads the sentence, not where in the code it was written
			console.error(
				[
					"The app does not start:",
					...err.problems.map((p) => `  ${p}`),
					"pnpm lw start gives an app all it needs. Started by hand, it needs them from you.",
				].join("\n"),
			);
			process.exit(1);
		}
		o.access.warnWeakAccessCodes();
		const { getDatabase, getDb } = o.database;
		getDatabase().then(
			(d) => {
				console.log(`[db] ready (${d.kind})`);
				o.sessions
					?.ready()
					.catch((err) => console.error("[access] not ready", err));
			},
			(err) => {
				console.error(
					"[db] not ready",
					err instanceof Error ? err.message : err,
				);
				// two servers on one database folder lose rows: this one goes away
				if (err instanceof DatabaseInUse) process.exit(1);
			},
		);
		if (o.config.env("PURGE_UNKNOWN_OWNERS"))
			getDatabase()
				.then((d) => purgeUnknownOwners(getDb, o.access.labelList(), d.schema))
				.catch((e) => console.error("[maintenance] purge failed", e));
		if (!o.push?.enabled()) return;
		console.log("[push] notifications on");
		// vite dev restarts on every change: only a real build is news
		if (!o.config.isDev() && o.version !== undefined)
			o.push.announceBuild(o.version, o.config.env("PUSH_ANNOUNCE_DELAY_MS"));
	});
}
