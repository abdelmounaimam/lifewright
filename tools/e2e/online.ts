// The path to the internet, for real: an app made and used on this computer goes to a new project on
// Railway with what it holds, is used there, saved, broken, brought back, changed, and found again from
// another computer. Then the project is deleted.
//
//   node tools/e2e/online.ts [--keep] [--workspace "<name>"]
//
// It needs a Railway account signed in on this computer, and costs a few cents: run by hand, never by the
// checks. It only touches the project it makes, whose name starts with "lifewright-test-".

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Hosting } from "@lifewright/core/hosting";
import type { ProfileInput } from "@lifewright/core/profile";
import { writeProfileFile } from "@lifewright/core/profile/server";

import { writeLocal } from "../lw/local.ts";
import type { Secrets } from "../lw/secrets.ts";
import { putPlan } from "../lw/test-plan.ts";

const { values: options } = parseArgs({
	options: { keep: { type: "boolean" }, workspace: { type: "string" } },
});
const source = resolve(import.meta.dirname, "..", "..");
const base = mkdtempSync(join(tmpdir(), "lifewright-online-"));
const first = join(base, "first");
const second = join(base, "second");
const project = `lifewright-test-${randomBytes(3).toString("hex")}`;
const env = { PATH: process.env.PATH, HOME: process.env.HOME };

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
const json = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const hosting = (cwd: string) =>
	json<Hosting>(join(cwd, "profile", "hosting.json"));

function clone(to: string, from: string) {
	run(base, "git", ["clone", "-q", from, to]);
	run(to, "git", ["config", "user.name", "Sam"]);
	run(to, "git", ["config", "user.email", "sam@lifewright.invalid"]);
}
const install = (cwd: string) =>
	run(cwd, "pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);

/** A person in the app, by its address: signed in, with the cookie of a browser. */
async function browser(address: string, code: string) {
	const res = await fetch(`${address}/api/access`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: address },
		body: JSON.stringify({ code }),
	});
	if (!res.ok) throw new Error(`sign in answered ${res.status}`);
	return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const place = {
	language: "en",
	locale: "en-GB",
	timeZone: "Europe/Lisbon",
	country: "PT",
	currency: "EUR",
};

