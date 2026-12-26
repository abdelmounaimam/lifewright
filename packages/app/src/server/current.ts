// The app's server, as the frame's own routes, middleware and plugins reach it. One process runs one
// app: createAppServer puts it here. The route files of an app can then name a handler and nothing
// else, and no file that also goes to the browser ever has to import the app's server.
//
// It is kept on globalThis because the server is bundled in two parts (Nitro's plugins, and the pages)
// that each load their own copy of this module.

import type { AppServer } from "./index";

const G = globalThis as typeof globalThis & {
	__lifewrightServer?: AppServer;
};

export function setCurrentServer(server: AppServer) {
	G.__lifewrightServer = server;
}

export function currentServer(): AppServer {
	if (!G.__lifewrightServer)
		throw new Error(
			"No app server yet: src/server/boot.ts must import the file that calls createAppServer.",
		);
	return G.__lifewrightServer;
}
