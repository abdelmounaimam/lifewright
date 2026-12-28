// Stops a push that would make someone's life public. Git calls it before every push, with the lines
// "<local ref> <local id> <remote ref> <remote id>" on its input.
//
// It refuses when what is pushed holds something personal and the repository is not known to be private.
// Not knowing is a refusal: a wrong refusal costs a question, a wrong push cannot be taken back.
//
// Two things are compared: the path of each file, and the content of those of the personal folders, for
// `git subtree split` and `git filter-branch` give the same file another path. What they do not see: a personal
// text that was changed or copied by hand into another file, a short one (SHORT), and an app of extensions/
// that is sent under another name, which is how an app is given to the project. `pnpm lw scan` reads those.
//
// It is installed as a copy inside the git folder. A hook kept among the files of the project would not
// exist on a branch that does not have them, and git says nothing when a hook is missing.

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { neverPublic, PERSONAL, personalFiles } from "./personal.ts";
import { findProgram, git as run, list, read, Refusal, ROOT } from "./shell.ts";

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
		const sent = known ? `${remote}..${target}` : target;
		const files = git(
			["log", "--format=", "--name-only", "-z", "-m", "--root", sent],
			root,
		);
		if (files === null) throw unreadable();
		const byPath = neverPublic(list(files));
		for (const f of byPath.length ? byPath : underAnotherName(sent, root))
			found.add(f);
	}
	return [...found].sort((a, b) => a.localeCompare(b));
}

/** Files as short as this are the same in many places: an empty one, a "{}". */
const SHORT = 40;

/** "<object> <path>" for each file and folder, as git rev-list says it. */
const objectsOf = (args: string[], root: string) => {
	const said = git(["rev-list", "--objects", ...args], root);
	if (said === null) throw unreadable();
	return new Map(
		said.split("\n").flatMap((line) => {
			const at = line.indexOf(" ");
			return at > 0 && at < line.length - 1
				? [[line.slice(0, at), line.slice(at + 1)] as const]
				: [];
		}),
	);
};

const THEIRS = PERSONAL.map((f) => `:(icase,top)${f}`);

/** What is sent, and that a personal folder of this copy has too, in any version. */
function underAnotherName(sent: string, root: string): string[] {
	const theirs = objectsOf(["--all", "--", ...THEIRS], root);
	if (!theirs.size) return [];
	const isOurs = copiesOfTheProject(root);
	const found: string[] = [];
	for (const [id, path] of objectsOf([sent], root)) {
		const from = theirs.get(id);
		if (!from || !personalFiles([from]).length) continue;
		if (git(["cat-file", "-t", id], root) !== "blob") continue;
		if (Number(git(["cat-file", "-s", id], root)) <= SHORT || isOurs(id))
			continue;
		found.push(`${path} (it is ${from})`);
		// enough to refuse, and to say why
		if (found.length === 20) break;
	}
	return found;
}

/**
 * Whether a file of a personal folder is only a copy of one of the project: a licence, a .gitignore, a template
 * they began from. It is, when the same content was outside of those folders before each commit that put it
 * there, and stayed. A note that goes the other way was in their folder first, or came in both at once; one
 * that was moved there because it is private did not stay.
 */