try {
	clone(first, source);
	run(first, "git", ["remote", "remove", "origin"]);
	run(first, "pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	putPlan(join(first, "extensions", "my_garden"));
	lw(first, "new", "garden", "--name", "Garden", "--tagline", "What grows.");
	install(first);
	writeLocal(first, "ports.json", { my_garden: 3987 });
	const profile: ProfileInput = {
		version: 1,
		owner: "sam",
		people: { sam: { name: "Sam", ...place }, kim: { name: "Kim", ...place } },
		modules: ["my_garden"],
	};
	writeProfileFile(first, profile);
	run(first, "git", ["add", "-A"]);
	run(first, "git", ["commit", "-q", "-m", "Mine"]);
	lw(first, "start");
	const { codes } = json<Secrets>(join(first, ".local", "secrets.json"));
	const smoke = (address: string, ...write: string[]) =>
		run(
			first,
			process.execPath,
			["packages/app/scripts/smoke.mjs", address, ...write],
			{ ACCESS_CODE: codes.sam, OTHER_CODE: codes.kim },
		);
	smoke(
		"http://127.0.0.1:3987",
		"--write",
		"add_entry",
		'{"body":"planted basil"}',
	);
	step("an app with something in it, on this computer");

	const args = options.workspace ? ["--workspace", options.workspace] : [];
	const said = lw(first, "deploy", "--project", project, ...args);
	expect(/\(\d+ rows/.test(said), "it is online with what it held");
	const url = hosting(first).apps.my_garden.url ?? "";
	expect(url.startsWith("https://"), "at an https address");
	expect(lw(first, "status").includes(url), "the assistant is told where");
	expect(lw(first, "check", "my_garden").includes("all good"), "it works");
	expect(
		lw(first, "start").includes("on the internet"),
		"nothing starts here any more",
	);
	expect(
		readdirSync(join(first, ".data")).every((f) =>
			f.includes(".before-online-"),
		),
		"the folder of this computer is set aside",
	);
	expect(Boolean(await browser(url, codes.kim)), "the same code opens it");
	const open = await fetch(`${url}/api/backup`);
	expect(open.status === 401, "its backup is closed to others");

	// an older list of places comes back from git, and this computer has an app again: it does not win
	const places = readFileSync(join(first, "profile", "hosting.json"), "utf8");
	writeFileSync(
		join(first, "profile", "hosting.json"),
		places.replace('"live": true', '"live": false'),
	);
	lw(first, "start");
	const kept = spawnSync(process.execPath, ["tools/lw/lw.ts", "deploy"], {
		cwd: first,
		encoding: "utf8",
		env,
	});
	expect(
		kept.status !== 0 && kept.stderr.includes("does not have"),
		"an empty app of this computer does not replace what is online",
	);
	expect(
		(await fetch("http://127.0.0.1:3987/api/health")).ok,
		"it goes on here",
	);
	lw(first, "stop");
	writeFileSync(join(first, "profile", "hosting.json"), places);

	lw(first, "backup");
	const file = join(first, "backups", "my_garden.ndjson");
	const saved = readFileSync(file, "utf8");
	expect(saved.includes("planted basil"), "a backup has what was written");
	const lines = saved.split("\n");
	const changed = join(first, "changed.ndjson");
	writeFileSync(
		changed,
		lines.map((l) => l.replace("planted basil", "pulled out")).join("\n"),
	);
	lw(first, "restore", "my_garden", "--from", "changed.ndjson", "--yes");
	lw(first, "backup");
	expect(
		readFileSync(file, "utf8").includes("pulled out"),
		"a restore replaces what it held",
	);
	lw(first, "restore", "my_garden", "--from", "HEAD~1", "--yes");
	lw(first, "backup");
	expect(
		readFileSync(file, "utf8").split("\n").slice(1).join("\n") ===
			lines.slice(1).join("\n"),
		"the day before comes back, row for row",
	);

	// an answer changes: the settings alone, no new build
	const version = async () =>
		((await (await fetch(`${url}/api/version`)).json()) as { id: string }).id;
	const before = await version();
	writeProfileFile(first, {
		...profile,
		people: { ...profile.people, lee: { name: "Lee", ...place } },
	});
	lw(first, "deploy");
	const { codes: now } = json<Secrets>(join(first, ".local", "secrets.json"));
	expect(Boolean(await browser(url, now.lee)), "someone new can come in");
	expect((await version()) === before, "without building it again");

	// a new version that does not build leaves the one that runs
	const contract = join(first, "extensions/my_garden/src/log/contract.ts");
	const good = readFileSync(contract, "utf8");
	writeFileSync(contract, "export const broken = (");
	const failed = spawnSync(process.execPath, ["tools/lw/lw.ts", "deploy"], {
		cwd: first,
		encoding: "utf8",
		env,
	});
	expect(
		failed.status !== 0 && failed.stderr.includes("it still runs"),
		"a version that does not build is refused",
	);
	expect((await version()) === before, "what ran before still runs");
	writeFileSync(contract, good);
	lw(first, "deploy");
	expect(
		(await version()) === before,
		"back to the code of before: nothing to send",
	);
	writeFileSync(contract, `${good}\n// a new version\n`);
	lw(first, "deploy");
	expect((await version()) !== before, "a new version takes its place");
	expect(lw(first, "check", "my_garden").includes("all good"), "it works");

	// another computer: the private copy, and the person signed in at Railway
	run(first, "git", ["add", "-A", "--", "profile", "extensions"]);
	run(first, "git", ["commit", "-q", "-m", "Online"]);
	clone(second, first);
	cpSync(join(first, "node_modules"), join(second, "node_modules"), {
		recursive: true,
		verbatimSymlinks: true,
	});
	install(second);
	expect(!existsSync(join(second, ".local", "secrets.json")), "a new computer");
	expect(
		lw(second, "code") === lw(first, "code"),
		"it finds the codes of the person",
	);
	// this one made its own codes before it knew
	writeLocal(second, "secrets.json", {
		codes: { sam: "made-here-for-nothing" },
	});
	expect(lw(second, "code") === lw(first, "code"), "even when it had others");
	lw(second, "backup");
	expect(
		readFileSync(join(second, "backups", "my_garden.ndjson"), "utf8").includes(
			"planted basil",
		),
		"and what the app holds",
	);
	console.log("From this computer to the internet and back: all good.");
} finally {
	try {
		lw(first, "stop");
	} catch {
		// nothing runs
	}
	const made = existsSync(join(first, "profile", "hosting.json"))
		? hosting(first).project
		: null;
	if (options.keep) console.log(`Kept: ${base}, project ${project} (${made})`);
	else {
		if (made) {
			const all = JSON.parse(run(base, "railway", ["list", "--json"])) as {
				id: string;
				name: string;
			}[];
			// the id we made and the name we gave: nothing else is ever deleted
			if (all.some((p) => p.id === made && p.name === project)) {
				run(base, "railway", ["delete", "--project", made, "--yes", "--json"]);
				console.log(`Project ${project} deleted.`);
			}
		}
		rmSync(base, { recursive: true, force: true });
	}
}
