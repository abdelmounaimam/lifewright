// `lw erase --everything`: someone wants nothing of theirs left. All that Lifewright wrote is in the folder of
// this copy, in Docker under the names of this copy, or a timer of this copy. The folder is emptied whole: a
// list of what is personal would one day miss something, and git keeps every earlier version of the rest.
//
// Without the yes it only says what it finds, and what it cannot reach. Those two lists are the truth that the
// assistant reads to the person (.claude/skills/setup/later.md).

import {
	existsSync,
	lstatSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, sep } from "node:path";

import { isRunning, type ProcessId } from "@lifewright/core/process";

import { allInDocker, removeAll } from "./containers.ts";
import { githubName } from "./guard.ts";
import { readHosting } from "./hosting.ts";
import { PERSONAL } from "./personal.ts";
import { runningApps, stopApp, withBackups } from "./run.ts";
import { removeTimer, timersOf } from "./schedule.ts";
import { git, isDeveloper, Refusal, ROOT } from "./shell.ts";

/** What each folder is, in the words of the person. */
const WHAT: Record<string, string> = {
	profile: "who they are, and their answers",
	life: "their notes",
	knowledge: "what was distilled from the people they trust",
	clients: "how sites are read for them",
	backups: "the backups of the apps",
	extensions: "the apps they made",
	".data": "what the apps hold on this computer",
	".local": "the keys, the codes, and the older backups",
	".git": "the history: every earlier version of all this",
};
/** What a computer makes again by itself. */
const MADE = ["node_modules", ".env", ".DS_Store", ".tanstack", ".output"];
/** The command needs these to be run again if it is cut: they go last. */
const LAST = ["package.json", "tools", "packages", "node_modules"];

const inside = (path: string, folder: string) =>
	path === folder || path.startsWith(folder + sep);

/** The git of this folder, and never the one of a folder around it. */
const ownGit = (args: string[], root: string) =>
	existsSync(join(root, ".git")) ? (git(args, root) ?? "") : "";

/** Every folder under this one, with what is in it. A link is never followed. */
function* foldersIn(folder: string): Generator<[string, string[], string[]]> {
	const files: string[] = [];
	const links: string[] = [];
	const more: string[] = [];
	for (const e of readdirSync(folder, { withFileTypes: true })) {
		const path = join(folder, e.name);
		(e.isSymbolicLink() ? links : e.isDirectory() ? more : files).push(path);
	}
	yield [folder, files, links];
	for (const next of more) yield* foldersIn(next);
}

/** Refuses a folder that is not only a copy of someone: nothing outside of it may go with it. */
function refuseElsewhere(root: string) {
	if (isDeveloper(root))
		throw new Refusal(
			"This is a development copy (.local/developer): nothing is erased from here.",
		);
	if (inside(realpathSync(homedir()), root))
		throw new Refusal(
			`${root} holds the whole account of this computer, not only Lifewright. Nothing is erased.`,
		);
	const own = join(root, ".git");
	if (existsSync(own) && !statSync(own).isDirectory())
		throw new Refusal(
			`The history of this folder is in another one (${readFileSync(own, "utf8").trim()}). Erase from there: nothing is touched outside of this folder.`,
		);
	const others = ownGit(["worktree", "list", "--porcelain"], root)
		.split("\n")
		.filter((l) => l.startsWith("worktree "))
		.map((l) => l.slice("worktree ".length))
		.filter((path) => existsSync(path) && !inside(realpathSync(path), root));
	if (others.length)
		throw new Refusal(
			`Other folders share the history of this one, with what it holds: ${others.join(", ")}. Look at them with the person, remove each with git worktree remove, then again.`,
		);
	const disk = statSync(root).dev;
	for (const [folder] of foldersIn(root))
		if (statSync(folder).dev !== disk)
			throw new Refusal(
				`${folder} is another disk, or a folder of somewhere else opened here. Take it out first: nothing is touched outside of this folder.`,
			);
}

