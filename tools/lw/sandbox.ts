// Some assistants run their commands in a sandbox: without the network, not even the one of this computer, and
// where what is started ends with the command. An app started there would be reached by nobody, and one that
// runs outside would look stopped.

import { Refusal } from "./shell.ts";

/** Codex says so in what it gives to a command. Another assistant may say nothing: AGENTS.md has the rule. */
export const inSandbox = (env: NodeJS.ProcessEnv = process.env) =>
	Boolean(env.CODEX_SANDBOX) || env.CODEX_SANDBOX_NETWORK_DISABLED === "1";

export const OUTSIDE =
	"Your commands run in a sandbox, without the network and the programs of this computer. Run pnpm lw outside of it: ask for that with the command, and the person allows it.";

/** They speak to an app, start one, or go on the internet. The others read and write files of this folder. */
const NEED_THE_COMPUTER = new Set([
	"backup",
	"check",
	"client",
	"connect",
	"deploy",
	"erase",
	"keys",
	"requests",
	"restore",
	"start",
	"stop",
	"update",
	"work",
]);

export function refuseInSandbox(
	name: string,
	args: string[],
	env: NodeJS.ProcessEnv = process.env,
) {
	if (!inSandbox(env)) return;
	if (
		NEED_THE_COMPUTER.has(name) ||
		(name === "code" && args.includes("--new"))
	)
		throw new Refusal(`Nothing was done. ${OUTSIDE}`);
}
