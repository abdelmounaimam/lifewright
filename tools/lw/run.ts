// The apps on this computer: `lw start`, `lw stop`. An app is held in one of two ways, and everything else
// in lw only knows its address:
//   without Docker   nothing to install: one Node process with its own Postgres in a folder (.data/<id>)
//   in Docker        one container, and one Postgres for all the apps (containers.ts)
// Either way it listens on this computer only.
//
// What runs is the built app, the same as on the internet, in a folder named after its sources
// (.running/<hash>). A build never touches the app that runs: it takes its place once it is ready, and a
// build that fails changes nothing.

import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
} from "node:fs";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";

import {
	identify,
	isOutOfReach,
	isRunning,
	type ProcessId,
	takeLock,
} from "@lifewright/core/process";
import { type Profile, usersOf } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import {
	appsInSet,
	builtImage,
	containerOf,
	databaseHas,
	forgetOldImages,
	hasHeld,
	isInDocker,
	likeOf,
	logOf,
	noteHeld,
	sayByHand,
	startContainer,
	stateOf,
	stopContainer,
	tryOut,
	wantsDocker,
} from "./containers.ts";
import { keysOf, missingKeys } from "./keys.ts";
import { readLocal, writeLocal } from "./local.ts";
import { lockDown } from "./personal.ts";
import { asPairs, secretsFor } from "./secrets.ts";
import { Refusal, ROOT } from "./shell.ts";

const STARTS_WITHIN_MS = 40_000;
const STOPS_WITHIN_MS = 10_000;
const TURN_WITHIN_MS = 5 * 60_000;

type Running = (ProcessId | { container: string }) & {
	port: number;
	/** what it was started with: its code, the profile, its keys */
	like: string;
};

/** Where an app is, with what it holds. */
export type Place = "docker" | "folder";

export const folderOf = (id: string, root = ROOT) => join(root, ".data", id);

/** Docker wins: a folder that is still there was left by a move that was cut after it had arrived. */
export const placeOf = (id: string, root = ROOT): Place =>
	isInDocker(id, root) || (wantsDocker(root) && !existsSync(folderOf(id, root)))
		? "docker"
		: "folder";

/** Whether this computer has something of this app. Read from its files: nothing is asked of Docker. */
export const holdsHere = (id: string, root = ROOT) =>
	isInDocker(id, root) || existsSync(folderOf(id, root));

/** The same, and sure: the volume of the database may be gone, whatever the files say. */
export const isReallyHere = async (id: string, root = ROOT) =>
	isInDocker(id, root)
		? runningApp(id, root) !== null ||
			(await withDocker(root, () => databaseHas(id, root)))
		: existsSync(folderOf(id, root));

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export const hashOf = (text: string) =>
	createHash("sha256").update(text).digest("hex").slice(0, 16);

/** By number: "localhost" may be another address of this computer, where another program answers. */
export const addressOf = (port: number) => `http://127.0.0.1:${port}`;

const record = (id: string) => join("run", `${id}.json`);

/** What lw started for this app in one place, if it still runs. */
function runningIn(place: Place, id: string, root: string): Running | null {
	if (place === "docker") {
		const c = containerOf(id, root);
		return c && stateOf(c.container).running ? c : null;
	}
	const r = readLocal<(Running & ProcessId) | null>(root, record(id), null);
	return r && isRunning(r) ? r : null;
}

/** The app, if it runs where its data is. What a cut move left running in the other place is not the app:
 * it is empty or half full, and nobody may read it or write in it. */
export const runningApp = (id: string, root = ROOT) =>
	runningIn(placeOf(id, root), id, root);

/** All that runs for an app, wherever it is: to stop it. */
const allRunning = (id: string, root: string) =>
	(["docker", "folder"] as const).flatMap(
		(place) => runningIn(place, id, root) ?? [],
	);

/** Every app that runs from this copy, whatever the profile says now. */
export function runningApps(root = ROOT): string[] {
	const folder = join(root, ".local", "run");
	const started = existsSync(folder)
		? readdirSync(folder)
				.filter((f) => f.endsWith(".json"))
				.map((f) => f.slice(0, -".json".length))
		: [];
	return [...new Set([...started, ...appsInSet(root)])].filter(
		(id) => allRunning(id, root).length,
	);
}

