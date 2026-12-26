// The promise of the project, checked for real: from a fresh clone to an app that runs, with the same
// commands the assistant uses. Clone, install, profile, new app, start, sign in, connector, a write
// seen on an open screen, a second person who sees nothing, stop.
//
//   node tools/e2e/from-nothing.ts [--keep]
//
// It clones what is committed, into the folder for temporary files (TMPDIR to choose another one).

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { writeProfileFile } from "@lifewright/core/profile/server";

import type { Secrets } from "../lw/secrets.ts";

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

function expect(ok: boolean, what: string) {
	if (!ok) throw new Error(`expected: ${what}`);
	step(`ok: ${what}`);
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
	lw("new", "garden", "--name", "Garden", "--tagline", "What grows.");
	run("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
	writeProfileFile(root, {
		version: 1,
		assistant: { name: "Ada" },
		owner: "sam",
		people: {
			sam: { ...person("Sam"), modules: { garden: { linesPerDay: 3 } } },
			kim: person("Kim"),
		},
		modules: ["garden"],
	});
	expect(lw("profile", "check").includes("is right"), "the profile is right");
	run("pnpm", ["--filter", "garden", "test"]);
	expect(true, "the new app passes its own tests");

	lw("start");
	expect(
		lw("status").includes("Garden (garden, http://localhost:3301)"),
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
			"http://localhost:3301",
			"--write",
			"add_entry",
			'{"body":"planted basil"}',
		],
		{ ACCESS_CODE: codes.sam, OTHER_CODE: codes.kim },
	);
	expect(/all good/i.test(smoke), "sign in, connector, live screen, privacy");

	// a phone left on the app: its open screen must not hold the server back
	const address = "http://localhost:3301";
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
			join(root, ".local", "run", "garden.log"),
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
