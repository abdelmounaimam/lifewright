// The backups in git, and in the person's private copy.
//
// Pictures weigh: a first backup may be a gigabyte, and GitHub takes at most two in one push. They are kept
// and sent a lot at a time. A line that is cut costs one lot, and the next time goes on from there.

import { statSync } from "node:fs";
import { join } from "node:path";

import { replaceFile } from "./local.ts";
import { git, list, read, Refusal, ROOT } from "./shell.ts";

const FOLDER = "backups";
const LOT = 100 * 1024 * 1024;
const COMMIT_WITHIN_MS = 5 * 60_000;
/** The slowest line that is waited for. */
const BYTES_PER_MS = 200;

export type Kept = "sent" | "here" | "nothing" | "apart";

/** What git answers. One that is broken, or not there, is never "nothing": the backups are in no history. */
function asked(args: string[], root: string): string {
	const said = read("git", args, root, COMMIT_WITHIN_MS);
	if (said === null)
		throw new Refusal(
			`The backups are in ${FOLDER}/, on this computer only: git does not answer here (git ${args[0]}), so they are not kept in it, nor sent. pnpm lw doctor says what is wrong; then the same command again.`,
		);
	return said;
}

const slow = (args: string[], root: string, ms = COMMIT_WITHIN_MS) =>
	read("git", args, root, ms) !== null;

/** Keeps these files, and nothing else of what the person was doing. */
function commit(paths: string[], message: string, root: string) {
	if (!slow(["add", ...paths], root))
		throw new Refusal("Git could not take the backups: pnpm lw doctor");
	if (!slow(["commit", "-q", "-m", message, ...paths], root))
		throw new Refusal(
			"The backups are in backups/, but git refused to keep them. Does it know who the person is (user.name, user.email)? Is a merge not finished (git status)?",
		);
}

/** The new pictures in lots, all but the last: that one goes with the rows. */
function lotsOf(root: string, most: number): string[][] {
	const lots: string[][] = [[]];
	let size = 0;
	for (const file of list(
		asked(
			[
				"ls-files",
				"-z",
				"--others",
				"--exclude-standard",
				"--",
				`${FOLDER}/*.files/*`,
			],
			root,
		),
	)) {
		const bytes = statSync(join(root, file)).size;
		if (size && size + bytes > most) {
			lots.push([]);
			size = 0;
		}
		lots.at(-1)?.push(file);
		size += bytes;
	}
	return lots.slice(0, -1);
}

/** Sends what the private copy does not have. False: there is none, or it could not be reached. */
function send(root: string, most: number): boolean {
	const branch = git(["symbolic-ref", "--short", "-q", "HEAD"], root);
	if (!branch || git(["remote", "get-url", "origin"], root) === null)
		return false;
	const unsent = ["--not", "--remotes=origin"];
	const weight = (upTo: string) =>
		Number(
			git(["rev-list", "--objects", "--disk-usage", upTo, ...unsent], root) ??
				0,
		);
	// the guard looks where this goes, each time: a public place is refused
	const push = (upTo: string, bytes: number) =>
		slow(
			["push", "-q", "origin", `${upTo}:refs/heads/${branch}`],
			root,
			120_000 + Math.ceil(bytes / BYTES_PER_MS),
		);
	if (weight("HEAD") > most)
		for (const commit of (
			git(
				["rev-list", "--reverse", "--first-parent", "HEAD", ...unsent],
				root,
			) ?? ""
		)
			.split("\n")
			.filter(Boolean)) {
			const bytes = weight(commit);
			if (bytes > most && !push(commit, bytes)) return false;
		}
	return push("HEAD", weight("HEAD"));
}

/** Backups that are in git here, and that a line that was cut kept from the private copy. */
const isUnsent = (root: string) =>
	git(["remote", "get-url", "origin"], root) !== null &&
	asked(
		["rev-list", "-1", "HEAD", "--not", "--remotes=origin", "--", FOLDER],
		root,
	) !== "";

/** Keeps the backups in git, alone in their commits, and sends them to the person's private copy. */
export function keepBackups(root = ROOT, most = LOT): Kept {
	// a copy without a git of its own may lie in another one, which goes who knows where
	if (asked(["rev-parse", "--show-prefix"], root))
		throw new Refusal(
			`The backups are in ${FOLDER}/, on this computer only: this copy has no git of its own, so nothing keeps their history. Make a copy with git clone, and bring profile/, .local/ and ${FOLDER}/ there.`,
		);
	// the person did not want them there (.git/info/exclude)
	if (git(["check-ignore", "-q", `${FOLDER}/x.ndjson`], root) !== null)
		return "apart";
	for (const lot of lotsOf(root, most)) {
		// their names in a file: a command line is too short for them on Windows
		const names = join(root, ".local", "lot");
		replaceFile(names, lot.join("\0"));
		commit(
			[`--pathspec-from-file=${names}`, "--pathspec-file-nul"],
			"Pictures of the apps",
			root,
		);
	}
	if (asked(["status", "--porcelain", "--", FOLDER], root))
		commit(["--", FOLDER], "Backup of the apps", root);
	else if (!isUnsent(root)) return "nothing";
	return send(root, most) ? "sent" : "here";
}
