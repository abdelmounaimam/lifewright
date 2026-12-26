// Stops a push that would make someone's life public. Git calls it before every push
// (tools/git-hooks/pre-push) with the lines "<local ref> <local sha> <remote ref> <remote sha>".
//
// It refuses when the commits hold a personal folder and the repository is not known to be private. Not
// knowing is a refusal: a wrong refusal costs a question, a wrong push cannot be taken back.

import { personalFiles } from "./personal.ts";
import { git, list, read, Refusal, ROOT } from "./shell.ts";

export type Visibility = "private" | "public" | "unknown";

const GONE = /^0+$/;

/** "owner/name" for a GitHub address, in any of the ways git writes one. */
export const githubName = (url: string) =>
	/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? null;

export async function visibilityOf(url: string): Promise<Visibility> {
	// a folder on this computer or on a disk
	if (/^(?:\/|\.|file:|[A-Za-z]:\\)/.test(url)) return "private";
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
		// without an account, GitHub shows a public repository and answers 404 for a private one. A 404
		// may also be a typo, which the push itself will refuse.
		const answer = await fetch(`https://github.com/${name}`, {
			method: "HEAD",
			signal: AbortSignal.timeout(8000),
		});
		if (answer.ok) return "public";
		return answer.status === 404 ? "private" : "unknown";
	} catch {
		return "unknown";
	}
}

/** The personal files that the pushed commits hold, in any of their versions, not only the last one. */
export function personalInPush(lines: string, root = ROOT): string[] {
	const found = new Set<string>();
	for (const line of lines.split("\n").filter(Boolean)) {
		const [, local, , remote] = line.split(" ");
		// a branch being deleted sends nothing
		if (!local || GONE.test(local)) continue;
		const known = remote && !GONE.test(remote);
		const range =
			known && git(["cat-file", "-e", remote], root) !== null
				? [`${remote}..${local}`]
				: [local];
		const files = git(
			["log", "--format=", "--name-only", "-z", "-m", "--root", ...range],
			root,
		);
		if (files === null)
			throw new Refusal(
				"Push stopped: the commits could not be read, so it is not sure that nothing personal is in them.",
			);
		for (const f of personalFiles(list(files))) found.add(f);
	}
	return [...found].sort((a, b) => a.localeCompare(b));
}

export async function guardPush(
	url: string,
	lines: string,
	root = ROOT,
	look = visibilityOf,
) {
	const files = personalInPush(lines, root);
	if (!files.length) return;
	const visibility = await look(url);
	if (visibility === "private") return;
	const shown = files.slice(0, 5).map((f) => `  ${f}`);
	if (files.length > shown.length)
		shown.push(`  and ${files.length - shown.length} more`);
	throw new Refusal(
		[
			visibility === "public"
				? "Push stopped: this repository is public, and these commits hold personal files."
				: "Push stopped: these commits hold personal files, and nothing proves that this repository is private.",
			...shown,
			"Your life goes only to a private repository of yours. Nothing was sent.",
		].join("\n"),
	);
}
