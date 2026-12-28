import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
	identify,
	isOutOfReach,
	isRunning,
	takeLock,
} from "./process.server.ts";

const folder = mkdtempSync(join(tmpdir(), "lifewright-lock-"));
after(() => rmSync(folder, { recursive: true, force: true }));

test("a process is known by its number and the moment it started", () => {
	const me = identify();
	assert.ok(me);
	assert.equal(isRunning(me), true);
	assert.deepEqual(identify(), me);
	// the same number, later given to another program
	assert.equal(isRunning({ pid: me.pid, start: "before" }), false);
	const { pid } = spawnSync(process.execPath, ["-e", ""]);
	assert.equal(identify(pid), null);
});

test("a lock is held once, given back, and taken over from a process that is gone", () => {
	const file = join(folder, "a.lock");
	const first = takeLock(file);
	assert.ok("release" in first);
	const second = takeLock(file);
	assert.ok("heldBy" in second && second.heldBy.pid === process.pid);
	first.release();
	assert.equal(existsSync(file), false);
	for (const left of ['{"pid":1,"start":"long ago"}', "half a fi"]) {
		writeFileSync(file, left);
		const lock = takeLock(file);
		assert.ok("release" in lock);
		lock.release();
	}
});

test("many processes at once on an abandoned lock: one at a time gets it", async () => {
	const file = join(folder, "b.lock");
	const inside = join(folder, "inside");
	writeFileSync(file, '{"pid":1,"start":"long ago"}');
	const worker = `
		import { mkdirSync, rmdirSync } from "node:fs";
		import { takeLock } from ${JSON.stringify(new URL("./process.server.ts", import.meta.url).href)};
		for (let turns = 0; turns < 5; ) {
			const lock = takeLock(${JSON.stringify(file)});
			if ("release" in lock) {
				mkdirSync(${JSON.stringify(inside)}); // throws when another one is inside
				rmdirSync(${JSON.stringify(inside)});
				lock.release();
				turns++;
			} else await new Promise((r) => setTimeout(r, 2));
		}`;
	const codes = await Promise.all(
		Array.from(
			{ length: 6 },
			() =>
				new Promise((done) => {
					spawn(process.execPath, ["--input-type=module", "-e", worker], {
						stdio: ["ignore", "ignore", "inherit"],
					}).on("exit", done);
				}),
		),
	);
	assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
});

/** A command in a sandbox, as assistants make them: processes and a network of its own, and the same files. */
const sandbox = ["-r", "-p", "-n", "-f", "--mount-proc", "--kill-child"];
const canSandbox =
	process.platform === "linux" &&
	spawnSync("unshare", [...sandbox, "true"], { stdio: "ignore" }).status === 0;

test(
	"what runs outside of a sandbox is never taken for gone from inside, nor the other way",
	{ skip: !canSandbox && "this computer makes no sandbox" },
	async () => {
		const file = join(folder, "c.lock");
		const module = JSON.stringify(
			new URL("./process.server.ts", import.meta.url).href,
		);
		const node = (code: string) => [
			process.execPath,
			"--input-type=module",
			"-e",
			`import * as p from ${module}; ${code}`,
		];
		const lock = takeLock(file);
		assert.ok("release" in lock);
		const inside = spawnSync(
			"unshare",
			[
				...sandbox,
				...node(`
					const lock = p.takeLock(${JSON.stringify(file)});
					console.log("heldBy" in lock && p.isOutOfReach(lock.heldBy));`),
			],
			{ encoding: "utf8" },
		);
		assert.equal(inside.stdout.trim(), "true", inside.stderr);
		lock.release();

		const child = spawn(
			"unshare",
			[
				...sandbox,
				...node(
					`p.takeLock(${JSON.stringify(file)}); console.log("held"); setInterval(() => {}, 1000);`,
				),
			],
			{ stdio: ["ignore", "pipe", "inherit"] },
		);
		await new Promise((done) => child.stdout.once("data", done));
		const held = takeLock(file);
		assert.ok("heldBy" in held, "it runs in there");
		assert.equal(isOutOfReach(held.heldBy), true);
		const ended = new Promise((done) => child.once("exit", done));
		child.kill("SIGKILL");
		await ended;
		// the sandbox ends with it, a moment later
		let after = takeLock(file);
		for (let i = 0; i < 100 && "heldBy" in after; i++) {
			await new Promise((done) => setTimeout(done, 20));
			after = takeLock(file);
		}
		assert.ok("release" in after);
		after.release();
	},
);

test(
	"another list of processes on the same network, or before a restart: it is gone",
	{ skip: process.platform !== "linux" && "only Linux has several lists" },
	() => {
		const me = identify();
		assert.ok(me?.among);
		const other = { ...me, among: { ...me.among, processes: "pid:[1]" } };
		assert.equal(isRunning(other), false);
		assert.equal(isOutOfReach(other), false);
		const before = { ...other, start: `before:${me.start}` };
		assert.equal(isRunning(before), false);
	},
);
