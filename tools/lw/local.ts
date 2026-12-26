// The small files of .local/: settings and secrets of this computer, in no git and read by nobody else.

import {
	chownSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export function readLocal<T>(root: string, name: string, empty: T): T {
	const file = join(root, ".local", name);
	return existsSync(file)
		? (JSON.parse(readFileSync(file, "utf8")) as T)
		: empty;
}

/**
 * Replaces a file in one step: the new text is written beside it, then takes its name. A full disk or a crash
 * leaves the file as it was. One that was there keeps who may read it, and a link still leads to it.
 */
export function replaceFile(
	file: string,
	text: string,
	/** the account it is given to, when this one may give files */
	user?: number,
) {
	const there = existsSync(file);
	const real = there ? realpathSync(file) : file;
	const mode = there ? statSync(real).mode & 0o777 : 0o600;
	// a name of its own for each command, and in the lists that git and Docker ignore, as the file is
	const draft = `${real}.${process.pid}.new`;
	try {
		writeFileSync(draft, text, { mode });
		if (user !== undefined && process.getuid?.() === 0)
			chownSync(draft, user, user);
		renameSync(draft, real);
	} catch (e) {
		rmSync(draft, { force: true });
		throw e;
	}
}

/** In one step, so that a crash never leaves half a file. */
export function writeLocal(root: string, name: string, content: unknown) {
	const folder = join(root, ".local");
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const file = join(folder, name);
	mkdirSync(dirname(file), { recursive: true });
	replaceFile(file, `${JSON.stringify(content, null, 2)}\n`);
}
