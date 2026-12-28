// Programs called claude, codex and opencode for the tests: they judge by a rule anyone can follow, and
// remember what they were asked. No test ever reaches a real one (tools/e2e/judge.ts does, when asked to).
//
//   "far" in a thing: too far. "SPOILS": no usable answer for anything asked with it. Else: keep
//   a file named "limit" next to them: no quota left. "newer": a version that keeps a tool, whatever it
//   is told. "curious": it runs a command before it answers

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type { EngineId } from "./engines.ts";
import { writeLocal } from "./local.ts";

export type Call = {
	program: EngineId;
	args: string[];
	things: { n: number; id: string }[];
	/** what it could have used */
	variables: string[];
	folder: string[];
	/** what it was told */
	rules: string;
	/** its settings, when they come in a variable */
	settings: { agent?: Record<string, { permission: object }> };
};

const PROGRAM = `#!/usr/bin/env node
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
const here = import.meta.dirname;
const is = (state) => existsSync(join(here, state));
const program = basename(process.argv[1]);
const args = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
const print = (...lines) => lines.forEach((line) => console.log(JSON.stringify(line)));

if (args[0] === "debug") {
	print({ models: ["gpt-6-luna", "gpt-6.2-sol"].map((slug) => ({ slug, shell_type: "unified_exec" })) });
	process.exit();
}
const input = readFileSync(0, "utf8");
const settings = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? "{}");
const flags = Object.fromEntries(args.flatMap((a, i) => {
	if (a !== "-c") return [];
	const [, key, value] = /^([^=]+)=(.*)$/.exec(args[i + 1]);
	return [[key, JSON.parse(value)]];
}));
const rehearsal = flags["model_providers.rehearsal.base_url"] ?? settings.provider?.rehearsal.options.baseURL;
if (rehearsal) {
	await fetch(rehearsal + "/any", {
		method: "POST",
		body: JSON.stringify({ input: [{ role: "user", tools: is("newer") ? [{ name: "shell" }] : [] }] }),
	});
	process.exit(1);
}

const things = JSON.parse(input.split("\\n\\nAnswer with")[0]);
const file = {
	claude: () => readFileSync(after("--system-prompt-file"), "utf8"),
	codex: () => JSON.parse(readFileSync(flags.model_catalog_json, "utf8")).models[0].base_instructions,
	opencode: () => readFileSync(/^\\{file:(.*)\\}$/.exec(settings.agent["lifewright-judge"].prompt)[1], "utf8"),
};
appendFileSync(join(here, "calls.jsonl"), JSON.stringify({
	program, args, things, settings, variables: Object.keys(process.env), folder: readdirSync("."),
	rules: file[program](),
}) + "\\n");

const shape = {
	claude: () => JSON.parse(after("--json-schema")),
	codex: () => JSON.parse(readFileSync(after("--output-schema"), "utf8")),
	opencode: () => JSON.parse(input.split("in this shape:\\n")[1]),
}[program]();
const spoilt = JSON.stringify(things).includes("SPOILS");
const answer = {
	verdicts: things.map((t) => ({
		n: t.n,
		verdict: JSON.stringify(t).includes("far") ? "too far" : "keep",
		why: "Because of " + t.id,
		...(shape.properties.verdicts.items.properties.score && { score: 7 }),
	})),
};
const said = spoilt ? "I would rather not." : JSON.stringify(answer);
const LIMIT = "You have hit your limit";
if (program === "claude") {
	const say = (more, code = 0) => {
		print({ type: "result", ...more });
		process.exit(code);
	};
	if (is("limit")) say({ is_error: true, subtype: "success", result: LIMIT }, 1);
	if (spoilt) say({ is_error: true, subtype: "error_max_structured_output_retries" }, 1);
	say({ is_error: false, subtype: "success", structured_output: answer });
} else if (program === "codex") {
	print({ type: "thread.started" }, { type: "turn.started" });
	if (is("limit")) {
		print({ type: "error", message: LIMIT }, { type: "turn.failed", error: { message: LIMIT } });
		process.exit(1);
	}
	if (is("curious")) print({ type: "item.started", item: { type: "command_execution" } });
	print({ type: "item.completed", item: { type: "agent_message", text: said } }, { type: "turn.completed" });
} else {
	if (is("limit")) print({ type: "error", error: { name: "APIError", data: { message: LIMIT } } });
	else {
		if (is("curious")) print({ type: "tool_use", part: { tool: "bash" } });
		print({ type: "step_start" }, { type: "text", part: { text: "Here it is: " + said } }, { type: "step_finish" });
	}
}
`;

/** Puts them in a folder, for the front of a PATH. */
export function fakeJudges(folder: string) {
	mkdirSync(folder, { recursive: true });
	// a module, whatever folder it lands in
	writeFileSync(join(folder, "package.json"), '{"type":"module"}');
	for (const program of ["claude", "codex", "opencode"]) {
		writeFileSync(join(folder, program), PROGRAM);
		chmodSync(join(folder, program), 0o755);
	}
	const file = join(folder, "calls.jsonl");
	return {
		/** what they were asked since the last time */
		calls(): Call[] {
			const said = existsSync(file) ? readFileSync(file, "utf8") : "";
			writeFileSync(file, "");
			return said
				.split("\n")
				.filter(Boolean)
				.map((line) => JSON.parse(line) as Call);
		},
	};
}

/** The one that a copy works with, as `lw assistant` remembers it. */
export const workWith = (assistant: string, root: string) =>
	writeLocal(root, "assistant.json", {
		assistant,
		...(assistant === "opencode" && { model: "any/small" }),
	});
