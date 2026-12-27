// Looks for what must never be published: secrets, and traces of a real person. Two lists: patterns that
// are wrong in any repository (scan-patterns.ts), and the words of this copy: its own secrets, the names of the
// profile, and `.local/private-terms.txt` (one a line, never in git), where whoever publishes writes their
// own names, places and accounts.
//
// The report names the file, the line and the kind. It never prints what it found.

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { readLocal } from "./local.ts";
import { personalFiles } from "./personal.ts";
import { PATTERNS, type Pattern } from "./scan-patterns.ts";
import { git, list, Refusal, ROOT } from "./shell.ts";

export type Finding = { where: string; line: number; kind: string };

const TERMS = join(".local", "private-terms.txt");
const TOO_BIG = 3 * 1024 * 1024;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole words only, whatever the case, so that a short name does not match inside another word. */
const termPattern = (term: string, kind = "private term", flags = "giu") => ({
	kind,
	find: new RegExp(
		`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`,
		flags,
	),
});

/** First names that the examples and the tests of this project give to people nobody is. */
const OF_EXAMPLES = new Set(
	"alex ana ben jo joe kim lee leo lou max maya mia noor nour robin sam yan zoe".split(
		" ",
	),
);

export type Terms = {
	/** the words of the person who publishes; null: they wrote no list */
	words: string[] | null;
	/** the secrets of this very copy */
	secrets: string[];
	/** the names of the profile, whole and in parts, as they are written: many are words too */
	names: string[];
	/** those that the examples of the project use too: looking for them would find only these */
	leftOut: string[];
};

/** What to look for besides the patterns. */
export function readTerms(root = ROOT): Terms {
	const file = join(root, TERMS);
	const values = (x: unknown): string[] =>
		typeof x === "string"
			? [x]
			: typeof x === "object" && x !== null
				? Object.values(x).flatMap(values)
				: [];
	const names = [
		...new Set(namesOf(root).flatMap((n) => [n, ...n.split(/[\s-]+/)])),
	].filter((n) => n.length >= 3);
	const isExample = (n: string) => OF_EXAMPLES.has(n.toLowerCase());
	return {
		words: existsSync(file)
			? readFileSync(file, "utf8")
					.split("\n")
					.map((l) => l.trim())
					.filter((l) => l && !l.startsWith("#"))
			: null,
		secrets: ["secrets.json", "keys.json"]
			.flatMap((name) => values(readLocal<unknown>(root, name, {})))
			.filter((s) => s.length >= 8),
		names: names.filter((n) => !isExample(n)),
		leftOut: names.filter(isExample),
	};
}

/** Read as it is: a profile with a mistake in it still says who lives here. */
function namesOf(root: string): string[] {
	try {
		const { people } = JSON.parse(
			readFileSync(join(root, "profile", "profile.json"), "utf8"),
		) as { people: Record<string, { name?: unknown }> };
		return Object.values(people).flatMap(({ name }) =>
			typeof name === "string" ? [name.trim()] : [],
		);
	} catch {
		return [];
	}
}

export const patternsFor = ({ words, secrets, names }: Terms): Pattern[] => [
	...PATTERNS,
	...[...(words ?? []), ...secrets].map((t) => termPattern(t)),
	...names.map((n) => termPattern(n, "a name of the profile", "gu")),
];

/** What a scan that found nothing may say: what was looked for, and no more. */
export function lookedFor({ words, secrets, names, leftOut }: Terms): string {
	const mine = [
		secrets.length ? "the secrets of this copy" : "",
		names.length ? `the names of the profile (${names.length})` : "",
		words ? `your words in ${TERMS} (${words.length})` : "",
	].filter(Boolean);
	return [
		`Nothing found of what was looked for: ${[...new Set(PATTERNS.map((p) => p.kind)), ...mine].join(", ")}.`,
		words
			? ""
			: `NOT looked for: your own words. Write in ${TERMS}, one a line, the names, places, employers and accounts that must never be published.`,
		leftOut.length
			? `NOT looked for: ${leftOut.join(", ")}, for the examples of the project use this name too.`
			: "",
		"Nobody read the pictures, nor what a sentence tells about someone in ordinary words: read what you publish.",
	]
		.filter(Boolean)
		.join("\n");
}

