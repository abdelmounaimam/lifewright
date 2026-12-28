// Lifewright is for any assistant that can work on a computer. What would quietly make it one for Claude Code
// alone: rules or a skill that only it finds, a page that sends everybody to it, a command that knows one.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import type { Entry } from "@lifewright/core/registry";

import { assistantCommand, assistantOf } from "./assistant.ts";
import { connectCommand, HOW, inTerminal } from "./connect.ts";
import { inSandbox, refuseInSandbox } from "./sandbox.ts";
import { git, list, ROOT } from "./shell.ts";
import { wrongPages, writePages } from "./skills.ts";
import { testCopy } from "./test-copy.ts";

const files = list(git(["ls-files", "-z", "-co", "--exclude-standard"])).filter(
	(file) => existsSync(join(ROOT, file)),
);
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

test("the rules are in AGENTS.md, and CLAUDE.md beside it only leads there", () => {
	const folders = (name: string) =>
		files
			.filter((file) => file === name || file.endsWith(`/${name}`))
			.map((file) => dirname(file))
			.sort();
	assert.ok(folders("AGENTS.md").includes("templates/life"));
	assert.deepEqual(folders("CLAUDE.md"), folders("AGENTS.md"));
	for (const folder of folders("AGENTS.md")) {
		const page = join(folder, "CLAUDE.md");
		// a link is a file with one word in it on Windows
		for (const file of [page, join(folder, "AGENTS.md")])
			assert.ok(lstatSync(join(ROOT, file)).isFile(), file);
		assert.equal(
			read(page),
			folder === "." ? "@AGENTS.md\n@life/AGENTS.md\n" : "@AGENTS.md\n",
			page,
		);
	}
});

test("each skill is where every assistant looks, and the rules name it", () => {
	assert.deepEqual(wrongPages(), [], "run: pnpm lw skills");
	const rules = read("AGENTS.md");
	const skills = files.flatMap(
		(file) => /^\.agents\/skills\/([^/]+)\/SKILL\.md$/.exec(file)?.[1] ?? [],
	);
	assert.ok(skills.length >= 8);
	for (const name of skills) assert.ok(rules.includes(`\`${name}\``), name);
	assert.ok(rules.includes(".agents/skills/<name>/SKILL.md"));
});

