// "Erase all this", for real: an app that runs, a word written in it, its backups old and new, then
// `lw erase --everything`. Afterwards the word is nowhere, and what is beside the folder is untouched.
//
//   node tools/e2e/erase.ts [--docker]
//
// It clones what is committed. With --docker the app goes on in Docker, in a set whose name starts with
// "lifewright-e2e-": then what the folder held before, and what Docker holds, both have the word.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { writeProfileFile } from "@lifewright/core/profile/server";

import { writeLocal } from "../lw/local.ts";
import { anyPort } from "../lw/run.ts";
import type { Secrets } from "../lw/secrets.ts";
import { putPlan } from "../lw/test-plan.ts";
import { connectTo } from "./assistant.ts";
import { labelled, linesOf, removeSets } from "./sets.ts";

const inDocker = process.argv.includes("--docker");
const WORD = "tangerine";
const source = resolve(import.meta.dirname, "..", "..");
const parent = mkdtempSync(join(tmpdir(), "lifewright-erase-"));
const root = join(parent, "my life");
const beside = join(parent, "beside");
const set = `lifewright-e2e-${randomBytes(3).toString("hex")}`;
const env = {
	PATH: process.env.PATH,
	HOME: process.env.HOME,
	COMPOSE_PROJECT_NAME: set,
};

const started = Date.now();
function expect(ok: boolean, what: string, said = "") {
	if (!ok) throw new Error(`expected: ${what}\n${said}`);
	console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ok: ${what}`);
}
const run = (command: string, args: string[], cwd = root) =>
	execFileSync(command, args, {
		cwd,
		encoding: "utf8",
		env,
		maxBuffer: 64 * 1024 * 1024,
		stdio: ["ignore", "pipe", "inherit"],
	});
const lw = (...args: string[]) =>
	run(process.execPath, ["tools/lw/lw.ts", ...args]);
const holding = (folder: string) =>
	linesOf(
		spawnSync("grep", ["-rlai", WORD, folder], { encoding: "utf8" }).stdout,
	);
const ofSet = (kind: string, ...format: string[]) =>
	linesOf(run("docker", [kind, "ls", "-q", ...format], parent));

try {
	mkdirSync(beside);
	writeFileSync(join(beside, "kept.txt"), WORD);
	run("git", ["clone", "-q", source, root], parent);
	putPlan(join(root, "extensions", "my_garden"));
	run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	lw("new", "garden", "--name", "Garden", "--tagline", "What grows.");
	run("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
	writeProfileFile(root, {
		version: 1,
		owner: "sam",
		people: {
			sam: {
				name: "Sam",
				language: "en",
				locale: "en-CA",
				timeZone: "America/Toronto",
				country: "CA",
				currency: "CAD",
				principles: [`never a ${WORD}`],
			},
		},
		modules: ["my_garden"],
	});
	mkdirSync(join(root, "life"));
	writeFileSync(join(root, "life", "journal.md"), WORD);
	symlinkSync(beside, join(root, "life", "photos"));
	run("git", ["config", "user.name", "Sam"]);
	run("git", ["config", "user.email", "sam@lifewright.invalid"]);
	run("git", ["remote", "remove", "origin"]);
	const port = await anyPort();
	writeLocal(root, "ports.json", { my_garden: port });

	const write = async () => {
		const { codes } = JSON.parse(
			readFileSync(join(root, ".local", "secrets.json"), "utf8"),
		) as Secrets;
		const assistant = await connectTo(`http://127.0.0.1:${port}`, codes.sam);
		await assistant.ask("add_entry", { body: `planted a ${WORD}` });
	};
	lw("start");
	await write();
	lw("backup");
	await write();
	lw("backup");
	if (inDocker) {
		lw("start", "--docker");
		await write();
		// of another project that happens to have the same name: not ours
		const other = ["--label", labelled(set).slice("label=".length)];
		run("docker", ["volume", "create", ...other, `${set}_other`], parent);
	}
	const before = holding(root).map((f) => f.slice(root.length + 1));
	expect(
		["profile/", "life/", "backups/", ".local/", ".data/"].every((folder) =>
			before.some((f) => f.startsWith(folder)),
		),
		`the word is in ${before.length} files, in the profile, the notes, the data and the backups`,
		before.join("\n"),
	);

	const dry = lw("erase", "--everything");
	expect(
		/Nothing is deleted yet/.test(dry) &&
			/stopped: my_garden/.test(dry) &&
			/photos leads to/.test(dry) &&
			(!inDocker || dry.includes(`${set}_database`)) &&
			holding(root).length >= before.length,
		"it says what would go, and deletes nothing",
		dry,
	);
	const wrong = spawnSync(
		process.execPath,
		["tools/lw/lw.ts", "erase", "--everything", "--yes", "yes"],
		{ cwd: root, env, encoding: "utf8" },
	);
	expect(
		wrong.status === 1 && existsSync(join(root, "life")),
		"a yes that does not name the folder does nothing",
	);

	const done = lw("erase", "--everything", "--yes", basename(root));
	expect(done.includes("Erased."), "it is erased", done);
	expect(readdirSync(root).length === 0, "the folder is empty");
	expect(
		holding(parent).join() === join(beside, "kept.txt"),
		"the word is nowhere but in the folder beside, which a link led to",
		holding(parent).join("\n"),
	);
	expect(
		!(await fetch(`http://127.0.0.1:${port}`).catch(() => null)),
		"nothing answers any more",
	);
	if (inDocker) {
		const of = ["--filter", labelled(set)];
		expect(
			ofSet("container", "-a", ...of).length === 0 &&
				ofSet("network", ...of).length === 0 &&
				ofSet("image", "--filter", `reference=${set}-*`).length === 0,
			"Docker has no container, no network and no image of it",
		);
		expect(
			ofSet("volume", ...of).join() === `${set}_other`,
			"nor its volumes: the one of another project is still there",
		);
	}
	console.log(`Erased${inDocker ? ", in Docker too" : ""}: all good.`);
} finally {
	if (existsSync(join(root, "tools", "lw", "lw.ts")))
		spawnSync(process.execPath, ["tools/lw/lw.ts", "stop"], { cwd: root, env });
	if (inDocker) removeSets([set]);
	rmSync(parent, { recursive: true, force: true });
}