/** The port of an app: its own, unless the person's computer needs another one (.local/ports.json). */
export const portOf = (entry: Entry, root = ROOT): number | undefined =>
	readLocal<Record<string, number>>(root, "ports.json", {})[entry.module.id] ??
	entry.module.app?.port;

export async function answers(port: number): Promise<boolean> {
	try {
		const r = await fetch(`${addressOf(port)}/api/health`, {
			signal: AbortSignal.timeout(2000),
		});
		return r.ok;
	} catch {
		return false;
	}
}

/** Whether anything listens on this port, on either of the addresses "localhost" may mean. */
async function isTaken(port: number): Promise<boolean> {
	const listens = (host: string) =>
		new Promise<boolean>((done) => {
			const socket = connect({ port, host });
			socket.once("connect", () => {
				socket.destroy();
				done(true);
			});
			socket.once("error", () => done(false));
		});
	return (await Promise.all(["127.0.0.1", "::1"].map(listens))).includes(true);
}

/** A port nobody uses now. */
export const anyPort = () =>
	new Promise<number>((done, fail) => {
		const probe = createServer().once("error", fail);
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as AddressInfo;
			probe.close(() => done(port));
		});
	});

/** The turns that the work going on now has already. */
const mine = new AsyncLocalStorage<string[]>();

/** One command at a time for each app: a second one waits for the first. What runs inside a turn may ask for
 * the same one again. */
export async function inTurn<T>(
	id: string,
	root: string,
	work: () => Promise<T>,
) {
	const file = join(root, ".local", "run", `${id}.lock`);
	const held = mine.getStore() ?? [];
	if (held.includes(file)) return work();
	const until = Date.now() + TURN_WITHIN_MS;
	for (;;) {
		const lock = takeLock(file);
		if ("release" in lock) {
			try {
				return await mine.run([...held, file], work);
			} finally {
				lock.release();
			}
		}
		if (Date.now() > until)
			throw new Refusal(
				`Another command has been working on "${id.replace(/^_/, "")}" for more than five minutes (process ${lock.heldBy.pid}).`,
			);
		await wait(250);
	}
}

/** One command at a time for what the apps hold: a backup until it is in git, a restore, a move. Each reads
 * the pictures that another would tidy away. Taken before the turn of an app. */
export const withBackups = <T>(root: string, work: () => Promise<T>) =>
	inTurn("_backups", root, work);

const NOT_SOURCES = new Set([
	"node_modules",
	"dist",
	".output",
	".running",
	".data",
	".tanstack",
	".nitro",
	"tests",
]);

const NOT_BUILT = /\.(?:md|test\.tsx?|spec\.tsx?)$/;

/** The code of an app: its own files and the shared packages, by content. */
export function sourcesOf(entry: Entry, root = ROOT): string {
	const hash = createHash("sha256");
	const read = (path: string) => {
		const names = readdirSync(join(root, path), { withFileTypes: true });
		for (const file of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
			if (NOT_SOURCES.has(file.name) || NOT_BUILT.test(file.name)) continue;
			const inside = `${path}/${file.name}`;
			// it runs on the computer, never in the app
			if (inside === `${entry.path}/worker`) continue;
			if (file.isDirectory()) read(inside);
			else if (file.isFile())
				hash
					.update(inside)
					.update("\0")
					.update(readFileSync(join(root, inside)));
		}
	};
	read(entry.path);
	read("packages");
	hash.update(readFileSync(join(root, "pnpm-lock.yaml")));
	return hash.digest("hex").slice(0, 16);
}

const serverIn = (folder: string) => join(folder, "server", "index.mjs");

/** The folder of the built app, built now if this code never was. */
function builtApp(entry: Entry, root: string): string {
	const app = join(root, entry.path);
	const ready = join(app, ".running", sourcesOf(entry, root));
	if (existsSync(serverIn(ready))) return ready;
	const run = spawnSync("pnpm", ["run", "build"], {
		cwd: app,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		shell: process.platform === "win32",
	});
	if (run.status !== 0) {
		const said = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n");
		throw new Refusal(
			`${entry.module.name} could not be built. What ran before still runs.\n${said.slice(-25).join("\n")}`,
		);
	}
	// a build may write a file of the sources (the list of routes): the name is read again after it
	const folder = join(app, ".running", sourcesOf(entry, root));
	mkdirSync(join(app, ".running"), { recursive: true });
	rmSync(folder, { recursive: true, force: true });
	renameSync(join(app, ".output"), folder);
	return folder;
}

