// `lw connect <id>`: gives their assistant the tools of an app. The app is an MCP server over HTTP behind a sign
// in: the assistant is told its address, a page opens in the browser, and the person types their code there.
//
// Each program has its own words for it. Those below were tried; any other assistant gets the address, and
// does it its own way.

import { spawnSync } from "node:child_process";
import { parseArgs, stripVTControlCharacters } from "node:util";

import type { Entry } from "@lifewright/core/registry";

import { askWhich, assistantOf, KNOWN } from "./assistant.ts";
import { onlineAddress } from "./hosting.ts";
import { addressOf, runningApp } from "./run.ts";
import { findProgram, Refusal, ROOT } from "./shell.ts";

type Step = {
	args: string[];
	/** it may fail: what it removes was perhaps never there */
	maybe?: boolean;
	/** it refuses to work outside of a terminal, and an assistant has none */
	terminal?: boolean;
	/** it ends well whatever happens: what it must say when all is right. It is not shown */
	says?: RegExp;
};
type How = {
	connect: (id: string, url: string) => Step[];
	remove: (id: string) => Step[];
	/** what is left to do once the steps are done */
	thenConnect?: (id: string) => string;
	thenRemove?: (id: string) => string;
};

/** One that was there under this name goes first: its address may be another one. */
export const HOW: Record<string, How> = {
	claude: {
		connect: (id, url) => [
			...HOW.claude.remove(id),
			{ args: ["mcp", "add", "--transport", "http", id, url] },
			{ args: ["mcp", "login", id], terminal: true },
		],
		remove: (id) => [
			{ args: ["mcp", "logout", id], maybe: true },
			{ args: ["mcp", "remove", id], maybe: true },
		],
	},
	codex: {
		// it signs in by itself as soon as the address is added
		connect: (id, url) => [
			...HOW.codex.remove(id),
			{ args: ["mcp", "add", id, "--url", url] },
		],
		remove: (id) => [
			{ args: ["mcp", "logout", id], maybe: true },
			{ args: ["mcp", "remove", id], maybe: true },
		],
	},
	opencode: {
		connect: (id, url) => [
			...HOW.opencode.remove(id),
			{ args: ["mcp", "add", id, "--url", url] },
			{ args: ["mcp", "auth", id] },
			// the sign in ends well even when it was refused
			{
				args: ["mcp", "auth", "list"],
				says: new RegExp(`\\b${id} +authenticated\\b`),
			},
		],
		remove: (id) => [{ args: ["mcp", "logout", id], maybe: true }],
		thenRemove: (id) =>
			`opencode has no command for the rest: take "${id}" out of "mcp" in its settings (opencode.json or opencode.jsonc, in ~/.config/opencode).`,
	},
	gemini: {
		connect: (id, url) => [
			...HOW.gemini.remove(id),
			{
				args: ["mcp", "add", "--scope", "user", "--transport", "http", id, url],
			},
		],
		remove: (id) => [
			{ args: ["mcp", "remove", "--scope", "user", id], maybe: true },
		],
		thenConnect: (id) =>
			`The sign in is left, and only the person can start it: in a conversation of Gemini CLI opened in this folder, which it must trust, they type /mcp auth ${id}`,
	},
};

const quoted = (word: string) =>
	/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
const inWords = (program: string, args: string[]) =>
	[program, ...args].map(quoted).join(" ");

/** The same command inside a terminal of its own. Null: this computer has no way to make one. */
export function inTerminal(
	command: string[],
	platform: NodeJS.Platform = process.platform,
	script = findProgram("script"),
): string[] | null {
	if (!script || platform === "win32") return null;
	return platform === "linux"
		? [script, "-qec", command.map(quoted).join(" "), "/dev/null"]
		: [script, "-q", "/dev/null", ...command];
}

const byHand = (name: string, id: string, url: string) =>
	`${name} is told of the app its own way, by you: ${id} is an MCP server over HTTP (streamable), at ${url}
The sign in is OAuth, in the browser: a page of the app opens, the person types their code (pnpm lw code) and accepts. There is no key to copy, and never give the code to a setting or a file.`;

