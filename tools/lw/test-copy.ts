// A throwaway git repository for the tests of lw.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function testCopy() {
	const root = mkdtempSync(join(tmpdir(), "lifewright-lw-"));
	const git = (...args: string[]) =>
		execFileSync(
			"git",
			["-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...args],
			// GIT_* of a hook that runs the tests would point at the real repository
			{ cwd: root, encoding: "utf8", env: { PATH: process.env.PATH } },
		).trim();
	git("init", "-q", "-b", "main");
	const write = (file: string, content: string) => {
		mkdirSync(dirname(join(root, file)), { recursive: true });
		writeFileSync(join(root, file), content);
	};
	const commit = (message = "change") => {
		git("add", "-A");
		git("commit", "-q", "-m", message);
		return git("rev-parse", "HEAD");
	};
	return {
		root,
		git,
		write,
		commit,
		remove: () => rmSync(root, { recursive: true, force: true }),
	};
}
