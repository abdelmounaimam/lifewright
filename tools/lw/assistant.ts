// Which assistant this copy is used with, and `lw assistant`, which remembers it for this computer. Any one
// that can run commands will do: those below are known by their commands, any other goes by its name alone.

import { parseArgs } from "node:util";

import {
	canJudge,
	ENGINES,
	type EngineId,
	JUDGES,
	JUDGES_IN_WORDS,
} from "./engines.ts";
import { readLocal, writeLocal } from "./local.ts";
import { findProgram, Refusal, ROOT } from "./shell.ts";

type Known = {
	name: string;
	program: string;
	/** what a conversation leaves behind that this copy cannot erase, and who removes it */
	leaves: (root: string) => string;
	/** who receives what is said to it, and where its rules are */
	sends: string;
};

export const KNOWN: Record<string, Known> = {
	claude: {
		name: "Claude Code",
		program: "claude",
		leaves: (root) =>
			`the conversations that Claude Code keeps on this computer, in clear, and the connectors of this folder. Theirs to delete, from another terminal once this one is closed: claude purge "${root}" (with --dry-run first, to see). Conversations begun in another folder are under that one`,
		sends:
			"what was said to Claude, and what it read in the apps: Anthropic keeps it by its own rules, https://code.claude.com/docs/en/data-usage#data-retention says which, and how to ask for its deletion",
	},
	codex: {
		name: "Codex",
		program: "codex",
		leaves: () =>
			"the conversations that Codex keeps on this computer, in clear, in the folder sessions of ~/.codex (or of CODEX_HOME), with those of every other folder. Theirs to delete, once this one is closed. And the connectors: pnpm lw connect <id> --remove, before the rest is erased",
		sends:
			"what was said to Codex, and what it read in the apps: OpenAI keeps it by its own rules, https://openai.com/policies says which, and how to ask for its deletion",
	},
	opencode: {
		name: "opencode",
		program: "opencode",
		leaves: () =>
			"the conversations that opencode keeps on this computer, in clear: opencode session list, then opencode session delete <session>. And the connectors: pnpm lw connect <id> --remove, before the rest is erased",
		sends:
			"what was said to opencode, and what it read in the apps: the company of the model they chose there keeps it by its own rules",
	},
	gemini: {
		name: "Gemini CLI",
		program: "gemini",
		leaves: () =>
			"the conversations that Gemini CLI keeps on this computer, in ~/.gemini. Theirs to delete, once this one is closed. And the connectors: pnpm lw connect <id> --remove, before the rest is erased",
		sends:
			"what was said to Gemini, and what it read in the apps: Google keeps it by its own rules",
	},
};

/** The one nobody named. */
export const UNKNOWN: Pick<Known, "leaves" | "sends"> = {
	leaves: () =>
		"the conversations that their assistant keeps on this computer, and the connectors they made in it. Theirs to delete, the way it does that",
	sends:
		"what was said to their assistant, and what it read in the apps: the company behind it keeps it by its own rules (Anthropic for Claude, OpenAI for Codex and ChatGPT)",
};

type Remembered = {
	/** one of KNOWN, or the name of another one in the words they use */
	assistant: string;
	/** who judges in its place (`lw work`) */
	judge?: EngineId;
	/** the model of the judge, for a program that works with those of any company */
	model?: string;
};

export type Assistant = Remembered & {
	name: string;
	/** false: found on this computer, nobody said it */
	said: boolean;
};

const FILE = "assistant.json";
const onThisComputer = () =>
	Object.keys(KNOWN).filter((id) => findProgram(KNOWN[id].program));

/** The one that was said, else the only one there is. Null: nobody knows. */
export function assistantOf(root = ROOT): Assistant | null {
	const kept = readLocal<Remembered | null>(root, FILE, null);
	const found = onThisComputer();
	const one = kept ?? (found.length === 1 ? { assistant: found[0] } : null);
	return (
		one && {
			...one,
			name: KNOWN[one.assistant]?.name ?? one.assistant,
			said: kept !== null,
		}
	);
}

const NAMES = [...Object.keys(KNOWN), "or the name of another one"].join(", ");
export const askWhich = () =>
	`Which assistant does this copy work with? You know which one you are: pnpm lw assistant <name> (${NAMES}).`;

/** Who judges what strangers wrote, for this copy. A Refusal says what to do. */
export function judgeOf(root = ROOT): { id: EngineId; model?: string } {
	const mine = assistantOf(root);
	if (!mine) throw new Refusal(askWhich());
	const id = mine.judge ?? mine.assistant;
	if (canJudge(id)) return { id, model: mine.model };
	throw new Refusal(
		`${mine.name} cannot judge what strangers wrote, for nobody saw Lifewright run it with every tool taken away: ${JUDGES_IN_WORDS} can. With one that is installed and signed in here: pnpm lw assistant ${mine.assistant} --judge ${JUDGES.join(" or ")}. Without it the app works, and only this look is not done.`,
	);
}

export function assistantCommand(
	args: string[],
	say: (text: string) => void,
	root = ROOT,
) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { judge: { type: "string" }, model: { type: "string" } },
	});
	const before = assistantOf(root);
	const given = positionals.join(" ").trim();
	const assistant =
		Object.keys(KNOWN).find((id) =>
			[id, KNOWN[id].name.toLowerCase()].includes(given.toLowerCase()),
		) ??
		(given || before?.assistant);
	if (!assistant) throw new Refusal(askWhich());
	if (!/^[\p{L}\d][\p{L}\d ._-]{0,39}$/u.test(assistant))
		throw new Refusal("The name of an assistant is a word or two.");
	const { judge, model } = values;
	if (judge !== undefined && !canJudge(judge))
		throw new Refusal(`"${judge}" cannot judge. ${JUDGES_IN_WORDS} can.`);
	if (given || judge || model) {
		const same = before?.assistant === assistant ? before : undefined;
		writeLocal(root, FILE, {
			assistant,
			judge: judge ?? same?.judge,
			// a model is the one of a program: another judge does not know it
			model:
				model ?? (judge && judge !== same?.judge ? undefined : same?.model),
		} satisfies Remembered);
	}
	const now = assistantOf(root);
	say(
		`This copy works with ${now?.name}${now?.said ? "" : " (the only one found on this computer; nobody said it)"}.`,
	);
	try {
		const { id, model: chosen } = judgeOf(root);
		say(
			`What strangers wrote is judged by ${ENGINES[id].name}${chosen ? `, with ${chosen}` : ""}, with no tool in hand.`,
		);
	} catch (e) {
		say(e instanceof Error ? e.message : String(e));
	}
}