const REOPEN =
	"A conversation that is open does not have these tools: they close it and open another one in this folder.";

/** Runs the steps, and stops at the first one that must not fail. */
function follow(program: string, found: string, steps: Step[], root: string) {
	let words = "";
	for (const { args, maybe, terminal, says } of steps) {
		// a step that only looks speaks of the one before
		if (!says) words = inWords(program, args);
		const alone = terminal && !process.stdin.isTTY;
		const command = alone ? inTerminal([found, ...args]) : [found, ...args];
		if (!command)
			throw new Refusal(
				`This needs a terminal, and there is none here. The person does it: in a conversation opened in this folder, they type /mcp, choose it, and Authenticate. Or, in a terminal in this folder: ${words}`,
			);
		const run = spawnSync(command[0], command.slice(1), {
			cwd: root,
			// what may fail says nothing; the others show the address of the page, in case no browser opens
			stdio: [
				"ignore",
				says ? "pipe" : maybe ? "ignore" : "inherit",
				maybe ? "ignore" : "inherit",
			],
			encoding: "utf8",
			timeout: 10 * 60_000,
			windowsHide: true,
		});
		const told = says ? stripVTControlCharacters(run.stdout ?? "") : "";
		if ((run.status !== 0 || (says && !says.test(told))) && !maybe)
			throw new Refusal(
				`This did not work: ${words}\nNothing is lost: once it is repaired, the same pnpm lw connect again.`,
			);
	}
}

export async function connectCommand(
	args: string[],
	apps: (ids: string[]) => Promise<{ apps: Entry[] }>,
	say: (text: string) => void,
	root = ROOT,
) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { remove: { type: "boolean" } },
	});
	if (!positionals.length)
		throw new Refusal("Usage: pnpm lw connect <id> [--remove]");
	const mine = assistantOf(root);
	if (!mine) throw new Refusal(askWhich());
	const how = HOW[mine.assistant];
	const program = KNOWN[mine.assistant]?.program;
	const found = program ? findProgram(program) : null;
	// one that left the profile, or whose code is gone, still has a connector to remove
	const ids = values.remove
		? positionals
		: (await apps(positionals)).apps
				.filter((e) => e.module.app?.connector)
				.map((e) => e.module.id);
	if (!ids.length) throw new Refusal("This app has no tools to give.");
	for (const id of ids) {
		if (!/^[a-z][a-z0-9_]*$/.test(id))
			throw new Refusal(`"${id}" is not the id of an app.`);
		const running = runningApp(id, root);
		const address =
			onlineAddress(id, root) ?? (running ? addressOf(running.port) : null);
		if (!values.remove && !address)
			throw new Refusal(`It does not run: pnpm lw start ${id}`);
		const url = `${address}/api/mcp`;
		if (!how) {
			say(
				values.remove
					? `${mine.name} forgets the MCP server "${id}" its own way: do it there.`
					: `${byHand(mine.name, id, url)}\n${REOPEN}`,
			);
			continue;
		}
		const steps = values.remove ? how.remove(id) : how.connect(id, url);
		if (!found) {
			say(
				`${program} is not found on this computer as a program that can be run from here. Run these, in this folder:\n${steps.map((s) => `  ${inWords(program, s.args)}${s.maybe ? "   (it may say that there is none)" : ""}`).join("\n")}`,
			);
		} else {
			if (!values.remove)
				say(
					`${id}: a page opens in the browser of the person. They type their code there (pnpm lw code) and accept. This waits for them, ten minutes at most.`,
				);
			follow(program, found, steps, root);
		}
		const then = values.remove ? how.thenRemove : how.thenConnect;
		if (then) say(then(id));
		else if (values.remove)
			say(`${id}: ${mine.name} is not connected to it any more.`);
		if (values.remove) continue;
		say(
			`${found && !then ? `${id}: ${mine.name} is connected to ${address}. ` : ""}${REOPEN}`,
		);
	}
}