test("what the settings of Claude Code never open is said to the others", () => {
	const { permissions } = JSON.parse(read(".claude/settings.json")) as {
		permissions: { deny: string[] };
	};
	const rules = read("AGENTS.md");
	for (const rule of permissions.deny) {
		const [, what = ""] =
			/^(?:Read\(\.\/|Bash\()(.*?)(?::\*)?\)$/.exec(rule) ?? [];
		assert.ok(what);
		const said = what.replace("docker container inspect", "docker inspect");
		assert.ok(rules.includes(said), `${rule} is not in AGENTS.md`);
	}
});

test("nothing says that one assistant is needed", () => {
	/** what is about Claude Code itself */
	const about = [
		/^\.claude\//,
		/^tools\/lw\/(?:skills|doctor)\.ts$/,
		/^tools\/lw\/any-assistant\.test\.ts$/,
	];
	for (const file of files) {
		if (about.some((a) => a.test(file))) continue;
		if (!/\.(?:md|ts|tsx|mjs|json|ya?ml)$|^Dockerfile$/.test(file)) continue;
		const text = read(file);
		if (!text.includes("Claude Code")) continue;
		assert.match(
			text,
			/Codex|ChatGPT|opencode/,
			`${file} speaks of Claude Code as if there were no other`,
		);
		assert.doesNotMatch(text, /(?:needs?|requires?) (?:\[)?Claude Code/, file);
	}
});

// ---- the commands ----

let copy: ReturnType<typeof testCopy>;
let programs: string;
const { PATH } = process.env;
beforeEach(() => {
	copy = testCopy();
	programs = join(copy.root, "programs");
	mkdirSync(programs);
	process.env.PATH = programs;
});
afterEach(() => {
	process.env.PATH = PATH;
	copy.remove();
});
const calls = () => readFileSync(join(programs, "calls"), "utf8").trim();
/** It writes down how it was called; what is given fails, or is said. */
function program(name: string, fails = "nothing", says = "") {
	const file = join(programs, name);
	writeFileSync(
		file,
		`#!/bin/sh\necho "${name} $*" >> "${programs}/calls"\nprintf '${says}\\n'\ncase "$*" in ${fails}*) exit 1;; esac\n`,
	);
	chmodSync(file, 0o755);
}

test("a page that is not right is written again; a skill for Claude Code alone is left", () => {
	const page = ".claude/skills/walk/SKILL.md";
	copy.write(
		".agents/skills/walk/SKILL.md",
		"---\nname: walk\ndescription: Goes out.\n---\n\nPut on shoes.\n",
	);
	copy.write(".claude/skills/mine/SKILL.md", "---\nname: mine\n---\nMine.");
	assert.deepEqual(writePages(copy.root), ["walk"]);
	const text = readFileSync(join(copy.root, page), "utf8");
	assert.match(text, /^---\nname: walk\ndescription: Goes out\.\n---\n/);
	assert.match(text, /Read `\.agents\/skills\/walk\/SKILL\.md`/);
	assert.doesNotMatch(text, /shoes/);
	assert.deepEqual(writePages(copy.root), []);
	copy.write(page, `${text}More.`);
	assert.deepEqual(writePages(copy.root), ["walk"]);
	copy.write(".agents/skills/walk/SKILL.md", "");
	assert.throws(() => writePages(copy.root), /has no head/);
	rmSync(join(copy.root, ".agents"), { recursive: true });
	writePages(copy.root);
	assert.ok(!existsSync(join(copy.root, page)), "its skill is gone");
	assert.ok(existsSync(join(copy.root, ".claude/skills/mine/SKILL.md")));
});

test("which assistant: the one that was said, else the only one there is, else it is asked", () => {
	const said: string[] = [];
	const say = (text: string) => said.push(text);
	assert.equal(assistantOf(copy.root), null);
	assert.throws(() => assistantCommand([], say, copy.root), /Which assistant/);
	program("codex");
	assert.deepEqual(
		[assistantOf(copy.root)?.name, assistantOf(copy.root)?.said],
		["Codex", false],
	);
	program("claude");
	assert.equal(assistantOf(copy.root), null, "two: nobody guesses");
	assistantCommand(["claude", "code"], say, copy.root);
	assert.equal(assistantOf(copy.root)?.assistant, "claude");
	assistantCommand(["Cursor"], say, copy.root);
	assert.equal(assistantOf(copy.root)?.name, "Cursor");
	assert.match(said.join("\n"), /Cursor cannot judge/);
	assert.throws(() => assistantCommand(["$(rm)"], say, copy.root));
});

const online = () => {
	copy.write(
		"profile/hosting.json",
		JSON.stringify({
			version: 1,
			provider: "railway",
			project: "p",
			environment: "e",
			apps: {
				food: { service: "s", url: "https://food.example", live: true },
			},
		}),
	);
};
const food = {
	module: { id: "food", app: { connector: true } },
} as unknown as Entry;
const connect = async (...args: string[]) => {
	const said: string[] = [];
	await connectCommand(
		args,
		async () => ({ apps: [food] }),
		(text) => said.push(text),
		copy.root,
	);
	return said.join("\n");
};
const URL_OF_FOOD = "https://food.example/api/mcp";

test("an app is connected in the words of each assistant, and any other is told the address", async () => {
	online();
	program("codex");
	assistantCommand(["codex"], () => {}, copy.root);
	assert.match(await connect("food"), /Codex is connected.*open another one/s);
	assert.deepEqual(calls().split("\n"), [
		"codex mcp logout food",
		"codex mcp remove food",
		`codex mcp add food --url ${URL_OF_FOOD}`,
	]);
	assistantCommand(["opencode"], () => {}, copy.root);
	program("opencode");
	await assert.rejects(
		connect("food"),
		/did not work: opencode mcp auth food/,
		"a sign in that was refused ends well there",
	);
	program(
		"opencode",
		"nothing",
		"\\033[32m✓\\033[0m food \\033[90mauthenticated",
	);
	assert.match(await connect("food"), /opencode is connected/);
	assert.match(await connect("food", "--remove"), /take "food" out of "mcp"/);

	assistantCommand(["claude"], () => {}, copy.root);
	const printed = await connect("food");
	assert.match(printed, /claude is not found/);
	assert.ok(
		printed.includes(`claude mcp add --transport http food ${URL_OF_FOOD}`),
	);
	assert.match(printed, /claude mcp login food/);

	assistantCommand(["Cursor"], () => {}, copy.root);
	const other = await connect("food");
	assert.ok(other.includes(URL_OF_FOOD));
	assert.match(other, /MCP server over HTTP.*OAuth, in the browser/s);
	await assert.rejects(connect("food; ls", "--remove"), /not the id/);
});

test("the sign in that wants a terminal is given one", () => {
	const login = HOW.claude.connect("food", "x").at(-1);
	assert.equal(login?.terminal, true);
	const command = ["/a b/claude", "mcp", "login", "food"];
	assert.deepEqual(inTerminal(command, "darwin", "/s"), [
		...["/s", "-q", "/dev/null"],
		...command,
	]);
	assert.deepEqual(inTerminal(command, "linux", "/s"), [
		...["/s", "-qec", "'/a b/claude' mcp login food", "/dev/null"],
	]);
	assert.equal(inTerminal(command, "win32", "/s"), null);
});

test(
	"a program that refuses to work without a terminal finds one",
	{ skip: process.platform !== "linux" && "the command is another there" },
	() => {
		process.env.PATH = `${programs}${delimiter}${PATH}`;
		const command = inTerminal(["sh", "-c", "test -t 0 && test -t 1"]);
		assert.ok(command);
		const run = (args: string[]) =>
			spawnSync(args[0], args.slice(1), { stdio: "ignore" }).status;
		assert.equal(run(command), 0);
		assert.equal(run(["sh", "-c", "test -t 0"]), 1);
	},
);

test("in a sandbox, a command that needs the computer is refused before it does anything", () => {
	const codex = { CODEX_SANDBOX_NETWORK_DISABLED: "1" };
	assert.equal(inSandbox(codex), true);
	for (const args of [["start"], ["backup", "food"], ["code", "--new"]])
		assert.throws(
			() => refuseInSandbox(args[0], args.slice(1), codex),
			/Nothing was done.*outside of it/,
		);
	refuseInSandbox("status", [], codex);
	refuseInSandbox("code", [], codex);
	refuseInSandbox("start", [], {});
});
