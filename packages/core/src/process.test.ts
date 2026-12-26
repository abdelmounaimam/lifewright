import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { identify, isRunning, takeLock } from "./process.server.ts";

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
