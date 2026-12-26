// A program called claude for the tests: it judges by a rule anyone can follow, and remembers what it was
// asked. No test ever reaches the real one.
//
//   "far" in a thing: too far. "SPOILS": no usable answer for anything asked with it. Else: keep
//   a file named "limit" next to it: no quota left

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

export type Call = {
	args: string[];
	things: { n: number; id: string }[];
	/** what it could have used */
	variables: string[];
	folder: string[];
	/** what it was told */
	rules: string;
};

const PROGRAM = `#!/usr/bin/env node
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const here = import.meta.dirname;
const args = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
const things = JSON.parse(readFileSync(0, "utf8"));
appendFileSync(join(here, "calls.jsonl"), JSON.stringify({
	args, things, variables: Object.keys(process.env), folder: readdirSync("."),
	rules: readFileSync(after("--system-prompt-file"), "utf8"),
}) + "\\n");
const say = (answer, code = 0) => {
	console.log(JSON.stringify({ type: "result", ...answer }));
	process.exit(code);
};
if (existsSync(join(here, "limit")))
	say({ is_error: true, subtype: "success", result: "You have hit your limit" }, 1);
if (JSON.stringify(things).includes("SPOILS"))
	say({ is_error: true, subtype: "error_max_structured_output_retries" }, 1);
const fields = JSON.parse(after("--json-schema")).properties.verdicts.items.properties;
say({
	is_error: false,
	subtype: "success",
	structured_output: {
		verdicts: things.map((t) => ({
			n: t.n,
			verdict: JSON.stringify(t).includes("far") ? "too far" : "keep",
			why: "Because of " + t.id,
			...(fields.score && { score: 7 }),
		})),
	},
});
`;

/** Puts it in a folder, for the front of a PATH. */
export function fakeClaude(folder: string) {
	mkdirSync(folder, { recursive: true });
	// a module, whatever folder it lands in
	writeFileSync(join(folder, "package.json"), '{"type":"module"}');
	writeFileSync(join(folder, "claude"), PROGRAM);
	chmodSync(join(folder, "claude"), 0o755);
	const file = join(folder, "calls.jsonl");
	return {
		/** what it was asked since the last time */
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
