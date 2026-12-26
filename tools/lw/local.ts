// The small files of .local/: settings and secrets of this computer, in no git and read by nobody else.

import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export function readLocal<T>(root: string, name: string, empty: T): T {
	const file = join(root, ".local", name);
	return existsSync(file)
		? (JSON.parse(readFileSync(file, "utf8")) as T)
		: empty;
}

/** In one step, so that a crash never leaves half a file. */
export function writeLocal(root: string, name: string, content: unknown) {
	const folder = join(root, ".local");
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const file = join(folder, name);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(`${file}.new`, `${JSON.stringify(content, null, 2)}\n`, {
		mode: 0o600,
	});
	renameSync(`${file}.new`, file);
}
