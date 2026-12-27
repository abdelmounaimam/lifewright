// What happens when the server starts. The app's src/server/boot.ts calls it with its server:
//
//   export default boot(server);
//
// The environment is checked (a wrong one stops the start and names the variable), the database opened
// and migrated (a failure is logged, and /api/health answers 503 until a try succeeds), a new build
// announced once, the background jobs started.
//
// And what happens when it stops: the open streams end, the requests in progress get their answer, the
// database is closed. Killed with its database open, PGlite has to repair it at the next start.

import type { Schema } from "@lifewright/platform/db";
import { bootPlugin } from "@lifewright/platform/nitro";
import { definePlugin } from "nitro";

import { BUILD } from "../identity";
import type { AppServer } from "../server/index";

const ANSWERS_WITHIN_MS = 4000;

export const boot = <T extends Schema>(server: AppServer<T>) =>
	definePlugin((nitroApp) => {
		const start = bootPlugin({
			env: { assertValid: server.assertEnv },
			config: server.config,
			access: server.access,
			sessions: server.sessions,
			database: { getDatabase: server.getDatabase, getDb: server.getDb },
			push: {
				enabled: () => Boolean(server.push.vapid()),
				announceBuild: (version, delayMs) =>
					server.push.announceLater(delayMs, () =>
						server.notifications.announce(version),
					),
			},
			version: BUILD.id,
		});
		start(nitroApp);
		const stopBackground = server.startBackground();
		// `vite dev` stops its server its own way
		if (server.config.isDev()) return;

		// by request and not by count: some are answered without having been announced (a malformed path)
		const open = new Set<unknown>();
		nitroApp.hooks.hook("request", (event) => {
			open.add(event);
		});
		nitroApp.hooks.hook("response", (_res, event) => {
			open.delete(event);
		});
		const stop = async () => {
			stopBackground();
			await server.live.endAll();
			const until = Date.now() + ANSWERS_WITHIN_MS;
			// at least one turn: a request may have just arrived
			do await new Promise((done) => setTimeout(done, 50));
			while (open.size > 0 && Date.now() < until);
			await server
				.closeDb()
				.catch((err: unknown) => console.error("[db] close", err));
			process.exit(0);
		};
		process.once("SIGTERM", () => void stop());
		process.once("SIGINT", () => void stop());
	});
