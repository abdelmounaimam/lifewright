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
	version: 1,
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
put("extensions/my_plants", app("my_plants", 3401));
put("extensions/money", app("money", 3402));
put("extensions/my_low", app("my_low", 3301));
put("extensions/my_twin", app("my_twin", 3401));

const registry = readRegistry(root);

test("the folders are the list; a broken module never hides the others", () => {
	assert.deepEqual(
		registry.entries.map((e) => e.path),
		["apps/food", "apps/money", "extensions/my_plants"],
	);
	assert.equal(registry.problems.length, 5);
	assert.ok(registry.problems.some((p) => p.startsWith("apps/broken/")));
	assert.ok(registry.problems.some((p) => p.startsWith("apps/renamed/")));
});

test("the person's own apps are apart: no update can take their id or their port", () => {
	const about = (path: string) =>
		registry.problems.find((p) => p.startsWith(`${path}/`)) ?? "";
	assert.match(about("extensions/money"), /starts with "my_"/);
	assert.match(about("extensions/my_low"), /between 3401 and 3999/);
	assert.match(about("extensions/my_twin"), /port 3401 already used/);
});

test("the next port is the first free one, on the right side", () => {
	assert.equal(freePort(registry.entries, "apps"), 3303);
	assert.equal(freePort(registry.entries, "extensions"), 3402);
	assert.equal(freePort([], "extensions"), 3401);
});

test("what stops the chosen modules", () => {
	const place = {
		language: "en",
		locale: "en-GB",
		timeZone: "UTC",
		country: "GB",
		currency: "GBP",
	};
	const profile = profileSchema.parse({
		version: 1,
		owner: "sam",
		people: {
			sam: {
				...place,
				name: "Sam",
				modules: { food: { goal: "to feel well" } },
			},
			// uses one app only: nothing is asked for the other
			kim: {
				...place,
				name: "Kim",
				uses: ["food"],
				modules: { food: { goal: 3 } },
			},
		},
		modules: ["food", "money", "garden"],
	});
	const { modules, answers } = profileProblems(profile, registry.entries);
	assert.deepEqual(modules, ["garden"]);
	assert.deepEqual(
		answers.map((a) => [a.person, a.module, a.id]),
		[
			["kim", "food", "goal"],
			["sam", "money", "goal"],
		],
	);
});
