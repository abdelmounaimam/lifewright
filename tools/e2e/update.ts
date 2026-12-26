// An update, for real: someone uses their copy, with an app they made, while the project goes on. A good
// version comes in and their data stays; one that breaks their app, or that changed the same file as they
// did, leaves everything as it was.
//
//   node tools/e2e/update.ts [--keep] [--docker: the app runs in Docker]
//
// It clones what is committed, into the folder for temporary files (TMPDIR to choose another one).

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { writeProfileFile } from "@lifewright/core/profile/server";

import { writeLocal } from "../lw/local.ts";
import type { Secrets } from "../lw/secrets.ts";
import { putPlan } from "../lw/test-plan.ts";
import { removeSets } from "./sets.ts";

const source = resolve(import.meta.dirname, "..", "..");
const base = mkdtempSync(join(tmpdir(), "lifewright-update-"));
const project = join(base, "project");
const mine = join(base, "mine");
const PORT = 3988;
const inDocker = process.argv.includes("--docker");
const set = `lifewright-e2e-${randomBytes(3).toString("hex")}`;
const env = {
	PATH: process.env.PATH,
	HOME: process.env.HOME,
	COMPOSE_PROJECT_NAME: set,
};

const started = Date.now();
const step = (what: string) =>
	console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${what}`);
function expect(ok: boolean, what: string) {
	if (!ok) throw new Error(`expected: ${what}`);
	step(`ok: ${what}`);
}
const run = (cwd: string, command: string, args: string[], more = {}) =>
	execFileSync(command, args, {
		cwd,
		encoding: "utf8",
		env: { ...env, ...more },
		stdio: ["ignore", "pipe", "inherit"],
	});
const lw = (cwd: string, ...args: string[]) =>
	run(cwd, process.execPath, ["tools/lw/lw.ts", ...args]);
/** A command that must fail: what it said. */
function refused(...args: string[]) {
	const r = spawnSync(process.execPath, ["tools/lw/lw.ts", ...args], {
		cwd: mine,
		encoding: "utf8",
		env,
	});
	if (r.status === 0) throw new Error(`expected a refusal: ${args.join(" ")}`);
	return r.stderr;
}
const git = (cwd: string, ...args: string[]) => run(cwd, "git", args).trim();
const install = (cwd: string) =>
	run(cwd, "pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);

function clone(from: string, to: string) {
	git(base, "clone", "-q", from, to);
	git(to, "config", "user.name", "Sam");
	git(to, "config", "user.email", "sam@lifewright.invalid");
}
function change(file: string, from: string, to: string) {
	const path = join(project, file);
	const text = readFileSync(path, "utf8");
	if (!text.includes(from)) throw new Error(`${file} has no "${from}"`);
	writeFileSync(path, text.replaceAll(from, to));
}
function release(version: string, what: string) {
	git(project, "add", "-A");
	git(project, "commit", "-q", "-m", what);
	git(project, "tag", version);
}

const address = `http://127.0.0.1:${PORT}`;
const answers = async () => {
	// not on a connection kept from the server before: that one is gone
	const r = await fetch(`${address}/api/version`, {
		headers: { connection: "close" },
	}).catch(() => null);
	return r?.ok ? ((await r.json()) as { id: string }).id : null;
};

