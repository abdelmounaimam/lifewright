// `lw update`: a newer Lifewright in the person's own copy. Their folders are not part of the project, so
// nothing of theirs can be replaced. What the apps hold is saved first; whatever fails, the copy goes back
// to what it was, and the apps that ran run again.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { closeSet, databaseCopy, isInDocker, openAgain } from "./containers.ts";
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
	const what =
		command === "pnpm" ? ["pnpm", ...args] : ["lw", ...args.slice(1)];
	throw new Refusal(`${what.join(" ")}:\n${said.slice(-25).join("\n")}`);
}
const lw = (root: string, ...args: string[]) =>
	run(root, process.execPath, ["tools/lw/lw.ts", ...args]);
const install = (root: string) =>
	run(root, "pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);

/** Git, when what follows depends on it. */
function must(root: string, ...args: string[]) {
	const said = read("git", args, root, 120_000);
	if (said === null) throw new Refusal(`git ${args.join(" ")} failed.`);
	return said;
}

/** Brings the version in, in one commit. The list of packages is made again when both sides changed it. */
function merge(root: string, target: string) {
	const merged = git(["merge", "--no-commit", "--no-ff", target], root);
	if (merged === null) {
		const both = list(
			must(root, "diff", "--name-only", "-z", "--diff-filter=U"),
		);
		const theirs = both.filter((f) => f !== LOCK);
		if (theirs.length || !both.length)
			throw new Refusal(
				theirs.length
					? `This copy and the new version both changed: ${theirs.join(", ")}.`
					: "Git could not bring the new version in.",
			);
		must(root, "checkout", "--theirs", "--", LOCK);
	}
	install(root);
	must(root, "add", "--", LOCK);
	must(root, "commit", "-q", "--no-edit");
	return must(root, "rev-parse", "HEAD");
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

/** Goes back to the code of before. What someone wrote meanwhile in their own files stays. */
function goBack(root: string, before: string, merged: string | null) {
	if (
		existsSync(
			join(must(root, "rev-parse", "--absolute-git-dir"), "MERGE_HEAD"),
		)
	)
		must(root, "merge", "--abort");
	else if (merged) {
		if (must(root, "rev-parse", "HEAD") !== merged)
			throw new Refusal(
				`Something was committed during the update: the code of before (${before}) was not put back. Look at git log with care.`,
			);
		// the installation may have written it again
		must(root, "checkout", "--", LOCK);
		must(root, "reset", "-q", "--keep", before);
	}
	install(root);
}

/** What the apps that ran held, as it was before the new version opened it: their folders, or the database
 * that is in Docker. */
function dataOf(ids: string[], root: string) {
	const data = (id: string) => join(root, ".data", id);
	const copy = (id: string) => `${data(id)}.before-update`;
	const inDocker = ids.some((id) => isInDocker(id, root));
	const there = ids.filter((id) => !isInDocker(id, root));
	let kept = false;
	// they are not in the profile any more, and run their version until someone starts them
	let others: string[] = [];
	return {
		isKept: () => kept,
		/** the apps must be stopped. The others that use the same database are closed until the end */
		keep() {
			for (const id of there) {
				rmSync(copy(id), { recursive: true, force: true });
				cpSync(data(id), copy(id), { recursive: true });
			}
			if (inDocker) {
				others = closeSet(root);
				databaseCopy.keep(root);
			}
			kept = true;
		},
		bringBack() {
			for (const id of there) {
				if (!existsSync(copy(id))) continue;
				renameSync(data(id), `${data(id)}.failed-update-${Date.now()}`);
				renameSync(copy(id), data(id));
			}
			if (inDocker) databaseCopy.bringBack(root);
		},
		forget() {
			for (const id of there)
				rmSync(copy(id), { recursive: true, force: true });
			if (inDocker) databaseCopy.forget(root);
		},
		openOthers: () => openAgain(others, root),
	};
}

/** Before anything is saved or changed. */
export function refuseUnfinished(root = ROOT) {
	if (must(root, "status", "--porcelain"))
		throw new Refusal(
			"Something in this copy is not committed yet: commit what belongs to the person first (git status).",
		);
}

export function update(
	{ target }: News,
	/** the apps that answer now: here, and on the internet */
	apps: { here: string[]; online: string[] },
	say: Say,
	root = ROOT,
) {
	refuseUnfinished(root);
	const before = must(root, "rev-parse", "HEAD");
	const { here, online } = apps;
	const held = dataOf(here, root);
	let merged: string | null = null;
	try {
		say("Bringing the new version in");
		merged = merge(root, target);
		say("Checking it with their profile and their own apps");
		lw(root, "profile", "check");
		checkTheirs(root);
		if (here.length) {
			say("Starting the apps again");
			lw(root, "stop", ...here);
			held.keep();
			lw(root, "start", ...here);
		}
	} catch (e) {
		const why = e instanceof Error ? e.message : String(e);
		goBack(root, before, merged);
		if (here.length) {
			// a new version may have changed the tables: the old one gets its own back
			if (held.isKept()) {
				lw(root, "stop", ...here);
				held.bringBack();
			}
			held.openOthers();
			lw(root, "start", ...here);
		}
		throw new Refusal(
			`The update was not kept: this copy is what it was, and so are its apps.\n${why}`,
		);
	}
	held.forget();
	held.openOthers();
	if (!online.length) return;
	say("Sending the apps that are on the internet");
	try {
		say(lw(root, "deploy", ...online).trim());
	} catch (e) {
		throw new Refusal(
			`This computer has the new version. The apps on the internet do not all have it: those still run the one before.\n${e instanceof Error ? e.message : String(e)}`,
		);
	}
}
