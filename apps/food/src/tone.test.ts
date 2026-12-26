// The tone (WHY.md, "It judges"): no sentence of the app judges what they eat, on a screen, in a
// notification or in the assistant's mouth. The sentences are read in the code itself: every string and
// every text of the screens, comments and names of variables left out.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parseSync } from "vite";

import { bookFor, RECIPES } from "#/food/recipes/book";
import { ROBIN } from "#/server/food/robin";
import { instructionsFor } from "#/server/mcp/instructions";
import { TOOLS } from "#/server/mcp/tools";

import module from "../module.json" with { type: "json" };

const JUDGING =
	/\b(guilt\w*|cheat\w*|naughty|bad day|junk|sinful|you failed|too much|overate|overeat\w*|well done|good job|great job|nice work|burn it off|streak|shame\w*|you should(?:n’t| not)?|blew|slipped)\b/i;

/** Every string and every text of a source file. */
function sentences(file: string): string[] {
	const out: string[] = [];
	const visit = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(visit);
		if (typeof n !== "object" || n === null) return;
		const node = n as Record<string, unknown>;
		if (node.type === "Literal" || node.type === "JSXText") {
			// a sentence of a screen runs over several lines of code
			if (typeof node.value === "string")
				out.push(node.value.replace(/\s+/g, " "));
			return;
		}
		if (node.type === "TemplateElement") {
			out.push(String((node.value as { cooked: string }).cooked));
			return;
		}
		// what is written for the log of the server is on no screen
		const callee = node.callee as { object?: { name?: string } } | undefined;
		if (callee?.object?.name === "console") return;
		for (const [k, v] of Object.entries(node)) if (k !== "parent") visit(v);
	};
	const { program, errors } = parseSync(file, readFileSync(file, "utf8"));
	assert.equal(errors.length, 0, file);
	visit(program);
	return out;
}

const files = (dir: string) =>
	readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec|gen)\.tsx?$/.test(f))
		.map((f) => join(dir, f));

test("no sentence of the screens, the engine or the notifications judges what they eat", () => {
	const src = join(import.meta.dirname);
	const read = [
		...files(join(src, "components")),
		...files(join(src, "routes")),
		...files(join(src, "lib")),
		...files(join(src, "food/engine")),
		...files(join(src, "server/food")),
	];
	const all = read.flatMap((f) => sentences(f).map((s) => [f, s] as const));
	// the reading itself: a sentence of a screen, one of the engine, one of a notification
	for (const known of [
		"In the morning, after the toilet, before eating.",
		"On pace for your goal",
		"Nothing logged since lunch. Add dinner?",
	])
		assert.ok(
			all.some(([, s]) => s.includes(known)),
			known,
		);
	for (const [f, s] of all) assert.doesNotMatch(s, JUDGING, f);
	assert.doesNotMatch(JSON.stringify(module), JUDGING);
	assert.doesNotMatch(JSON.stringify([RECIPES, bookFor("en")]), JUDGING);
});

test("no tool and no instruction judges what they eat", () => {
	const said = instructionsFor(ROBIN);
	// the instructions quote the words to avoid, in one line of their Tone
	assert.doesNotMatch(said.replace(/^- Neutral,.*$/m, ""), JUDGING);
	for (const t of TOOLS) assert.doesNotMatch(t.description, JUDGING, t.name);
});
