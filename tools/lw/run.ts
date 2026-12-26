// The apps on this computer: `lw start`, `lw stop`. No Docker, no database to install: each app is one
// Node process with its own Postgres in a folder (.data/<id>), listening on this computer only.
//
// What runs is the built app, the same as on the internet, in a folder named after its sources
// (.running/<hash>). A build never touches the app that runs: it takes its place once it is ready, and a
// build that fails changes nothing.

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
	isRunning,
	type ProcessId,
	takeLock,
} from "@lifewright/core/process";
import { type Profile, usersOf } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { keysOf, missingKeys } from "./keys.ts";
import { readLocal, writeLocal } from "./local.ts";
import { lockDown } from "./personal.ts";
import { secretsFor } from "./secrets.ts";
import { Refusal, ROOT } from "./shell.ts";

const STARTS_WITHIN_MS = 40_000;
const STOPS_WITHIN_MS = 10_000;
const TURN_WITHIN_MS = 5 * 60_000;

type Running = ProcessId & {
	port: number;
	/** what it was started with: its code, the profile, its keys */
	like: string;
};

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export const hashOf = (text: string) =>
	createHash("sha256").update(text).digest("hex").slice(0, 16);

/** By number: "localhost" may be another address of this computer, where another program answers. */
export const addressOf = (port: number) => `http://127.0.0.1:${port}`;

const record = (id: string) => join("run", `${id}.json`);

/** The process that lw started for this app, if it still runs. */
export function runningApp(id: string, root = ROOT): Running | null {
	const r = readLocal<Running | null>(root, record(id), null);
	return r && isRunning(r) ? r : null;
}

/** Every app that runs from this copy, whatever the profile says now. */
export function runningApps(root = ROOT): string[] {
	const folder = join(root, ".local", "run");
	if (!existsSync(folder)) return [];
	return readdirSync(folder)
		.filter((f) => f.endsWith(".json"))
		.map((f) => f.slice(0, -".json".length))
		.filter((id) => runningApp(id, root));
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

/** One command at a time for each app: a second one waits for the first. */
export async function inTurn<T>(
	id: string,
	root: string,
	work: () => Promise<T>,
) {
	const until = Date.now() + TURN_WITHIN_MS;
	for (;;) {
		const lock = takeLock(join(root, ".local", "run", `${id}.lock`));
		if ("release" in lock) {
			try {
				return await work();
			} finally {
				lock.release();
			}
		}
		if (Date.now() > until)
			throw new Refusal(
				`Another command has been working on "${id}" for more than five minutes (process ${lock.heldBy.pid}).`,
			);
		await wait(250);
	}
}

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
	return {
		...keysOf(entry.module, root),
		NODE_ENV: "production",
		ACCESS_CODES: people.map((p) => `${p}:${secrets.codes[p]}`).join(","),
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

/** Starts one app and comes back when it answers. One that runs with the same code and settings is left
 * alone; one that runs with others is replaced. */
export const startApp = (
	entry: Entry,
	profile: Profile,
	root = ROOT,
	/** another port than its own: nobody who has it open reaches it */
	aside?: number,
) =>
	inTurn(entry.module.id, root, async (): Promise<Started> => {
		const { id, name } = entry.module;
		const port = aside ?? portOf(entry, root);
		if (!port) throw new Refusal(`${name} has no app to start.`);
		const settings = settingsOf(entry, profile, root);
		const missing = missingKeys(entry.module, root);
		const folder = builtApp(entry, root);

		mkdirSync(join(root, ".data"), { recursive: true });
		lockDown(root);
		const env = {
			...settings,
			PORT: String(port),
			// this computer only: nobody on the same Wi-Fi can reach it
			HOST: "127.0.0.1",
			PUBLIC_URL: addressOf(port),
			DATA_DIR: join(root, ".data", id),
			VAPID_SUBJECT: "mailto:nobody@example.com",
		};
		const like = hashOf(JSON.stringify([folder, env]));
		const now = runningApp(id, root);
		if (now?.like === like && (await answers(port)))
			return { port, already: true, missing };
		if (now) await end(now);
		if (await isTaken(port))
			throw new Refusal(
				`Another program uses port ${port}, so ${name} cannot start. Close it, or give ${name} another port: {"${id}": ${port + 500}} in .local/ports.json (then connect the assistant to the new address).`,
			);

		const logFile = join(root, ".local", "run", `${id}.log`);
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
		if (who) {
			writeLocal(root, record(id), { ...who, port, like } satisfies Running);
			const until = Date.now() + STARTS_WITHIN_MS;
			while (Date.now() < until && isRunning(who)) {
				if (await answers(port)) {
					for (const old of readdirSync(join(folder, "..")))
						if (join(folder, "..", old) !== folder)
							rmSync(join(folder, "..", old), { recursive: true, force: true });
					return { port, already: false, missing };
				}
				await wait(150);
			}
			await end(who);
		}
		const said = readFileSync(logFile, "utf8").trim().split("\n");
		throw new Refusal(`${name} did not start:\n${said.slice(-15).join("\n")}`);
	});

/** Asks a process to stop, and waits: its database closes by itself. Killed only if it does not. */
async function end(who: ProcessId) {
	if (!isRunning(who)) return;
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
		const now = runningApp(id, root);
		if (now) await end(now);
		rmSync(join(root, ".local", record(id)), { force: true });
		return now !== null;
	});