/** The image of the app, built now if this code never was. */
function imageOf(entry: Entry, root: string) {
	const recipe = ["Dockerfile", ".dockerignore", "package.json"].map((file) =>
		readFileSync(join(root, file), "utf8"),
	);
	const code = hashOf([sourcesOf(entry, root), ...recipe].join("\0"));
	return builtImage(entry, code, root);
}

/** Builds an app without starting it. */
export const buildApp = (entry: Entry, place: Place, root = ROOT) =>
	(place === "docker" ? imageOf : builtApp)(entry, root);

/** What an app is told, wherever it runs. The host adds where it is and where its database is. */
export function settingsOf(
	entry: Entry,
	profile: Profile,
	root: string,
): Record<string, string> {
	const { id, name } = entry.module;
	const people = usersOf(profile, id);
	if (!people.length) throw new Refusal(`Nobody in the profile uses ${name}.`);
	const secrets = secretsFor(people, [id], root);
	const renewed = asPairs(secrets.renewed, people);
	return {
		...keysOf(entry.module, root),
		NODE_ENV: "production",
		ACCESS_CODES: asPairs(secrets.codes, people),
		// only once there is something to say: the settings of an app that is online stay the same
		...(renewed && { ACCESS_RENEWED: renewed }),
		SESSION_SECRET: secrets.sessions[id],
		BACKUP_TOKEN: secrets.backups[id],
		LIFEWRIGHT_PROFILE: JSON.stringify(profile),
		VAPID_PUBLIC_KEY: secrets.vapid.publicKey,
		VAPID_PRIVATE_KEY: secrets.vapid.privateKey,
	};
}

export type Started = {
	port: number;
	already: boolean;
	/** variables the app cannot work without, not given yet */
	missing: string[];
};

/** One command at a time for what the containers share. Taken last, never twice. */
export const withDocker = <T>(root: string, work: () => T) =>
	inTurn("_docker", root, async () => work());

/** How an app runs: the same steps for a process and for a container. */
type Way = {
	/** what already runs is the same code with the same settings */
	isLike: (now: Running) => boolean;
	start: () => Promise<Running | null>;
	/** once it answers: what the versions before left */
	tidy: () => void;
	/** once it answers, each time */
	note?: () => Promise<void>;
	log: () => string;
};

function asProcess(
	entry: Entry,
	settings: Record<string, string>,
	port: number,
	root: string,
): Way {
	const { id } = entry.module;
	const folder = builtApp(entry, root);
	mkdirSync(join(root, ".data"), { recursive: true });
	lockDown(root);
	const env = {
		...settings,
		PORT: String(port),
		// this computer only: nobody on the same Wi-Fi can reach it
		HOST: "127.0.0.1",
		DATA_DIR: folderOf(id, root),
	};
	const like = hashOf(JSON.stringify([folder, env]));
	const logFile = join(root, ".local", "run", `${id}.log`);
	return {
		isLike: (now) => "pid" in now && now.like === like,
		async start() {
			sayByHand(root);
			const log = openSync(logFile, "w", 0o600);
			const child = spawn(process.execPath, [serverIn(folder)], {
				cwd: join(root, entry.path),
				detached: true,
				stdio: ["ignore", log, log],
				windowsHide: true,
				env: {
					PATH: process.env.PATH,
					HOME: process.env.HOME,
					// Windows opens no connection without it
					SYSTEMROOT: process.env.SYSTEMROOT,
					...env,
				},
			});
			closeSync(log);
			child.unref();
			const who = child.pid ? identify(child.pid) : null;
			if (!who) return null;
			const started = { ...who, port, like };
			writeLocal(root, record(id), started);
			return started;
		},
		tidy() {
			for (const old of readdirSync(join(folder, "..")))
				if (join(folder, "..", old) !== folder)
					rmSync(join(folder, "..", old), { recursive: true, force: true });
		},
		log: () =>
			readFileSync(logFile, "utf8").trim().split("\n").slice(-15).join("\n"),
	};
}

