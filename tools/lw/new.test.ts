import assert from "node:assert/strict";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { readRegistry } from "@lifewright/core/registry";

import { freeAccent, newApp } from "./new.ts";
import { git, list, Refusal, ROOT } from "./shell.ts";
import { testCopy } from "./test-copy.ts";
import { putPlan } from "./test-plan.ts";

const copy = testCopy();
after(copy.remove);
for (const file of list(
	git(["ls-files", "-z", "-co", "--exclude-standard", "--", "templates/app"]),
))
	cpSync(join(ROOT, file), join(copy.root, file), { verbatimSymlinks: true });

for (const id of ["garden", "plants", "blank"])
	putPlan(join(copy.root, "extensions", `my_${id}`));

const garden = {
	id: "garden",
	name: "Garden",
	tagline: "What grows, and what needs water.",
};

test("a new app is the template under its own id", () => {
	const { path, module: m } = newApp(garden, copy.root);
	assert.equal(path, "extensions/my_garden");
	assert.equal(m.app?.port, 3401);
	const files = list(
		git(["ls-files", "-z", "-o", "--exclude-standard", path], copy.root),
	);
	assert.ok(files.length > 40);
	for (const file of files) {
		const text = readFileSync(join(copy.root, file), "utf8");
		assert.doesNotMatch(text, /starter/i, file);
	}
	assert.equal(
		readFileSync(join(copy.root, path, "CLAUDE.md"), "utf8"),
		"@AGENTS.md\n",
	);
	assert.match(
		readFileSync(join(copy.root, path, "AGENTS.md"), "utf8"),
		/^# An app/,
	);
	const { entries, problems } = readRegistry(copy.root);
	assert.deepEqual(problems, []);
	assert.equal(entries[0]?.module.name, "Garden");
});

test("a second one takes another port and another colour", () => {
	const { module: m } = newApp({ ...garden, id: "plants" }, copy.root);
	assert.equal(m.app?.port, 3402);
	assert.notEqual(
		m.app?.accent,
		readRegistry(copy.root).entries[0]?.module.app?.accent,
	);
	assert.equal(freeAccent([200]), 20);
});

test("refused before anything is written", () => {
	const refused = (change: object) =>
		assert.throws(() => newApp({ ...garden, ...change }, copy.root), Refusal);
	refused({});
	refused({ id: "starter" });
	refused({ id: "Garden" });
	refused({ id: "../up" });
	refused({ id: "pg_x" });
	refused({ id: "garden", origin: "apps", name: "" });
	refused({ id: "blank", name: " " });
	assert.deepEqual(readdirSync(join(copy.root, "extensions/my_blank")), [
		"WHY.md",
	]);
	refused({ id: "unthought" });
	assert.equal(existsSync(join(copy.root, "extensions/my_unthought")), false);
});
