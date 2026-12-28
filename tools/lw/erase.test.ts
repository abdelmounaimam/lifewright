// What `lw erase --everything` finds, what it refuses, and that nothing outside of the folder is touched.
// The apps, the timers and Docker are erased for real by tools/e2e/erase.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { identify } from "@lifewright/core/process";

import { eraseAll, lookForAll } from "./erase.ts";
import { timerName, timersOf } from "./schedule.ts";
import { ROOT } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

let copy: ReturnType<typeof testCopy>;
let outside: string;
beforeEach(() => {
	copy = testCopy();
	outside = mkdtempSync(join(tmpdir(), "lifewright-outside-"));
	writeFileSync(join(outside, "kept.txt"), "tangerine");
	copy.write("package.json", '{"repository":"github:someone/lifewright"}');
	copy.write("tools/lw/lw.ts", "");
	copy.write("life/journal.md", "tangerine");
	copy.commit();
	copy.write("profile/profile.json", '{"name":"tangerine"}');
	copy.write(".local/last-backups/food.ndjson", "tangerine");
	copy.write(".data/food/base/1", "tangerine");
});
afterEach(() => {
	copy.remove();
	rmSync(outside, { recursive: true, force: true });
});
const said = (lines: string[]) => lines.join("\n");

test("it says each thing that goes, what is not from Lifewright, and what it cannot reach", () => {
	copy.write("tax 2026.pdf", "x");
	copy.write(".local/assistant.json", '{"assistant":"claude"}');
	symlinkSync(outside, join(copy.root, "life", "photos"));
	copy.git(
		"remote",
		"add",
		"upstream",
		"https://github.com/someone/lifewright",
	);
	copy.git(
		"remote",
		"add",
		"origin",
		"https://sam:secret@git.example.com/life",
	);
	const { goes, stays } = lookForAll(copy.root);
	for (const folder of ["profile", "life", ".local", ".data", ".git"])
		assert.match(said(goes), new RegExp(`^${folder}/: `, "m"));
	assert.doesNotMatch(
		said(goes),
		/^knowledge/m,
		"what is not there is not said",
	);
	assert.match(said(goes), /NOT FROM LIFEWRIGHT.*: tax 2026\.pdf\. Ask/);
	assert.match(said(stays), /photos leads to .*lifewright-outside-/);
	assert.match(said(stays), /their copy at https:\/\/git\.example\.com\/life/);
	assert.doesNotMatch(said(stays), /secret|someone\/lifewright/);
	assert.match(said(stays), /claude purge/);
	assert.ok(existsSync(join(copy.root, "life/journal.md")), "it only looked");
});

test("everything in the folder goes, a link too, and never what it leads to", async () => {
	symlinkSync(outside, join(copy.root, "life", "photos"));
	symlinkSync(outside, join(copy.root, "backups"));
	assert.deepEqual(await eraseAll(copy.root), []);
	assert.deepEqual(readdirSync(copy.root), []);
	assert.equal(readFileSync(join(outside, "kept.txt"), "utf8"), "tangerine");
});

test("cut in the middle, it goes on the next time", async () => {
	rmSync(join(copy.root, ".git"), { recursive: true });
	rmSync(join(copy.root, ".local"), { recursive: true });
	assert.doesNotThrow(() => lookForAll(copy.root));
	assert.deepEqual(await eraseAll(copy.root), []);
	assert.deepEqual(readdirSync(copy.root), []);
});

test("it refuses a development copy, a home, a history that others share, and a command at work", async () => {
	const refused = async (why: RegExp) => {
		assert.throws(() => lookForAll(copy.root), why);
		await assert.rejects(eraseAll(copy.root), why);
		assert.ok(existsSync(join(copy.root, "life/journal.md")));
	};
	copy.write(".local/developer", "");
	await refused(/development copy/);
	rmSync(join(copy.root, ".local/developer"));

	const home = process.env.HOME;
	mkdirSync(join(copy.root, "me"));
	process.env.HOME = join(copy.root, "me");
	try {
		await refused(/whole account/);
	} finally {
		process.env.HOME = home;
	}

	const other = join(outside, "other");
	copy.git("worktree", "add", "-q", other);
	await refused(/share the history/);
	// and from the other one: its history is here
	assert.throws(
		() => lookForAll(other),
		/history of this folder is in another/,
	);
	copy.git("worktree", "remove", other);

	copy.write(".local/run/work-jobs.lock", JSON.stringify(identify()));
	await assert.rejects(eraseAll(copy.root), /at work in this folder/);
	assert.ok(existsSync(join(copy.root, "life/journal.md")));
});

test(
	"only the timers of this copy are found",
	{ skip: process.platform !== "linux" && "the timers are elsewhere" },
	() => {
		const config = process.env.XDG_CONFIG_HOME;
		process.env.XDG_CONFIG_HOME = join(outside, "config");
		try {
			const folder = join(outside, "config/systemd/user");
			mkdirSync(folder, { recursive: true });
			const [mine, theirs] = [
				timerName("jobs", copy.root),
				timerName("jobs", "/home/sam/other"),
			];
			for (const name of [mine, theirs, "backup"])
				writeFileSync(join(folder, `${name}.timer`), "");
			assert.deepEqual(timersOf(copy.root), [mine]);
		} finally {
			if (config === undefined) delete process.env.XDG_CONFIG_HOME;
			else process.env.XDG_CONFIG_HOME = config;
		}
	},
);

test("the command does nothing without its whole name", () => {
	const r = spawnSync(process.execPath, ["tools/lw/lw.ts", "erase"], {
		cwd: ROOT,
		encoding: "utf8",
	});
	assert.equal(r.status, 1);
	assert.match(r.stderr, /Only: pnpm lw erase --everything/);
});