function asContainer(
	entry: Entry,
	env: Record<string, string>,
	port: number,
	root: string,
): Way {
	const { id } = entry.module;
	const image = imageOf(entry, root);
	const o = { image, port, env };
	return {
		isLike: (now) => "container" in now && now.like === likeOf(o, root),
		start: () => withDocker(root, () => startContainer(entry, o, root)),
		tidy: () => forgetOldImages(image, root),
		async note() {
			if (isInDocker(id, root) && !hasHeld(id, root))
				await withDocker(root, () => noteHeld(id, root));
		},
		log: () => logOf(id, root),
	};
}

/** Starts one app and comes back when it answers. One that runs with the same code and settings is left
 * alone; one that runs with others is replaced. */
export const startApp = (
	entry: Entry,
	profile: Profile,
	root = ROOT,
	o: {
		/** another port than its own: nobody who has it open reaches it */
		aside?: number;
		/** not where its data is: only move.ts says it */
		place?: Place;
	} = {},
) =>
	inTurn(entry.module.id, root, async (): Promise<Started> => {
		const { id, name } = entry.module;
		const port = o.aside ?? portOf(entry, root);
		if (!port) throw new Refusal(`${name} has no app to start.`);
		const settings = {
			...settingsOf(entry, profile, root),
			PUBLIC_URL: addressOf(port),
			VAPID_SUBJECT: "mailto:nobody@example.com",
		};
		const missing = missingKeys(entry.module, root);
		const place = o.place ?? placeOf(id, root);
		const way = (place === "docker" ? asContainer : asProcess)(
			entry,
			settings,
			port,
			root,
		);
		const all = allRunning(id, root);
		const [now] = all;
		if (all.length === 1 && way.isLike(now) && (await answers(port))) {
			await way.note?.();
			return { port, already: true, missing };
		}
		for (const one of all) await end(one, root);
		if (await isTaken(port))
			throw new Refusal(
				`Another program uses port ${port}, so ${name} cannot start. ${tryOut(root) ?? `Close it, or give ${name} another port: {"${id}": ${port + 500}} in .local/ports.json (then connect the assistant to the new address).`}`,
			);
		let first = place === "folder" && !existsSync(folderOf(id, root));
		let started = await way.start();
		if (started) {
			let until = Date.now() + STARTS_WITHIN_MS;
			while (Date.now() < until && stillRuns(started)) {
				if (await answers(port)) {
					// making a database leaves 300 MB behind in the process, for as long as it lives
					if (first) {
						first = false;
						await end(started, root);
						started = await way.start();
						if (!started) break;
						until = Date.now() + STARTS_WITHIN_MS;
						continue;
					}
					way.tidy();
					await way.note?.();
					return { port, already: false, missing };
				}
				await wait(150);
			}
		}
		const said = way.log();
		if (started) await end(started, root);
		throw new Refusal(`${name} did not start:\n${said}`);
	});

const stillRuns = (r: Running) => {
	if (!("container" in r)) return isRunning(r);
	const { running, fell } = stateOf(r.container);
	return running && !fell;
};

/** Asks an app to stop, and waits: its database closes by itself. Killed only if it does not. */
async function end(who: Running, root: string) {
	if ("container" in who) {
		await withDocker(root, () => stopContainer(who.container, root));
		return;
	}
	if (!isRunning(who)) return;
	if (isOutOfReach(who))
		throw new Refusal(
			`What runs on port ${who.port} was started where this command cannot see it: one of the two is in a sandbox. Nothing was touched, for two servers on the same data would break it. Run the same command outside of the sandbox of your assistant. If this folder is in a container that was started again since, nothing runs any more: remove its page in .local/run/ and the file pglite.lock beside its data in .data/, then again.`,
		);
	process.kill(who.pid, "SIGTERM");
	const until = Date.now() + STOPS_WITHIN_MS;
	while (isRunning(who)) {
		if (Date.now() > until) process.kill(who.pid, "SIGKILL");
		await wait(100);
	}
}

/** Stops one app. False: it was not running. */
export const stopApp = (id: string, root = ROOT) =>
	inTurn(id, root, async () => {
		const all = allRunning(id, root);
		for (const one of all) await end(one, root);
		rmSync(join(root, ".local", record(id)), { force: true });
		return all.length > 0;
	});
