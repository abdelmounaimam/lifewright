// A build check for the app's vite.config.ts: nitro({ modules: [publishedStyles] }).
//
// An app is built twice, for the browser and for the server, and only the browser's files are published.
// Each build names its stylesheet after its content: if the two differ, the page the server sends links to
// a file nobody can fetch, and the page shows bare until the browser's JavaScript adds the right one. It
// happens when Tailwind also reads the browser build's own output, which the server build then finds
// (hence `@source not "../.output"` in each app's stylesheet). Nothing else fails then, so the build
// has to.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { NitroModule } from "nitro/types";

const STYLESHEET = /\/assets\/[\w.-]+\.css/g;
const SERVER_CODE = /\.(?:mjs|js)$/;

/** The stylesheets the built server names that are not among the published files. */
export function missingStyles(serverDir: string, publicDir: string): string[] {
	const named = new Set<string>();
	for (const entry of readdirSync(serverDir, {
		recursive: true,
		withFileTypes: true,
	})) {
		// packages copied next to the server are not the app's code
		if (!entry.isFile() || !SERVER_CODE.test(entry.name)) continue;
		if (entry.parentPath.includes("node_modules")) continue;
		const code = readFileSync(join(entry.parentPath, entry.name), "utf8");
		for (const [path] of code.matchAll(STYLESHEET)) named.add(path);
	}
	return [...named].filter((path) => !existsSync(join(publicDir, path))).sort();
}

/** Fails the production build when the server names a stylesheet that is not published. */
export const publishedStyles: NitroModule = {
	name: "life:published-styles",
	setup(nitro) {
		nitro.hooks.hook("compiled", () => {
			if (nitro.options.dev) return;
			const { serverDir, publicDir } = nitro.options.output;
			const missing = missingStyles(serverDir, publicDir);
			if (missing.length > 0)
				throw new Error(
					`The server links to stylesheets that are not published: ${missing.join(", ")}. The browser build and the server build made different CSS: check what Tailwind reads (@source in the app's stylesheet).`,
				);
		});
	},
};
