// The apps on this computer: `lw start`, `lw stop`. No Docker, no database to install: each app is one
// Node process with its own Postgres in a folder (.data/<id>), listening on this computer only.
//
// What is started is the built app, the same that runs on the internet, built again when its code
// changed.

import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { secretsFor } from "./secrets.ts";
import { read, Refusal, ROOT } from "./shell.ts";

const RUN = join(".local", "run");
const SERVER = join(".output", "server", "index.mjs");
const STARTS_WITHIN_MS = 40_000;

type Running = { pid: number; port: number };

const recordOf = (root: string, id: string) => join(root, RUN, `${id}.json`);
const logOf = (root: string, id: string) => join(root, RUN, `${id}.log`);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const addressOf = (port: number) => `http://localhost:${port}`;

const isAlive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/**
 * The process that lw started for this app, if it still runs. The number alone proves nothing: after a
 * restart of the computer it may be another program, so what the process runs is checked too.
 */
export function runningApp(id: string, root = ROOT): Running | null {
	const file = recordOf(root, id);
	if (!existsSync(file)) return null;
	const record = JSON.parse(readFileSync(file, "utf8")) as Running;
	const ours =
		isAlive(record.pid) &&
		(process.platform === "win32"
			? read("tasklist", ["/FI", `PID eq ${record.pid}`, "/NH"])
			: read("ps", ["-o", "args=", "-p", String(record.pid)])
		)?.includes(process.platform === "win32" ? "node" : SERVER);
	if (ours) return record;
	rmSync(file);
	return null;
}

/** Whether an app answers on this port. */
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

/** Whether anything at all listens on this port of this computer. */
const isTaken = (port: number) =>
	new Promise<boolean>((done) => {
		const socket = connect({ port, host: "127.0.0.1" });
		socket.once("connect", () => {
			socket.destroy();
			done(true);
		});
		socket.once("error", () => done(false));
	});

const SKIP = new Set([
	"node_modules",
	".output",
	".data",
	".tanstack",
	".nitro",
]);

/** When something under this path last changed. */
function changedAt(path: string): number {
	const stat = statSync(path);
	if (!stat.isDirectory()) return stat.mtimeMs;
	let latest = 0;
	for (const name of readdirSync(path))
		if (!SKIP.has(name)) latest = Math.max(latest, changedAt(join(path, name)));
	return latest;
}

/** Whether the app must be built: never built, or its code, its name or the shared code changed since. */
export function needsBuild(entry: Entry, root = ROOT): boolean {
	const built = join(root, entry.path, SERVER);
	if (!existsSync(built)) return true;
	const at = statSync(built).mtimeMs;
	return [entry.path, "packages", "pnpm-lock.yaml"].some(
		(p) => changedAt(join(root, p)) > at,
	);
}

function build(entry: Entry, root: string) {
	const run = spawnSync("pnpm", ["run", "build"], {
		cwd: join(root, entry.path),
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		shell: process.platform === "win32",
	});
	if (run.status === 0) return;
	const end = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n");
	throw new Refusal(
		`${entry.module.name} could not be built:\n${end.slice(-25).join("\n")}`,
	);
}

/** Starts one app and comes back when it answers. An app that already runs is left alone. */
export async function startApp(
	entry: Entry,
	profile: Profile,
	root = ROOT,
): Promise<{ port: number; code: string; already: boolean }> {
	const { id, name, app } = entry.module;
	if (!app) throw new Refusal(`${name} has no app to start.`);
	const people = Object.keys(profile.people);
	const secrets = secretsFor(people, [id], root);
	const code = secrets.codes[profile.owner];
	const stale = needsBuild(entry, root);
	const now = runningApp(id, root);
	if (now && !stale && (await answers(now.port)))
		return { port: now.port, code, already: true };
	// a build replaces the files of the running server under its feet: it stops first
	if (now) await stopApp(id, root);
	if (await isTaken(app.port))
		throw new Refusal(
			`Port ${app.port} is used by another program, ${name} cannot start there. Close it, or change "port" in ${entry.path}/module.json.`,
		);
	if (stale) build(entry, root);

	mkdirSync(join(root, RUN), { recursive: true });
	const log = openSync(logOf(root, id), "w", 0o600);
	const child = spawn(process.execPath, [join(root, entry.path, SERVER)], {
		cwd: join(root, entry.path),
		detached: true,
		stdio: ["ignore", log, log],
		windowsHide: true,
		env: {
			PATH: process.env.PATH,
			HOME: process.env.HOME,
			NODE_ENV: "production",
			PORT: String(app.port),
			// this computer only: nobody on the same Wi-Fi can reach it
			HOST: "127.0.0.1",
			PUBLIC_URL: addressOf(app.port),
			DATA_DIR: join(root, ".data", id),
			ACCESS_CODES: people.map((p) => `${p}:${secrets.codes[p]}`).join(","),
			SESSION_SECRET: secrets.sessions[id],
			LIFEWRIGHT_PROFILE: JSON.stringify(profile),
			VAPID_PUBLIC_KEY: secrets.vapid.publicKey,
			VAPID_PRIVATE_KEY: secrets.vapid.privateKey,
			VAPID_SUBJECT: "mailto:nobody@example.com",
		},
	});
	child.unref();
	if (!child.pid) throw new Refusal(`${name} could not start.`);
	writeFileSync(
		recordOf(root, id),
		JSON.stringify({ pid: child.pid, port: app.port } satisfies Running),
	);

	const until = Date.now() + STARTS_WITHIN_MS;
	while (Date.now() < until) {
		if (await answers(app.port))
			return { port: app.port, code, already: false };
		if (!isAlive(child.pid)) break;
		await wait(200);
	}
	await stopApp(id, root);
	const end = readFileSync(logOf(root, id), "utf8").trim().split("\n");
	throw new Refusal(`${name} did not start:\n${end.slice(-15).join("\n")}`);
}

/** Stops one app. False: it was not running. */
export async function stopApp(id: string, root = ROOT): Promise<boolean> {
	const now = runningApp(id, root);
	if (!now) return false;
	process.kill(now.pid, "SIGTERM");
	for (let i = 0; i < 50 && isAlive(now.pid); i++) await wait(100);
	if (isAlive(now.pid)) process.kill(now.pid, "SIGKILL");
	rmSync(recordOf(root, id), { force: true });
	return true;
}