/** Another command that writes here would put files back behind this one. */
function refuseBusy(root: string) {
	const folder = join(root, ".local", "run");
	if (!existsSync(folder)) return;
	for (const f of readdirSync(folder)) {
		if (!f.endsWith(".lock")) continue;
		let holder: ProcessId;
		try {
			holder = JSON.parse(readFileSync(join(folder, f), "utf8")) as ProcessId;
		} catch {
			continue;
		}
		if (isRunning(holder))
			throw new Refusal(
				`Another command is at work in this folder (${f.slice(0, -".lock".length)}, process ${holder.pid}). Wait for its end, then again.`,
			);
	}
}

const count = (n: number, one: string, many = `${one}s`) =>
	`${n} ${n === 1 ? one : many}`;

const size = (bytes: number) =>
	bytes < 1_000_000
		? `${Math.ceil(bytes / 1000)} kB`
		: `${Math.round(bytes / 1_000_000)} MB`;

function measure(path: string) {
	if (!lstatSync(path).isDirectory())
		return { files: 1, bytes: lstatSync(path).size };
	let files = 0;
	let bytes = 0;
	for (const [, found] of foldersIn(path))
		for (const file of found) {
			files += 1;
			bytes += lstatSync(file).size;
		}
	return { files, bytes };
}

/** The links that lead out of the folder: they go, what they lead to does not. */
function linksOut(root: string) {
	const out: string[] = [];
	for (const name of readdirSync(root)) {
		if (name === "node_modules") continue;
		const path = join(root, name);
		const links = lstatSync(path).isSymbolicLink()
			? [path]
			: lstatSync(path).isDirectory()
				? [...foldersIn(path)]
						.filter(([folder]) => !folder.includes(`${sep}node_modules`))
						.flatMap(([, , found]) => found)
				: [];
		for (const link of links) {
			const to = existsSync(link) ? realpathSync(link) : readlinkSync(link);
			if (existsSync(link) && !inside(to, root))
				out.push(`${relative(root, link)} leads to ${to}`);
		}
	}
	return out;
}

/** Where their private copy is: where they send it. A password in the address is not said. */
function copiesElsewhere(root: string): string[] {
	const { repository } = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	) as { repository: string };
	const urls = ownGit(["remote"], root)
		.split("\n")
		.filter(Boolean)
		.map((name) => ownGit(["remote", "get-url", "--push", name], root));
	return [...new Set(urls)].flatMap((url) => {
		const name = githubName(url);
		// the public project, where the setup turned the pushes off
		if (
			!url ||
			url === "no_push" ||
			(name && name === repository.replace("github:", ""))
		)
			return [];
		return [name ? `github.com/${name}` : url.replace(/\/\/[^@/]*@/, "//")];
	});
}

export type Found = {
	/** what the yes erases, a line each */
	goes: string[];
	/** what it does not reach, and who does */
	stays: string[];
	apps: string[];
	timers: string[];
	docker: ReturnType<typeof allInDocker>;
};

