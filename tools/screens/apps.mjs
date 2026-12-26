// Finds the apps of the workspace for the tools: the folders of apps/, extensions/ and templates/ that
// have a package.json, the same rule as the root vite.config.ts. Nothing to register: a new app is
// covered from its first file. A copy with no app at all is a normal case, the list is then empty.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** The root of the workspace. */
export const ROOT = path.resolve(import.meta.dirname, "..", "..");

const FOLDERS = ["apps", "extensions", "templates"];

/** What a tool shows an app in when the app names no zone. */
export const DEFAULT_TIMEZONE = "UTC";

/**
 * Every app, in folder order.
 * @param {string} [root]
 * @returns {{ name: string, path: string, dir: string }[]} the folder's name, its path from the root
 * ("apps/food") and its absolute path
 */
export function findApps(root = ROOT) {
	return FOLDERS.flatMap((folder) => {
		const parent = path.join(root, folder);
		if (!existsSync(parent)) return [];
		return readdirSync(parent, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => ({
				name: entry.name,
				path: `${folder}/${entry.name}`,
				dir: path.join(parent, entry.name),
			}))
			.filter((app) => existsSync(path.join(app.dir, "package.json")));
	});
}

/** The app named by its folder ("food") or its path ("apps/food"); an error lists the ones there are. */
export function findApp(name, root = ROOT) {
	const wanted = name.replace(/\/+$/, "");
	const apps = findApps(root);
	const found = apps.filter(
		(app) => app.path === wanted || app.name === wanted || app.dir === wanted,
	);
	if (found.length === 1) return found[0];
	if (found.length > 1)
		throw new Error(
			`"${name}" is several apps: ${found.map((app) => app.path).join(", ")}`,
		);
	throw new Error(
		`no app "${name}" (${apps.length ? apps.map((app) => app.path).join(", ") : "this copy has no app yet"})`,
	);
}

/** An app's screens.json (the format is in capture.mjs), or {} when it has none. */
export function screensConfig(dir) {
	const file = path.join(dir, "screens.json");
	return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

/** The zone the tools show an app in: `timezone` of its screens.json, else UTC. */
export const appTimezone = (dir) =>
	screensConfig(dir).timezone ?? DEFAULT_TIMEZONE;
