// Stops a push that would make someone's life public. Git calls it before every push, with the lines
// "<local ref> <local id> <remote ref> <remote id>" on its input.
//
// It refuses when what is pushed holds something personal and the repository is not known to be private.
// Not knowing is a refusal: a wrong refusal costs a question, a wrong push cannot be taken back.
//
// It is installed as a copy inside the git folder. A hook kept among the files of the project would not
// exist on a branch that does not have them, and git says nothing when a hook is missing.

import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { neverPublic } from "./personal.ts";
import { git as run, list, read, Refusal, ROOT } from "./shell.ts";

export type Visibility = "private" | "public" | "unknown";

/** Without the replacements someone may have set: git sends the real objects, not those. */
const git = (args: string[], root: string) =>
	run(["--no-replace-objects", ...args], root);

const GONE = /^0+$/;

/** "owner/name" for an address of github.com, in any of the ways git writes one; null for the rest. */
export function githubName(url: string): string | null {
	const path =
		/^(?:https?:\/\/(?:[^@/]*@)?|ssh:\/\/git@|git:\/\/|git@)github\.com(?::\d+)?[:/](.+)$/i.exec(
			url,
		)?.[1];
	const name = path?.replace(/\/+$/, "").replace(/\.git$/, "");
	// the wiki of a repository is as public as the repository
	return name && /^[\w.-]+\/[\w.-]+$/.test(name)
		? name.replace(/\.wiki$/, "")
		: null;
}

/** Addresses the person said are private: a server of their own, another host than GitHub. */
const saidPrivate = (url: string, root: string) =>
	(run(["config", "--get-all", "lifewright.private"], root) ?? "")
		.split("\n")
		.includes(url);

export async function visibilityOf(
	url: string,
	root = ROOT,
): Promise<Visibility> {
	// a folder on this computer or on a disk
	if (/^(?:\/|\.|file:|[A-Za-z]:[\\/])/.test(url)) return "private";
	if (saidPrivate(url, root)) return "private";
	const name = githubName(url);
	if (!name) return "unknown";
	const known = read("gh", [
		"repo",
		"view",
		name,
		"--json",
		"visibility",
		"--jq",
		".visibility",
	]);
	if (known) return known === "PRIVATE" ? "private" : "public";
	try {
		const answer = await fetch(`https://github.com/${name}`, {
			method: "HEAD",
			signal: AbortSignal.timeout(8000),
		});
		// anything else, "not found" included, proves nothing
		return answer.ok ? "public" : "unknown";
	} catch {
		return "unknown";
	}
}

/** What the push holds that must not be public: personal files, in any version, and what is no commit. */
export function personalInPush(lines: string, root = ROOT): string[] {
	const found = new Set<string>();
	for (const line of lines.split("\n").filter(Boolean)) {
		const [localRef = "", local, remoteRef = "", remote] = line.split(" ");
		// a branch being deleted sends nothing
		if (!local || GONE.test(local)) continue;
		if ([localRef, remoteRef].some((r) => r.startsWith("refs/notes/"))) {
			found.add(`${localRef} (git notes, whose content is not read)`);
			continue;
		}
		const target = git(["rev-parse", "--verify", `${local}^{}`], root);
		const type = target && git(["cat-file", "-t", target], root);
		if (!target || !type) throw unreadable();
		if (type !== "commit") {
			found.add(`${localRef} (files outside of any commit)`);
			continue;
		}
		const known =
			remote &&
			!GONE.test(remote) &&
			git(["cat-file", "-e", remote], root) !== null;
		const files = git(
			[
				"log",
				"--format=",
				"--name-only",
				"-z",
				"-m",
				"--root",
				known ? `${remote}..${target}` : target,
			],
			root,
		);
		if (files === null) throw unreadable();
		for (const f of neverPublic(list(files))) found.add(f);
	}
	return [...found].sort((a, b) => a.localeCompare(b));
}

const unreadable = () =>
	new Refusal(
		"Push stopped: the commits could not be read, so nothing proves that they hold nothing personal.",
	);

export async function guardPush(
	url: string,
	lines: string,
	root = ROOT,
	look: (url: string, root: string) => Promise<Visibility> = visibilityOf,
) {
	const files = personalInPush(lines, root);
	if (!files.length) return;
	const visibility = await look(url, root);
	if (visibility === "private") return;
	const shown = files.slice(0, 5).map((f) => `  ${f}`);
	if (files.length > shown.length)
		shown.push(`  and ${files.length - shown.length} more`);
	throw new Refusal(
		[
			visibility === "public"
				? "Push stopped: this repository is public, and this push holds personal files."
				: "Push stopped: this push holds personal files, and nothing proves that this repository is private.",
			...shown,
			visibility === "public"
				? "They go only to a private repository. Nothing was sent."
				: `On GitHub, sign in so that it can be checked (gh auth login). Elsewhere, if the person confirms that only they can read it: git config --add lifewright.private ${url}\nNothing was sent.`,
		].join("\n"),
	);
}

const MARK = "# The guard of Lifewright (tools/lw/guard.ts)";
const HOOK = `#!/bin/sh
${MARK}: nothing personal goes to a public repository.
exec node "$(git rev-parse --git-common-dir)/lifewright/pre-push.ts" "$@"
`;
const PARTS = ["guard.ts", "personal.ts", "shell.ts", "pre-push.ts"];

/** Puts the guard in place, or brings it up to date. Returns what prevents it, null when it is on. */
export function installGuard(root = ROOT): string | null {
	const common = run(
		["rev-parse", "--path-format=absolute", "--git-common-dir"],
		root,
	);
	if (!common) return "this folder is not a git repository";
	const hooks = join(common, "hooks");
	const hook = join(hooks, "pre-push");
	if (existsSync(hook) && !readFileSync(hook, "utf8").includes(MARK))
		return `another program has its own ${hook}: join the two by hand`;

	const home = join(common, "lifewright");
	mkdirSync(home, { recursive: true });
	mkdirSync(hooks, { recursive: true });
	for (const part of PARTS)
		copyFileSync(join(import.meta.dirname, part), join(home, part));
	writeFileSync(join(home, "package.json"), '{"type":"module"}\n');
	writeFileSync(hook, HOOK);
	chmodSync(hook, 0o755);
	const used = () =>
		run(["rev-parse", "--path-format=absolute", "--git-path", "hooks"], root);
	// a setting of the whole computer sends git to other hooks: this copy uses its own
	if (used() !== hooks)
		run(["config", "--local", "core.hooksPath", hooks], root);
	return used() === hooks ? null : "git uses other hooks than its own";
}
