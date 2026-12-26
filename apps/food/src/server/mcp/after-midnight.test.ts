// From midnight to 04:00 the diary is still on the evening before: the screens, the sheets, the service and
// the tools must say so together, or a line logged by voice lands on a day the screen does not show.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { diaryDay } from "#/food/engine";

import { as, close, open } from "./real-kit.ts";

before(open);
after(close);

const ZONE = "Europe/Berlin";

for (const [at, day] of [
	["2026-11-20T22:59:00Z", "2026-11-20"], // 23:59
	["2026-11-20T23:30:00Z", "2026-11-20"], // 00:30
	["2026-11-21T02:59:00Z", "2026-11-20"], // 03:59
	["2026-11-21T03:00:00Z", "2026-11-21"], // 04:00
] as const)
	test(`at ${at} everything is on ${day}`, async () => {
		const c = await as(`night-${at}`, { at, fresh: true });
		try {
			// what a screen asks for and what a sheet proposes
			assert.equal(diaryDay(new Date(at), ZONE), day);
			const view = await c.svc.day();
			assert.deepEqual([view.day, view.isToday], [day, true]);
			// logged by a tool that names no day, weighed, read back
			const logged = await c.ask("log_food", {
				items: [{ query: "banane", quantity: 100, unit: "g" }],
			});
			assert.equal(logged.j.date, day, logged.said);
			assert.match(logged.said, /\. Today: /);
			await c.ask("log_weight", { kg: 64.2 });
			const read = await c.ask("get_day", {});
			assert.equal(read.j.date, day);
			assert.match(read.said, /^Today: /);
			const shown = await c.svc.day(diaryDay(new Date(at), ZONE));
			assert.equal(shown.isToday, true);
			assert.equal(shown.weight?.kg, 64.2);
			assert.ok(shown.totals.kcal > 0);
		} finally {
			await c.close();
		}
	});

test("no screen reads the day off the calendar", () => {
	const dirs = [
		"../../routes/_app/",
		"../../components/food/",
		"../../components/settings/",
	];
	for (const dir of dirs) {
		const at = new URL(dir, import.meta.url);
		for (const f of readdirSync(at))
			assert.doesNotMatch(readFileSync(new URL(f, at), "utf8"), /dayInTz/, f);
	}
});
