// The folders that belong to the person, never to the project: the public repository ships none of
// them, so an update can never touch or conflict with what someone wrote about their life.

import { chmodSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

/** What someone wrote about their life, what their apps hold, and how sites are read for them. */
export const PERSONAL = [
	"life",
	"profile",
	"knowledge",
	"backups",
	"clients",
] as const;

/** And the apps they made: their own work, which may say a lot about them. */
const NEVER_PUBLIC = [...PERSONAL, "extensions"];

/** The secrets, the data and the built apps of a computer, in whatever folder they are. git ignores them, until
 * someone adds one by force or from a folder that has other rules. */
const OF_A_COMPUTER =
	/(?:^|\/)(?:\.local|\.data|\.running)\/|(?:^|\/)\.env[^/]*(?:$|\/)/i;
const EXAMPLE = /(?:^|\/)\.env\.example$/i;

const under = (path: string, folders: readonly string[]) => {
	// "Life/" is the same folder on macOS and Windows
	const first = path.split("/")[0].toLowerCase();
	return path.includes("/") && folders.includes(first);
};

export const personalFiles = (paths: string[]) =>
	paths.filter((p) => under(p, PERSONAL));

export const neverPublic = (paths: string[]) =>
	paths.filter(
		(p) =>
			under(p, NEVER_PUBLIC) || (OF_A_COMPUTER.test(p) && !EXAMPLE.test(p)),
	);

/**
 * Closes the personal folders to the other accounts of the computer. The database files in .data are
 * open to everyone by themselves: the folder is what protects them.
 */
export function lockDown(root: string) {
	if (process.platform === "win32") return;
	for (const name of [...PERSONAL, ".local", ".data"]) {
		const folder = join(root, name);
		// asked only when needed: some assistants run a command where nothing can be changed
		if (existsSync(folder) && (statSync(folder).mode & 0o777) !== 0o700)
			chmodSync(folder, 0o700);
	}
}
