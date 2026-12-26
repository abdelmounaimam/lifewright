// The promise of the project, checked for real: from a fresh clone to an app that runs, with the same
// commands the assistant uses. Clone, install, profile, new app, start, sign in, connector, a write
// seen on an open screen, a second person who sees nothing, stop.
//
//   node tools/e2e/from-nothing.ts [--keep]
//
// It clones what is committed, into the folder for temporary files (TMPDIR to choose another one).

import { execFile, execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import type { ProfileInput } from "@lifewright/core/profile";
import { writeProfileFile } from "@lifewright/core/profile/server";

import { writeLocal } from "../lw/local.ts";
import type { Secrets } from "../lw/secrets.ts";
import { putPlan } from "../lw/test-plan.ts";

const source = resolve(import.meta.dirname, "..", "..");
const root = mkdtempSync(join(tmpdir(), "lifewright-e2e-"));
const env = { PATH: process.env.PATH, HOME: process.env.HOME };

const started = Date.now();
const step = (what: string) =>
	console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${what}`);
const run = (command: string, args: string[], more = {}) =>
	execFileSync(command, args, {
		cwd: root,
		encoding: "utf8",
		env: { ...env, ...more },
		stdio: ["ignore", "pipe", "inherit"],
	});
const lw = (...args: string[]) =>
	run(process.execPath, ["tools/lw/lw.ts", ...args]);

const lwAside = (...args: string[]) =>
	promisify(execFile)(process.execPath, ["tools/lw/lw.ts", ...args], {
		cwd: root,
		env,
	});

async function assertRefused(what: () => unknown, said: string) {
	try {
		await what();
	} catch {
		return step(`ok: ${said}`);
	}
	throw new Error(`expected: ${said}`);
}

function expect(ok: boolean, what: string) {
	if (!ok) throw new Error(`expected: ${what}`);
	step(`ok: ${what}`);
}

/** The port of the first app someone makes, or another one when this computer uses it already. */
async function portToUse() {
	const free = (port: number) =>
		new Promise<boolean>((done) => {
			const probe = createServer().once("error", () => done(false));
			probe.listen(port, () => probe.close(() => done(true)));
		});
	for (let port = 3401; ; port += 100) if (await free(port)) return port;
}

const person = (name: string) => ({
	name,
	language: "en",
	locale: "en-CA",
	timeZone: "America/Toronto",
	country: "CA",
	currency: "CAD",
});

try {
	run("git", ["clone", "-q", source, root]);
	expect(
		lw("status").includes("belongs to nobody yet"),
		"a fresh copy says so",
	);

	run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	step("installed");
	const garden = ["garden", "--name", "Garden", "--tagline", "What grows."];
	await assertRefused(
		() => lw("new", ...garden),
		"nothing is built before it is thought through",
	);
	putPlan(join(root, "extensions", "my_garden"));
	lw("new", ...garden);
	run("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
	const profile: ProfileInput = {
		version: 1,
		assistant: { name: "Ada" },
		owner: "sam",
		people: {
			sam: { ...person("Sam"), modules: { my_garden: { linesPerDay: 3 } } },
			kim: person("Kim"),
		},
		modules: ["my_garden"],
	};
	writeProfileFile(root, profile);
	expect(lw("profile", "check").includes("is right"), "the profile is right");
	run("pnpm", ["--filter", "my_garden", "test"]);
	expect(true, "the new app passes its own tests");

	const port = await portToUse();
	const address = `http://127.0.0.1:${port}`;
	if (port !== 3401) writeLocal(root, "ports.json", { my_garden: port });

	// two conversations that start it at the same moment: one server, never two on one database
	await Promise.all([lwAside("start"), lwAside("start")]);
	expect(
		lw("status").includes(`Garden (my_garden, ${address})`),
		"the app runs, and the assistant is told where",
	);
	expect(lw("start").includes("already running"), "a second start is harmless");

	const { codes } = JSON.parse(
		readFileSync(join(root, ".local", "secrets.json"), "utf8"),
	) as Secrets;
	const smoke = run(
		process.execPath,
		[
			"packages/app/scripts/smoke.mjs",
			address,
			"--write",
			"add_entry",
			'{"body":"planted basil"}',
		],
		{ ACCESS_CODE: codes.sam, OTHER_CODE: codes.kim },
	);
	expect(/all good/i.test(smoke), "sign in, connector, live screen, privacy");

	// a build that fails leaves the app that runs alone, and is not started the next time
	const app = join(root, "extensions", "my_garden");
	const pid = () =>
		readFileSync(join(root, ".local", "run", "my_garden.json"), "utf8");
	const before = pid();
	writeFileSync(
		join(app, "src", "log", "contract.ts"),
		"export const broken = (",
	);
	for (const time of ["first", "second"])
		await assertRefused(
			() => lw("start"),
			`a broken build is refused (${time} time)`,
		);
	expect(pid() === before, "what ran before still runs");
	copyFileSync(
		join(root, "templates", "app", "src", "log", "contract.ts"),
		join(app, "src", "log", "contract.ts"),
	);

	// someone new at home: the app starts again with them
	const { kim } = profile.people;
	writeProfileFile(root, {
		...profile,
		people: { ...profile.people, lee: { ...kim, name: "Lee" } },
	});
	expect(
		!lw("start").includes("already running"),
		"a changed profile is applied",
	);
	expect(pid() !== before, "by a new server");
	expect(lw("check", "my_garden").includes("all good"), "lw check agrees");

	// what the app holds is saved, lost, and brought back
	run("git", ["config", "user.name", "Sam"]);
	run("git", ["config", "user.email", "sam@lifewright.invalid"]);
	run("git", ["remote", "remove", "origin"]);
	expect(lw("status").includes("my_garden (never)"), "a backup is asked for");
	expect(lw("backup").includes("on this computer only"), "a backup is kept");
	expect(!lw("status").includes("Not saved"), "and not asked for again");
	const saved = readFileSync(join(root, "backups", "my_garden.ndjson"), "utf8");
	expect(saved.includes("planted basil"), "with what was written");
	lw("stop");
	rmSync(join(root, ".data"), { recursive: true });
	await assertRefused(
		() => lw("restore", "my_garden"),
		"a restore waits for a yes",
	);
	// the app is stopped: it runs for the time of the command
	lw("restore", "my_garden", "--from", "HEAD", "--yes");
	expect(!lw("status").includes("http://"), "it is stopped again");
	const content = (text: string) => text.split("\n").slice(1).join("\n");
	const now = () =>
		readFileSync(join(root, "backups", "my_garden.ndjson"), "utf8");
	lw("backup");
	expect(content(now()) === content(saved), "everything is back");

	// a new computer: the app never starts empty over its backup
	rmSync(join(root, ".data"), { recursive: true });
	expect(lw("start").includes("is back"), "a new computer gets its backup");
	lw("backup");
	expect(content(now()) === content(saved), "whole");
	const [head] = saved.split("\n");
	const { tables } = JSON.parse(head) as { tables: Record<string, string[]> };
	const none = Object.fromEntries(Object.keys(tables).map((t) => [t, 0]));
	writeFileSync(
		join(root, "emptied.ndjson"),
		`${head}\n${JSON.stringify({ end: none })}\n`,
	);
	lw("restore", "my_garden", "--from", "emptied.ndjson", "--yes");
	await assertRefused(
		() => lw("backup"),
		"an app that lost everything is not saved over its backup",
	);
	expect(content(now()) === content(saved), "the backup is still there");
	lw("restore", "my_garden", "--yes");
	lw("backup");
	expect(content(now()) === content(saved), "and brings everything back");

	// a phone left on the app: its open screen must not hold the server back
	const signedIn = await fetch(`${address}/api/access`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: address },
		body: JSON.stringify({ code: codes.sam }),
	});
	const cookie = (signedIn.headers.get("set-cookie") ?? "").split(";")[0];
	const screen = await fetch(`${address}/api/live`, { headers: { cookie } });
	expect(screen.status === 200, "a screen stays open");
	const asked = Date.now();
	expect(lw("stop").includes("stopped"), "it stops");
	expect(Date.now() - asked < 3000, "it stops by itself, it is not killed");
	await screen.body?.cancel().catch(() => {});
	console.log("From nothing to a running app: all good.");
} catch (e) {
	try {
		copyFileSync(
			join(root, ".local", "run", "my_garden.log"),
			join(tmpdir(), "lifewright-e2e.log"),
		);
	} catch {
		// the app never started: there is no log
	}
	throw e;
} finally {
	try {
		lw("stop");
	} catch {
		// nothing was started
	}
	if (!process.argv.includes("--keep"))
		rmSync(root, { recursive: true, force: true });
}
