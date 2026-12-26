// Where each app answers: on this computer, or on the internet (profile/hosting.json). What works on a
// running app (check, backup, restore) goes through here and does not care.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type Hosting, hostingSchema } from "@lifewright/core/hosting";
import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { addressOf, runningApp, startApp, stopApp } from "./run.ts";
import { Refusal, ROOT } from "./shell.ts";

const fileIn = (root: string) => join(root, "profile", "hosting.json");

export function readHosting(root = ROOT): Hosting | null {
	const file = fileIn(root);
	if (!existsSync(file)) return null;
	try {
		return hostingSchema.parse(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		throw new Refusal(
			"profile/hosting.json cannot be read. It says where the apps are on the internet: bring back its last good version from git.",
		);
	}
}

export function writeHosting(hosting: Hosting, root = ROOT) {
	const file = fileIn(root);
	writeFileSync(
		`${file}.new`,
		`${JSON.stringify(hostingSchema.parse(hosting), null, 2)}\n`,
		{ mode: 0o600 },
	);
	renameSync(`${file}.new`, file);
}

/** The address of an app on the internet; null while its data is on this computer. */
export function onlineAddress(id: string, root = ROOT): string | null {
	const app = readHosting(root)?.apps[id];
	return app?.live ? app.url : null;
}

/** Does something with an app that answers. One that is stopped on this computer runs for that time. */
export async function withApp<T>(
	entry: Entry,
	profile: Profile,
	root: string,
	work: (address: string) => Promise<T>,
): Promise<T> {
	const { id } = entry.module;
	const online = onlineAddress(id, root);
	if (online) return work(online);
	const now = runningApp(id, root);
	if (now) return work(addressOf(now.port));
	const { port } = await startApp(entry, profile, root);
	try {
		return await work(addressOf(port));
	} finally {
		await stopApp(id, root);
	}
}
