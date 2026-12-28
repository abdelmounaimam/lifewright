import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { type Entry, readRegistry } from "@lifewright/core/registry";

import { PARTS, planProblems, toLookAt } from "./plan.ts";
import { ROOT } from "./shell.ts";
import { testCopy } from "./test-copy.ts";
import { plan, putPlan } from "./test-plan.ts";

const copy = testCopy();
after(copy.remove);
const folder = join(copy.root, "extensions", "my_garden");
const problems = (text: string) => {
	putPlan(folder, text);
	return planProblems(folder, "extensions");
};
const template = readFileSync(
	join(ROOT, ".agents/skills/first-principles/WHY.md"),
	"utf8",
);

test("a plan is asked for, whole, and with a yes", () => {
	assert.match(planProblems(folder, "extensions")[0] ?? "", /does not exist/);
	assert.deepEqual(problems(plan()), []);
	assert.match(problems(plan("", "")).join(), /agreed.*look_again/s);
	assert.match(problems(plan("2026-02-31")).join(), /agreed/);
	assert.match(problems(plan("2026-02-01")).join(), /must come after/);
	assert.match(
		problems(plan().replace("## 3. ", "## Three ")).join(),
		/part 3 is empty/,
	);
});

test("the page of the skill has the eight parts, and copying it is not thinking", () => {
	const empty = problems(template);
	assert.equal(empty.length, PARTS.length + 2);
	const filled = template
		.replace("agreed:", "agreed: 2026-01-01")
		.replace("look_again:", "look_again: 2026-02-01")
		.replaceAll(/^\*(.*)\*$/gm, "$1");
	// part 4 is a table: a line of it counts, its frame does not
	assert.equal(
		problems(
			filled.replace(
				"Five to eight truths. One that changes nothing in the last column is removed.",
				"",
			),
		).join(),
		"part 4 is empty (what makes it work)",
	);
	assert.deepEqual(
		problems(filled.replace("|---|---|---|", "|---|---|---|\n| a | b | c |")),
		[],
	);
});

test("the headings may be in the language of the person, on any computer", () => {
	assert.deepEqual(
		problems(
			plan()
				.replaceAll(/^(## \d\.) .*$/gm, "$1 Autrement dit")
				.replaceAll("\n", "\r\n"),
		),
		[],
	);
});

test("the day to look again is said for the person's own apps, once it has come", () => {
	const entry = (origin: Entry["origin"], path: string) =>
		({ module: { id: "x", name: "X" }, origin, path }) as Entry;
	putPlan(folder);
	putPlan(join(copy.root, "apps", "food"));
	const both = [
		entry("extensions", "extensions/my_garden"),
		entry("apps", "apps/food"),
	];
	assert.deepEqual(toLookAt(both, copy.root, "2026-01-31"), []);
	assert.deepEqual(toLookAt(both, copy.root, "2026-02-01"), [
		{ id: "x", name: "X", since: "2026-02-01" },
	]);
});

test("every app of Lifewright that is offered has its reasons", () => {
	for (const { module: m, origin, path } of readRegistry(ROOT).entries)
		if (origin === "apps" && m.status === "ready")
			assert.deepEqual(planProblems(join(ROOT, path), origin), [], path);
	// the three that the skill shows are whole, whether they are agreed to or not
	for (const id of ["training", "money", "food"]) {
		assert.ok(existsSync(join(ROOT, "apps", id, "WHY.md")), id);
		const parts = planProblems(join(ROOT, "apps", id), "apps").filter((p) =>
			p.startsWith("part"),
		);
		assert.deepEqual(parts, [], id);
	}
});