/** What one text holds. The name of the file is read too: a trace can be there. */
export function scanText(
	where: string,
	content: string,
	patterns: Pattern[] = PATTERNS,
): Finding[] {
	const found: Finding[] = [];
	const look = (text: string, line: number) => {
		for (const { kind, find, real } of patterns)
			for (const match of text.matchAll(find))
				if (!real || real(match)) found.push({ where, line, kind });
	};
	look(where, 0);
	for (const [i, text] of content.split("\n").entries()) look(text, i + 1);
	return found;
}

/** The text of a file, whatever its encoding; null when it is not text. */
function textOf(bytes: Buffer): string | null {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString("utf16le");
	if (bytes[0] === 0xfe && bytes[1] === 0xff)
		return Buffer.from(bytes.subarray(0, bytes.length & ~1))
			.swap16()
			.toString("utf16le");
	return bytes.subarray(0, 8000).includes(0) ? null : bytes.toString("utf8");
}

/** Files that hold no text, and that a look is enough to check. Any other unreadable file is reported. */
const PICTURE = /\.(?:png|jpe?g|webp|gif|ico|woff2?|wasm)$/i;
const UNREAD = "not read: look at it yourself";

function scanBytes(
	where: string,
	name: string,
	bytes: Buffer,
	patterns: Pattern[],
) {
	const text = bytes.length > TOO_BIG ? null : textOf(bytes);
	const found = scanText(where, text ?? "", patterns);
	if (text === null && !PICTURE.test(name))
		found.push({ where, line: 0, kind: UNREAD });
	return found;
}

const needed = (out: string | null) => {
	if (out === null)
		throw new Refusal("git could not be read here, so nothing was checked.");
	return out;
};

/** The files git has or would add. In someone's own copy, what they wrote is theirs: left out. */
export function scanFiles(root = ROOT): Finding[] {
	const patterns = patternsFor(readTerms(root));
	const files = list(
		needed(
			git(
				["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
				root,
			),
		),
	);
	const theirs = new Set(personalFiles(files));
	return files.flatMap((file) => {
		const path = join(root, file);
		const stat = lstatSync(path, { throwIfNoEntry: false });
		if (theirs.has(file) || !stat) return [];
		// of a link, git keeps the address
		if (stat.isSymbolicLink())
			return scanText(file, readlinkSync(path), patterns);
		return stat.isFile()
			? scanBytes(file, file, readFileSync(path), patterns)
			: [];
	});
}

/** Every version of every file, every message and signature: what publishing a repository really shows. */
export function scanHistory(root = ROOT): Finding[] {
	const patterns = patternsFor(readTerms(root));
	const found: Finding[] = [];
	const objects = needed(git(["rev-list", "--objects", "--all"], root))
		.split("\n")
		.map((l) => /^([0-9a-f]+) (.+)$/.exec(l))
		.filter((m) => m !== null);
	// a picture an app kept: never public, and too many of them to read
	const isPicture = (file: string) => /^backups\/[^/]+\.files\//i.test(file);
	const contents = readObjects(
		objects.filter(([, , file]) => !isPicture(file)).map(([, id]) => id),
		root,
	);
	for (const [, id, file] of objects) {
		if (isPicture(file))
			found.push({ where: file, line: 0, kind: "picture of a person" });
		const bytes = contents.get(id);
		if (bytes)
			found.push(
				...scanBytes(`${file} (${id.slice(0, 8)})`, file, bytes, patterns),
			);
	}
	const log = needed(
		// not the names of the authors: signing a commit is a choice, an address may be an accident
		git(["log", "--all", "--format=%h <%ae> <%ce> %B"], root),
	);
	const tags = needed(
		git(
			[
				"for-each-ref",
				"refs/tags",
				"--format=%(refname) %(taggeremail) %(contents)",
			],
			root,
		),
	);
	found.push(...scanText("commit messages", log, patterns));
	found.push(...scanText("tags", tags, patterns));
	return found;
}

/** The files among these objects, read by one git process. */
function readObjects(ids: string[], root: string): Map<string, Buffer> {
	const out = execFileSync("git", ["cat-file", "--batch"], {
		cwd: root,
		input: ids.join("\n"),
		maxBuffer: 1024 * 1024 * 1024,
	});
	const contents = new Map<string, Buffer>();
	for (let at = 0; at < out.length;) {
		const end = out.indexOf(10, at);
		const [id, type, size] = out.subarray(at, end).toString().split(" ");
		const last = end + 1 + Number(size);
		if (type === "blob") contents.set(id, out.subarray(end + 1, last));
		at = last + 1;
	}
	return contents;
}
