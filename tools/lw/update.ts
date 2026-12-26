// `lw update`: a newer Lifewright in the person's own copy. Their folders are not part of the project, so
// nothing of theirs can be replaced. What the apps hold is saved first; whatever fails, the copy goes back
// to what it was, and the apps that ran run again.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { readLocal, writeLocal } from "./local.ts";
import { git, isDeveloper, list, read, Refusal, ROOT } from "./shell.ts";

const LOCK = "pnpm-lock.yaml";
const LOOKED = "looked.json";
const LOOK_AFTER_DAYS = 30;

/** Whether it is time to look for a newer version: once a month, counted from the first conversation. */
export function timeToLook(root = ROOT, now = Date.now()) {
	const { at } = readLocal<{ at: number | null }>(root, LOOKED, { at: null });
	if (at === null) writeLocal(root, LOOKED, { at: now });
	return at !== null && now - at > LOOK_AFTER_DAYS * 86_400_000;
}

export type News = {
	/** the version to go to, as git names it */
	target: string;
	/** one line per change, the newest first */
	changes: string[];
};

/** What is new, or null. The last version that was released, or the project as it is before the first. */
export function look(root = ROOT): News | null {
	if (isDeveloper(root))
		throw new Refusal("This is a development copy: use git.");
	if (git(["remote", "get-url", "upstream"], root) === null)
		throw new Refusal(
			"This copy does not know where Lifewright comes from: git remote add upstream https://github.com/abdelmounaimam/lifewright",
		);
	const shallow =
		git(["rev-parse", "--is-shallow-repository"], root) === "true";
	if (
		read(
			"git",
			[
				"fetch",
				"-q",
				"--tags",
				...(shallow ? ["--unshallow"] : []),
				"upstream",
			],
			root,
			120_000,
		) === null
	)
		throw new Refusal("Lifewright could not be reached. Try again later.");
	writeLocal(root, LOOKED, { at: Date.now() });
	const [released] = (
		git(["tag", "--list", "v*", "--sort=-v:refname"], root) ?? ""
	).split("\n");
	const target = released || "upstream/main";
	const log = git(
		["log", "--no-merges", "--format=%s", `HEAD..${target}`],
		root,
	);
	if (log === null) throw new Refusal(`"${target}" cannot be read.`);
	return log ? { target, changes: log.split("\n") } : null;
}

type Say = (text: string) => void;

/** A command of the new version, in a process of its own: this one still runs the old code. */
function run(root: string, command: string, args: string[]) {
	const r = spawnSync(command, args, {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		shell: process.platform === "win32" && command === "pnpm",
	});
	if (r.status === 0) return r.stdout;
	const said = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n");
	throw new Refusal(
		`${[command === "pnpm" ? "pnpm" : "lw", ...args.slice(command === "pnpm" ? 0 : 1)].join(" ")}:\n${said.slice(-25).join("\n")}`,
	);
}
const lw = (root: string, ...args: string[]) =>
	run(root, process.execPath, ["tools/lw/lw.ts", ...args]);
const install = (root: string) =>
	run(root, "pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);

/** Brings the version in, in one commit. The list of packages is made again when both sides changed it. */
function merge(root: string, target: string) {
	const merged = git(["merge", "--no-commit", "--no-ff", target], root);
	if (merged === null) {
		const both = list(
			git(["diff", "--name-only", "-z", "--diff-filter=U"], root),
		);
		const theirs = both.filter((f) => f !== LOCK);
		if (theirs.length || !both.length)
			throw new Refusal(
				theirs.length
					? `This copy and the new version both changed: ${theirs.join(", ")}.`
					: "Git could not bring the new version in.",
			);
		git(["checkout", "--theirs", "--", LOCK], root);
	}
	install(root);
	git(["add", "--", LOCK], root);
	if (git(["commit", "-q", "--no-edit"], root) === null)
		throw new Refusal("Git could not keep the new version.");
}

/** The apps the person made are the ones nobody tested with the new version. */
function checkTheirs(root: string) {
	const folder = join(root, "extensions");
	const made = existsSync(folder)
		? readdirSync(folder).filter((f) =>
				existsSync(join(folder, f, "package.json")),
			)
		: [];
	for (const id of made)
		for (const what of ["typecheck", "test"])
			run(root, "pnpm", ["--dir", `extensions/${id}`, "run", what]);
}

export function update(
	{ target }: News,
	/** the apps that answer now: here, and on the internet */
	apps: { here: string[]; online: string[] },
	say: Say,
	root = ROOT,
) {
	if (git(["status", "--porcelain"], root))
		throw new Refusal(
			"Something in this copy is not committed yet: commit what belongs to the person first (git status).",
		);
	const before = git(["rev-parse", "HEAD"], root);
	if (!before) throw new Refusal("This copy has no version to come back to.");
	const start = () => {
		if (apps.here.length) lw(root, "start", ...apps.here);
	};
	try {
		say("Bringing the new version in");
		merge(root, target);
		say("Checking it with their profile and their own apps");
		lw(root, "profile", "check");
		checkTheirs(root);
		if (apps.here.length) say("Starting the apps again");
		start();
	} catch (e) {
		// everything was committed: going back loses nothing
		git(["merge", "--abort"], root);
		git(["reset", "-q", "--hard", before], root);
		install(root);
		start();
		throw new Refusal(
			`The update was not kept: this copy is what it was, and so are its apps.\n${e instanceof Error ? e.message : String(e)}`,
		);
	}
	if (apps.online.length) {
		say("Sending the apps that are on the internet");
		// one that fails there leaves the version that runs: nothing to undo here
		say(lw(root, "deploy", ...apps.online).trim());
	}
}
