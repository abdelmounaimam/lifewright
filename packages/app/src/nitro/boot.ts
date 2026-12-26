// What happens when the server starts. The app's src/server/boot.ts calls it with its server:
//
//   export default boot(server);
//
// The environment is checked (a wrong one stops the start and names the variable), the database opened
// and migrated (a failure is logged, and /api/health answers 503 until a try succeeds), a new build
// announced once, the background jobs started.

import type { Schema } from "@lifewright/platform/db";
import { bootPlugin } from "@lifewright/platform/nitro";
import { definePlugin } from "nitro";

import { BUILD } from "../identity";
import type { AppServer } from "../server/index";

export const boot = <T extends Schema>(server: AppServer<T>) =>
	definePlugin((nitroApp) => {
		const start = bootPlugin({
			env: { assertValid: server.assertEnv },
			config: server.config,
			access: server.access,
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
		server.startBackground();
	});
