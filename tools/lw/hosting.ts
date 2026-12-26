// Which apps are on the internet, and where: profile/hosting.json.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type Hosting, hostingSchema } from "@lifewright/core/hosting";

import { readLocal, writeLocal } from "./local.ts";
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

/** A name for this computer, made once: it says which one holds the data of an app on its way online. */
export function thisComputer(root = ROOT): string {
	const known = readLocal<{ id?: string }>(root, "computer.json", {}).id;
	if (known) return known;
	const id = randomBytes(6).toString("hex");
	writeLocal(root, "computer.json", { id });
	return id;
}

/** Stops when the data of an app is on its way online from another computer: only that one has it. */
export function refuseIfMovingElsewhere(id: string, root = ROOT) {
	const app = readHosting(root)?.apps[id];
	if (app && !app.live && app.from && app.from !== thisComputer(root))
		throw new Refusal(
			`"${id}" was being put online from another computer, which still has everything it holds. Finish it there: pnpm lw deploy ${id}`,
		);
}