/** Everything of this copy. Refuses first what must never be erased from here. */
export function lookForAll(root = ROOT): Found {
	refuseElsewhere(root);
	const apps = runningApps(root);
	const timers = timersOf(root);
	const docker = allInDocker(root);
	const theirs = new Set(
		ownGit(["ls-tree", "-z", "--name-only", "HEAD"], root).split("\0"),
	);
	const names = readdirSync(root);
	const folders = names.flatMap((name) => {
		if (!Object.hasOwn(WHAT, name)) return [];
		const { files, bytes } = measure(join(root, name));
		return files
			? [`${name}/: ${WHAT[name]} (${count(files, "file")}, ${size(bytes)})`]
			: [];
	});
	const unknown = names.filter(
		(name) =>
			!Object.hasOwn(WHAT, name) &&
			!MADE.includes(name) &&
			!name.startsWith(".env") &&
			!theirs.has(name),
	);
	const online = Object.entries(readHosting(root)?.apps ?? {});
	const copies = copiesElsewhere(root);
	return {
		apps,
		timers,
		docker,
		goes: [
			...folders,
			...(unknown.length
				? [
						`NOT FROM LIFEWRIGHT, and in this folder: ${unknown.join(", ")}. Ask whether they want to keep it, and take it out first`,
					]
				: []),
			"Lifewright itself: the folder is left empty",
			...(docker.volumes.length || docker.containers.length
				? [
						`in Docker: ${count(docker.volumes.length, "volume")} with what the apps hold there (${docker.volumes.join(", ") || "none"}), ${count(docker.containers.length, "container")}, ${count(docker.images.length, "image")}`,
					]
				: []),
			...(timers.length
				? [`the work done by itself: ${timers.join(", ")}`]
				: []),
			...(apps.length ? [`first, these are stopped: ${apps.join(", ")}`] : []),
		],
		stays: [
			...online.map(
				([id, app]) =>
					`${id} on the internet (${app.url}), with what it holds and its backups there. They delete the project on railway.com themselves. Until then it goes on, and costs`,
			),
			...copies.map(
				(copy) =>
					`their copy at ${copy}, with its whole history. They delete it there themselves`,
			),
			...(docker.maybe.length
				? [
						`in Docker, ${docker.maybe.join(", ")}: what someone wrote after "docker compose up" here or in another copy of Lifewright, and nothing says which. If they say it is this one, docker volume rm removes it`,
					]
				: []),
			...linksOut(root).map((l) => `${l}, which is not touched`),
			`the conversations that Claude Code keeps on this computer, in clear, and the connectors of this folder. Theirs to delete, from another terminal once this one is closed: claude purge "${root}" (with --dry-run first, to see). Conversations begun in another folder are under that one`,
			"what was said to Claude, and what it read in the apps: Anthropic keeps it by its own rules, https://code.claude.com/docs/en/data-usage#data-retention says which, and how to ask for its deletion",
			"what their browsers and phones keep of the apps, to open without a connection: Settings, Sign out, in each app before this. Or afterwards, erase the data of 127.0.0.1 in the browser",
			"the connectors on claude.ai, if they made some",
			...(docker.images.length
				? [
						"what Docker remembers of building the apps: their code, never what they hold. docker builder prune removes it, for every project of this computer",
					]
				: []),
			...(timers.length && process.platform === "linux"
				? [
						"a few lines in the journal of the system on what ran by itself, until it turns over",
					]
				: []),
			"other copies: a backup of the whole computer, a synchronised folder, a backup they put elsewhere, another computer with the same life",
		],
	};
}

/** Erases it. Returns what could not be. The caller has the yes of the person. */
export async function eraseAll(root = ROOT): Promise<string[]> {
	refuseElsewhere(root);
	refuseBusy(root);
	await withBackups(root, async () => {
		for (const timer of timersOf(root)) removeTimer(timer);
		for (const id of runningApps(root)) await stopApp(id, root);
		// after the apps: Docker does not remove what is in use
		removeAll(allInDocker(root), root);
	});
	const names = readdirSync(root);
	const order = (name: string) =>
		(PERSONAL as readonly string[]).includes(name) || name.startsWith(".")
			? -1
			: LAST.indexOf(name) + 1;
	const failed: string[] = [];
	for (const name of names.sort((a, b) => order(a) - order(b)))
		try {
			// a link is removed, never what it leads to
			rmSync(join(root, name), { recursive: true, force: true, maxRetries: 3 });
		} catch (e) {
			failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
			// what is needed to run it again stays
			if (!LAST.includes(name)) break;
		}
	return failed.length
		? failed
		: readdirSync(root).map((name) => `${name}: it came back`);
}

export const nameOf = (root = ROOT) => basename(root);
