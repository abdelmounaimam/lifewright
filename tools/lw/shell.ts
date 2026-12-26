// Small helpers of the lw command. Only Node, nothing to install: lw answers on a computer where
// `pnpm install` has never run.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/** The root of this copy. */
export const ROOT = resolve(import.meta.dirname, "..", "..");

/** What a command printed, or null when it failed or does not exist. Never throws, never asks. */
export function read(
	command: string,
	args: string[],
	cwd = ROOT,
	timeout = 20_000,
) {
	const run = spawnSync(command, args, {
		cwd,
		encoding: "utf8",
		timeout,
		maxBuffer: 256 * 1024 * 1024,
		stdio: ["ignore", "pipe", "ignore"],
		windowsHide: true,
		// on Windows these are scripts, which only a shell starts
		shell:
			process.platform === "win32" &&
			["pnpm", "claude", "railway"].includes(command),
	});
	return run.status === 0 ? run.stdout.trim() : null;
}

export const git = (args: string[], cwd = ROOT) => read("git", args, cwd);

/** NUL separated output: file names with spaces or accents come out whole. */
export const list = (out: string | null) =>
	(out ?? "").split("\0").filter(Boolean);

/** Whether `pnpm install` ran in this copy. */
export const installed = (root = ROOT) =>
	existsSync(join(root, "node_modules", "@lifewright", "core"));

/** Someone who works on Lifewright itself, not on their own life: no welcome, no setup. */
export const isDeveloper = (root = ROOT) =>
	existsSync(join(root, ".local", "developer"));

/** A message for a person, without a stack: what is wrong and what to do about it. */
export class Refusal extends Error {}
