import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { appTimezone, findApp, findApps } from "./apps.mjs";

/** A workspace with these files (path from the root → content), removed at the end of the test. */
function workspace(t, files) {
	const root = mkdtempSync(path.join(tmpdir(), "lw-apps-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
		writeFileSync(path.join(root, file), content);
	}
	return root;
}

void test("no app: an empty list, and an error that says so", (t) => {
	const root = workspace(t, { "apps/.gitkeep": "" });
	assert.deepEqual(findApps(root), []);
	assert.throws(() => findApp("food", root), /this copy has no app yet/);
});

void test("an app is a folder with a package.json, in any of the three places", (t) => {
	const root = workspace(t, {
		"apps/food/package.json": "{}",
		"apps/leftover/notes.txt": "",
		"extensions/money/package.json": "{}",
		"templates/app/package.json": "{}",
		"packages/ui/package.json": "{}",
	});
	assert.deepEqual(
		findApps(root).map((app) => app.path),
		["apps/food", "extensions/money", "templates/app"],
	);
	assert.equal(findApp("food", root).path, "apps/food");
	assert.equal(findApp("extensions/money/", root).name, "money");
	assert.throws(
		() => findApp("music", root),
		/apps\/food, extensions\/money, templates\/app/,
	);
});

void test("the same name in two places must be given with its folder", (t) => {
	const root = workspace(t, {
		"apps/food/package.json": "{}",
		"extensions/food/package.json": "{}",
	});
	assert.throws(() => findApp("food", root), /apps\/food, extensions\/food/);
	assert.equal(findApp("extensions/food", root).path, "extensions/food");
});

void test("the zone comes from the app's screens.json, else UTC", (t) => {
	const root = workspace(t, {
		"apps/food/package.json": "{}",
		"apps/food/screens.json": '{ "timezone": "America/New_York" }',
		"apps/money/package.json": "{}",
		"apps/notes/package.json": "{}",
		"apps/notes/screens.json": "{}",
	});
	assert.deepEqual(
		findApps(root).map((app) => appTimezone(app.dir)),
		["America/New_York", "UTC", "UTC"],
	);
});
