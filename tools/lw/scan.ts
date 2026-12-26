// Looks for what must never be published: secrets, and traces of a real person. Two lists: patterns that
// are wrong in any repository, and the words of `.local/private-terms.txt` (one a line, never in git),
// where whoever publishes writes their own names, places and accounts.
//
// The report names the file, the line and the kind. It never prints what it found.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { personalFiles } from "./personal.ts";
import { git, list, ROOT } from "./shell.ts";

export type Finding = { where: string; line: number; kind: string };

const TERMS = join(".local", "private-terms.txt");
const TOO_BIG = 3 * 1024 * 1024;

/** Addresses that belong to nobody: the domains reserved for examples, and robots. */
const NOBODY =
	/@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost)$|^(?:git|noreply|no-reply)@|@users\.noreply\.github\.com$/i;
/** Names used as an example of a home folder. */
const EXAMPLE_HOME = /^(?:you|me|user|name|username|runner|node|sam|alex)$/i;

const ibanIsReal = (text: string) => {
	const s = text.replaceAll(" ", "");
	if (s.length < 15 || s.length > 34) return false;
	const digits = (s.slice(4) + s.slice(0, 4))
		.split("")
		.map((c) => Number.parseInt(c, 36))
		.join("");
	return BigInt(digits) % 97n === 1n;
};

type Pattern = {
	kind: string;
	find: RegExp;
	/** false: it only looks like one */
	real?: (match: RegExpMatchArray) => boolean;
};

const PATTERNS: Pattern[] = [
	{ kind: "private key", find: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
	{
		kind: "access token",
		find: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|sk-[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{10,}|GOCSPX-[\w-]{20,})/g,
	},
	{
		kind: "signed token",
		find: /\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{20,}/g,
	},
	{
		kind: "email address",
		// not after "//": the user of an address (https://user@host) is not a mailbox
		find: /(?<!\/\/[^\s/@]*)[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi,
		// a package at a version (h3@2.0.1-rc.22) or an image at a scale (icon@2x.png) is not an address
		real: ([m]) => !NOBODY.test(m) && !/@\d/.test(m),
	},
	{
		kind: "bank account",
		find: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
		real: ([m]) => ibanIsReal(m),
	},
	{
		kind: "phone number",
		find: /(?<![\w.+-])\+[1-9]\d{0,2}[ .-]?(?:\(?\d{1,4}\)?[ .-]?){2,5}\d{2,4}(?![\w.])/g,
		real: ([m]) => {
			const digits = m.replace(/\D/g, "").length;
			return digits >= 10 && digits <= 15;
		},
	},
	{
		kind: "home folder of a real account",
		find: /(?:\/home\/|\/Users\/|C:\\+Users\\+)([\w.-]+)/g,
		real: (m) => !EXAMPLE_HOME.test(m[1]),
	},
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole words only, whatever the case, so that a short name does not match inside another word. */
const termPattern = (term: string): Pattern => ({
	kind: "private term",
	find: new RegExp(
		`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`,
		"giu",
	),
});

export function readTerms(root = ROOT): string[] {
	const file = join(root, TERMS);
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith("#"));
}

/** What one text holds. The name of the file is read too: a trace can be there. */
export function scanText(
	where: string,
	content: string,
	terms: string[],
): Finding[] {
	const patterns = [...PATTERNS, ...terms.map(termPattern)];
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

const isText = (bytes: Buffer) => !bytes.subarray(0, 8000).includes(0);

/** The files git has or would add. In someone's own copy, their folders are theirs: left out. */
export function scanFiles(root = ROOT): Finding[] {
	const terms = readTerms(root);
	const files = list(
		git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], root),
	);
	const theirs = new Set(personalFiles(files));
	return files.flatMap((file) => {
		const path = join(root, file);
		if (theirs.has(file) || !existsSync(path)) return [];
		const { size } = statSync(path);
		if (size > TOO_BIG)
			return [{ where: file, line: 0, kind: "file too big to check" }];
		const bytes = readFileSync(path);
		return scanText(file, isText(bytes) ? bytes.toString("utf8") : "", terms);
	});
}

/** Every version of every file, and every commit message: what publishing a repository really shows. */
export function scanHistory(root = ROOT): Finding[] {
	const terms = readTerms(root);
	const found: Finding[] = [];
	const objects = (git(["rev-list", "--objects", "--all"], root) ?? "")
		.split("\n")
		.map((l) => /^([0-9a-f]+) (.+)$/.exec(l))
		.filter((m) => m !== null);
	for (const [, id, file] of objects) {
		if (git(["cat-file", "-t", id], root) !== "blob") continue;
		const content = git(["cat-file", "blob", id], root) ?? "";
		found.push(
			...scanText(
				`${file} (${id.slice(0, 8)})`,
				content.includes("\0") ? "" : content,
				terms,
			),
		);
	}
	const log = git(["log", "--all", "--format=%h %an <%ae> %B"], root) ?? "";
	found.push(...scanText("commit messages", log, terms));
	return found;
}