try {
	clone(source, project);
	clone(project, mine);
	git(mine, "remote", "rename", "origin", "upstream");
	run(mine, "pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	putPlan(join(mine, "extensions", "my_garden"));
	lw(mine, "new", "garden", "--name", "Garden", "--tagline", "What grows.");
	install(mine);
	writeLocal(mine, "ports.json", { my_garden: PORT });
	writeProfileFile(mine, {
		version: 1,
		owner: "sam",
		people: {
			sam: {
				name: "Sam",
				language: "en",
				locale: "en-IE",
				timeZone: "Europe/Dublin",
				country: "IE",
				currency: "EUR",
			},
		},
		modules: ["my_garden"],
	});
	// the person writes in their notes while an update runs: here, each time their app is checked
	run(mine, "cp", ["-r", "templates/life", "life"]);
	const pkg = join(mine, "extensions", "my_garden", "package.json");
	writeFileSync(
		pkg,
		readFileSync(pkg, "utf8").replace(
			'"typecheck": "',
			'"typecheck": "echo met Ana >> ../../life/journal.md && ',
		),
	);
	const notes = () =>
		readFileSync(join(mine, "life", "journal.md"), "utf8").split("met Ana")
			.length - 1;
	git(mine, "add", "-A");
	git(mine, "commit", "-q", "-m", "Mine");
	lw(mine, "start", ...(inDocker ? ["--docker"] : []));
	const { codes } = JSON.parse(
		readFileSync(join(mine, ".local", "secrets.json"), "utf8"),
	) as Secrets;
	// an app that is not in the profile, in the same database
	const FOOD = 3989;
	const otherRuns = async () => {
		const until = Date.now() + 20_000;
		while (Date.now() < until) {
			const r = await fetch(`http://127.0.0.1:${FOOD}/api/health`).catch(
				() => null,
			);
			if (r?.ok) return true;
			await new Promise((done) => setTimeout(done, 200));
		}
		return false;
	};
	if (inDocker) {
		writeLocal(mine, "ports.json", { my_garden: PORT, food: FOOD });
		lw(mine, "start", "food");
	}
	const smoke = (...write: string[]) =>
		run(
			mine,
			process.execPath,
			["packages/app/scripts/smoke.mjs", address, ...write],
			{ ACCESS_CODE: codes.sam },
		);
	smoke("--write", "add_entry", '{"body":"planted basil"}');
	expect(lw(mine, "update").includes("Nothing new"), "nothing new yet");

	// a good version: another index in every app, and an app more, next to theirs in the list of packages
	change(
		"packages/app/src/server/migrations.ts",
		"];\n\n/** The frame's migrations",
		'\t{ name: "0099_new.sql", sql: "CREATE INDEX new_idx ON app_meta (updated_at);" },\n];\n\n/** The frame\'s migrations',
	);
	run(project, "pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	putPlan(join(project, "apps", "water"));
	lw(
		project,
		"new",
		"water",
		"--name",
		"Water",
		"--tagline",
		"Glasses.",
		"--core",
	);
	install(project);
	release("v0.1.0", "Water, a new app");
	const first = await answers();
	expect(
		lw(mine, "update").includes("Water, a new app"),
		"what is new is said first",
	);
	writeFileSync(join(mine, "unfinished.md"), "x");
	expect(
		refused("update", "--yes").includes("not committed"),
		"nothing starts on a copy with unfinished work",
	);
	unlinkSync(join(mine, "unfinished.md"));
	lw(mine, "update", "--yes");
	const second = await answers();
	expect(second !== null && second !== first, "the new version runs");
	if (inDocker)
		expect(await otherRuns(), "and what is not in the profile runs again");
	expect(lw(mine, "modules").includes("Water"), "with what is new");
	expect(lw(mine, "check", "my_garden").includes("all good"), "it works");
	lw(mine, "backup");
	const saved = () =>
		readFileSync(join(mine, "backups", "my_garden.ndjson"), "utf8");
	expect(
		saved().includes("planted basil") && saved().includes("0099_new.sql"),
		"their data is there, in the new version",
	);
	expect(
		git(mine, "status", "--porcelain") === "M life/journal.md",
		"everything is committed, but what they wrote meanwhile",
	);
	git(mine, "commit", "-qam", "Notes");
	expect(lw(mine, "update").includes("Nothing new"), "it is up to date");

	// a version that breaks the app they made
	const head = () => git(mine, "rev-parse", "HEAD");
	const before = head();
	change("packages/app/src/server/owner.ts", "currentOwner", "whoAsks");
	release("v0.2.0", "Another name");
	expect(
		refused("update", "--yes").includes("was not kept"),
		"a version that breaks their app is refused",
	);
	const others = () =>
		git(mine, "diff", "--stat", before, "--", ".", ":!backups", ":!life");
	expect(others() === "", "the copy is what it was");
	expect(notes() === 2, "with what they wrote meanwhile");
	expect((await answers()) !== null, "their app runs");
	git(mine, "commit", "-qam", "Notes");

	// one that passes every check, changes the tables, then does not run
	change("packages/app/src/server/owner.ts", "whoAsks", "currentOwner");
	change(
		"packages/app/src/server/migrations.ts",
		'\t{ name: "0099_new.sql"',
		'\t{ name: "0098_more.sql", sql: "CREATE INDEX more_idx ON app_meta (value);" },\n\t{ name: "0099_new.sql"',
	);
	change(
		"packages/app/src/nitro/boot.ts",
		"start(nitroApp);",
		"start(nitroApp);\n\t\tvoid server.getDatabase().then(() => process.exit(1));",
	);
	release("v0.3.0", "More");
	expect(
		refused("update", "--yes").includes("did not start"),
		"a version that does not run is refused",
	);
	if (inDocker) expect(await otherRuns(), "what is not in the profile runs");
	expect(others() === "", "the copy is what it was");
	expect(lw(mine, "check", "my_garden").includes("all good"), "their app runs");
	lw(mine, "backup");
	expect(
		saved().includes("planted basil") && !saved().includes("0098_more"),
		"on its tables of before, with their data",
	);
	git(mine, "add", "-A");
	git(mine, "commit", "-qm", "Notes");

	// a version that changed the same lines as they did
	change("README.md", "# Lifewright", "# Lifewright, again");
	release("v0.10.0", "Another title");
	writeFileSync(
		join(mine, "README.md"),
		readFileSync(join(mine, "README.md"), "utf8").replace(
			"# Lifewright",
			"# My life",
		),
	);
	git(mine, "commit", "-qam", "My title");
	expect(
		refused("update", "--yes").includes("both changed: README.md"),
		"a change on both sides is said, not guessed",
	);
	expect(git(mine, "status", "--porcelain") === "", "nothing is left halfway");
	expect((await answers()) !== null, "their app still runs");
	console.log("Updates: all good.");
} finally {
	try {
		lw(mine, "stop");
	} catch {
		// nothing was started
	}
	if (inDocker) removeSets([set]);
	if (!process.argv.includes("--keep"))
		rmSync(base, { recursive: true, force: true });
}
