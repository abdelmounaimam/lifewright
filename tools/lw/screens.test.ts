import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { readRegistry } from "@lifewright/core/registry";

import { screensOf } from "./screens.ts";
import { ROOT } from "./shell.ts";

const { entries } = readRegistry(ROOT);

test("every app says all the screens of its bar, and each address is a screen that exists", () => {
	assert.ok(entries.length >= 6);
	for (const entry of entries) {
		const screens = screensOf(entry, ROOT);
		const routes = join(ROOT, entry.path, "src/routes");
		const bar = readFileSync(join(routes, "_app.tsx"), "utf8");
		// an entry written another way would be missing without a word
		assert.equal(
			screens.length - 1,
			bar.match(/\bto: "\/[^"]*",\n/g)?.length,
			entry.module.id,
		);
		for (const { name, address } of screens) {
			assert.ok(name, address);
			const path = new URL(address).pathname.slice(1) || "index";
			assert.ok(
				["", "/index"].some((end) =>
					existsSync(join(routes, "_app", `${path}${end}.tsx`)),
				) || path === "settings",
				`${entry.module.id}: ${address}`,
			);
		}
	}
});

test("the picture is said as it looks", () => {
	const money = entries.find((e) => e.module.id === "money");
	assert.ok(money);
	const activity = screensOf(money, ROOT).find((s) => s.name === "Activity");
	assert.equal(activity?.icon, "arrow left right");
	assert.match(activity.address, /^http:\/\/127\.0\.0\.1:\d+\/transactions$/);
});
