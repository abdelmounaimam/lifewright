import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { contentOf, findBackup, oldBackups, rowsOf, whenOf } from "./backup.ts";
import { keepBackups } from "./keep.ts";
import { testCopy } from "./test-copy.ts";

const saved = (at: string, row = "a") =>
	`{"format":1,"app":"food","at":"${at}"}\n{"t":"meals","r":["${row}"]}\n{"end":{"meals":1,"foods":2}}\n`;

test("what a backup says", () => {
	const text = saved("2026-04-09T10:00:00.000Z");
	assert.equal(rowsOf(text), 3);
	assert.equal(whenOf(text), "2026-04-09T10:00:00.000Z");
	assert.equal(contentOf(text), contentOf(saved("2026-05-01T00:00:00.000Z")));
	assert.throws(() => rowsOf(text.slice(0, -12)), /not complete/);
	for (const wrong of ["", "<html>", "{}\n"])
		assert.throws(() => whenOf(wrong), /not a backup/);
});

test("backups are kept alone, sent to the copy, and any day comes back", () => {
	const copy = testCopy();
	const far = testCopy();
	try {
		copy.write("README.md", "x");
		copy.commit();
		copy.write("life/diary.md", "not finished");
		copy.git("add", "-A");
		copy.git("config", "user.name", "Sam");
		copy.git("config", "user.email", "sam@example.com");

		copy.write("backups/food.ndjson", saved("2026-04-09T10:00:00.000Z", "one"));
		assert.equal(keepBackups(copy.root), "here", "there is no private copy");
		assert.equal(keepBackups(copy.root), "nothing");
		const first = copy.git("rev-parse", "HEAD");
		assert.equal(
			copy.git("show", "--name-only", "--format=", "HEAD"),
			"backups/food.ndjson",
			"what the person was doing is not taken along",
		);

		copy.git("remote", "add", "origin", join(far.root, ".git"));
		copy.git("checkout", "-q", "-b", "mine");
		copy.write("backups/food.ndjson", saved("2026-04-10T10:00:00.000Z", "two"));
		assert.equal(keepBackups(copy.root), "sent");
		assert.equal(far.git("rev-parse", "mine"), copy.git("rev-parse", "HEAD"));

		assert.match(findBackup("food", undefined, copy.root), /"two"/);
		assert.equal(
			findBackup("food", first, copy.root),
			saved("2026-04-09T10:00:00.000Z", "one"),
		);
		assert.match(findBackup("food", "backups/food.ndjson", copy.root), /"two"/);
		assert.throws(() => findBackup("food", "nope", copy.root), /no backup/);
		assert.throws(() => findBackup("money", undefined, copy.root), /never/);

		copy.write(".git/info/exclude", "backups/\n");
		assert.equal(keepBackups(copy.root), "apart");

		const day = Date.parse("2026-04-20T10:00:00Z");
		assert.deepEqual(oldBackups(["food", "money"], copy.root, day), [
			{ id: "food", days: 10 },
			{ id: "money", days: null },
		]);
		assert.deepEqual(oldBackups(["food"], copy.root, day - 4 * 86_400_000), []);
		assert.ok(existsSync(join(copy.root, "backups")));
		assert.ok(statSync(join(copy.root, "backups")).isDirectory());
	} finally {
		copy.remove();
		far.remove();
	}
});
