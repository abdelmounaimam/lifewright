import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { profileSchema } from "./profile.ts";
import { freePort, profileProblems, readRegistry } from "./registry.server.ts";

const root = mkdtempSync(join(tmpdir(), "lifewright-registry-"));
after(() => rmSync(root, { recursive: true, force: true }));

const put = (folder: string, content: object | string) => {
	mkdirSync(join(root, folder), { recursive: true });
	writeFileSync(
		join(root, folder, "module.json"),
		typeof content === "string" ? content : JSON.stringify(content),
	);
};
const app = (id: string, port: number) => ({
	id,
	name: id,
	tagline: "One line.",
	kinds: ["app"],
	status: "ready",
	app: { port, accent: 10, connector: false },
	questions: [
		{ id: "goal", ask: "Why?", why: "To know.", type: "text", required: true },
	],
});

put("apps/food", app("food", 3301));
put("apps/money", app("money", 3302));
put("apps/broken", "{");
put("apps/renamed", app("other", 3303));
mkdirSync(join(root, "apps/no-module"), { recursive: true });
put("extensions/plants", app("plants", 3310));
put("extensions/money", app("money", 3311));
put("extensions/clash", app("clash", 3301));

const registry = readRegistry(root);

test("the folders are the list; a broken module never hides the others", () => {
	assert.deepEqual(
		registry.entries.map((e) => e.path),
		["apps/food", "apps/money", "extensions/plants"],
	);
	assert.equal(registry.problems.length, 4);
	assert.ok(registry.problems.some((p) => p.startsWith("apps/broken/")));
	assert.ok(registry.problems.some((p) => p.startsWith("apps/renamed/")));
});

test("an extension never takes the id or the port of a built-in module", () => {
	const about = (path: string) =>
		registry.problems.find((p) => p.startsWith(`${path}/`));
	assert.match(
		about("extensions/money") ?? "",
		/id already used by apps\/money/,
	);
	assert.match(about("extensions/clash") ?? "", /port 3301 already used/);
});

test("the next port is the first free one", () => {
	assert.equal(freePort(registry.entries), 3303);
	assert.equal(freePort([]), 3301);
});

test("what stops the chosen modules", () => {
	const profile = profileSchema.parse({
		version: 1,
		owner: "sam",
		people: {
			sam: {
				name: "Sam",
				language: "en",
				locale: "en-GB",
				timeZone: "UTC",
				country: "GB",
				currency: "GBP",
				modules: { food: { goal: "to feel well" } },
			},
		},
		modules: ["food", "money", "garden"],
	});
	const { modules, answers } = profileProblems(profile, registry.entries);
	assert.deepEqual(modules, ["garden"]);
	assert.deepEqual(answers, [
		{ person: "sam", module: "money", id: "goal", problem: "missing" },
	]);
});