function copiesOfTheProject(root: string) {
	const trees = new Map<string, Set<string>>();
	const outside = (commit: string) => {
		let ids = trees.get(commit);
		if (!ids) {
			ids = new Set();
			for (const line of list(git(["ls-tree", "-r", "-z", commit], root))) {
				const [about, path = ""] = line.split("\t");
				if (!neverPublic([path]).length) ids.add(about.split(" ")[2]);
			}
			trees.set(commit, ids);
		}
		return ids;
	};
	return (id: string) => {
		const said = git(
			["log", "--all", "--format=%H", `--find-object=${id}`, "--", ...THEIRS],
			root,
		);
		const commits = (said ?? "").split("\n").filter(Boolean);
		return (
			commits.length > 0 &&
			commits.every((c) => outside(c).has(id) && outside(`${c}^`).has(id))
		);
	};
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
const PARTS = ["guard.ts", "personal.ts", "shell.ts", "pre-push.ts"];
/** What a pre-push hook of someone else calls to have both. */
const CALL =
	'"$(git rev-parse --git-common-dir)/lifewright/pre-push" "$@" || exit 1';

const quoted = (path: string) =>
	`'${path.replaceAll("\\", "/").replaceAll("'", `'\\''`)}'`;

/**
 * The guard as a program. A desktop git client starts it with a short list of folders, without those where this
 * computer has Node and gh: they are written here. Without any Node nothing proves what is in the push, and a
 * leak cannot be taken back: it is refused, with the way to repair it.
 */
function guardScript() {
	const gh = findProgram("gh");
	return `#!/bin/sh
${MARK}: nothing personal goes to a public repository.
${gh ? `PATH="$PATH":${quoted(dirname(gh))}\n` : ""}for node in ${quoted(process.execPath)} "$(command -v node)"; do
	if [ -n "$node" ] && [ -x "$node" ]; then
		exec "$node" "$(git rev-parse --git-common-dir)/lifewright/pre-push.ts" "$@"
	fi
done
echo "Push stopped, nothing was sent: the guard that keeps personal files out of public repositories needs Node, and this computer has none where git looks. To repair it: install Node (https://nodejs.org), then run in this folder: node tools/lw/lw.ts doctor" >&2
exit 1
`;
}

/** The hook where nobody else has one. */
const HOOK = `#!/bin/sh
${MARK}
exec "$(git rev-parse --git-common-dir)/lifewright/pre-push" "$@"
`;

/** The hooks that git runs on the computer of a person, and that change nothing by being there. */
const NAMES = [
	"applypatch-msg",
	"commit-msg",
	"post-applypatch",
	"post-checkout",
	"post-commit",
	"post-merge",
	"post-rewrite",
	"pre-applypatch",
	"pre-auto-gc",
	"pre-commit",
	"pre-merge-commit",
	"pre-push",
	"pre-rebase",
	"prepare-commit-msg",
];

/** A hook that goes on to theirs. Where that is, is asked each time: they may change it. */
const chained = (name: string) => `#!/bin/sh
${MARK}: then the hooks that were there before.
theirs=$(git config --type=path --show-scope --get-all core.hooksPath | grep -v '^local' | tail -n 1 | cut -f 2-)
theirs="\${theirs:-$(git rev-parse --git-common-dir)/hooks}/${name}"
${
	name === "pre-push"
		? `lines=$(cat)
lines() { [ -z "$lines" ] || printf '%s\\n' "$lines"; }
lines | "$(git rev-parse --git-common-dir)/lifewright/pre-push" "$@" || exit 1
[ -x "$theirs" ] || exit 0
lines | "$theirs" "$@"`
		: `[ -x "$theirs" ] || exit 0
exec "$theirs" "$@"`
}
`;

/**
 * Puts the guard in place, or brings it up to date. Returns what prevents it, null when it is on. Nobody loses a
 * hook by it:
 *   nothing there               a pre-push in the hooks of this copy
 *   hooks for the whole         hooks of our own, that go on to theirs. A setting of this copy leads git to
 *   computer, or a pre-push     them, and what the person has is not touched
 *   a setting of this copy      it is theirs, and it stays. The guard is off until their pre-push calls it
 * Some assistants run commands where the git folder cannot be written (the sandbox of Codex): the guard that is
 * there already stays as it is, and is on.
 */
export function installGuard(root = ROOT): string | null {
	try {
		return putInPlace(root);
	} catch (e) {
		const { code = "" } = e as NodeJS.ErrnoException;
		if (!["EROFS", "EACCES", "EPERM"].includes(code)) throw e;
		if (isThere(root)) return null;
		return `the git folder of this copy cannot be written from here (${code}). Run pnpm lw doctor where it can: outside of the sandbox of the assistant, if that is what forbids it`;
	}
}

function isThere(root: string) {
	const path = (...args: string[]) =>
		run(["rev-parse", "--path-format=absolute", ...args], root) ?? "";
	const hook = join(path("--git-path", "hooks"), "pre-push");
	const text = existsSync(hook) ? readFileSync(hook, "utf8") : "";
	return (
		(text.includes(MARK) || text.includes(CALL)) &&
		["pre-push", ...PARTS].every((part) =>
			existsSync(join(path("--git-common-dir"), "lifewright", part)),
		)
	);
}

function putInPlace(root: string): string | null {
	const path = (...args: string[]) =>
		run(["rev-parse", "--path-format=absolute", ...args], root);
	const common = path("--git-common-dir");
	if (!common) return "this folder is not a git repository";
	const home = join(common, "lifewright");
	const plain = join(common, "hooks");
	const chain = join(home, "hooks");
	mkdirSync(chain, { recursive: true });
	mkdirSync(plain, { recursive: true });
	for (const part of PARTS)
		put(
			join(home, part),
			readFileSync(join(import.meta.dirname, part), "utf8"),
		);
	put(join(home, "package.json"), '{"type":"module"}\n');
	put(join(home, "pre-push"), guardScript(), 0o755);

	const used = () => path("--git-path", "hooks") ?? "";
	const setting = run(["config", "--local", "--get", "core.hooksPath"], root);
	// made by this file, today or in a version that did not chain, here or before the folder was moved
	const ours =
		setting !== null &&
		([plain, chain].some((p) => same(p, setting)) ||
			(/\/\.git\/(?:lifewright\/)?hooks\/?$/.test(setting) &&
				!existsSync(setting)));
	if (setting === null || ours) {
		const elsewhere = (
			run(["config", "--show-scope", "--get-all", "core.hooksPath"], root) ?? ""
		)
			.split("\n")
			.some((line) => /^(?:system|global)\t/.test(line));
		const hook = join(plain, "pre-push");
		const isFree =
			!existsSync(hook) || readFileSync(hook, "utf8").includes(MARK);
		const wanted = elsewhere || !isFree ? chain : null;
		if (wanted)
			for (const name of NAMES) put(join(chain, name), chained(name), 0o755);
		else put(hook, HOOK, 0o755);
		// written only when it changes: between two settings a push would find no guard
		if (setting !== wanted)
			run(
				wanted
					? ["config", "--local", "core.hooksPath", wanted]
					: ["config", "--local", "--unset-all", "core.hooksPath"],
				root,
			);
		if (same(used(), wanted ?? plain)) return null;
	}
	// theirs: a setting of this copy, or a stronger one, of a worktree or of the command
	const mine = join(used(), "pre-push");
	if (existsSync(mine) && readFileSync(mine, "utf8").includes(CALL))
		return null;
	return `this copy has its own setting of git hooks (core.hooksPath), and it was left as it is: ${used()}. To have both, write this line at the top of ${mine}, after "#!/bin/sh", and make the file executable: ${CALL}`;
}

const same = (one: string, other: string) => {
	const real = (p: string) => (existsSync(p) ? realpathSync(p) : resolve(p));
	return real(one) === real(other);
};

/** Written only when it changes: this runs with every command, and a push may be reading it. */
function put(file: string, text: string, mode?: number) {
	if (!existsSync(file) || readFileSync(file, "utf8") !== text)
		writeFileSync(file, text);
	if (mode && (statSync(file).mode & 0o777) !== mode) chmodSync(file, mode);
}

/** The guard, put in place by the way of another command, and what to say when it is off. A folder without git
 * has nothing to guard. */
export function guardAnyway(root = ROOT): string | null {
	if (!existsSync(join(root, ".git"))) return null;
	let problem: string | null;
	try {
		problem = installGuard(root);
	} catch (e) {
		problem = e instanceof Error ? e.message : String(e);
	}
	return (
		problem &&
		`WARNING: the guard that keeps personal files out of a public repository is OFF: ${problem}. Push nothing until that is fixed.`
	);
}
