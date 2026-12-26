// Looks for what must never be published: secrets, and traces of a real person. Two lists: patterns that
// are wrong in any repository, and the words of `.local/private-terms.txt` (one a line, never in git),
// where whoever publishes writes their own names, places and accounts.
//
// The report names the file, the line and the kind. It never prints what it found.

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { readLocal } from "./local.ts";
import { personalFiles } from "./personal.ts";
import { git, list, Refusal, ROOT } from "./shell.ts";

export type Finding = { where: string; line: number; kind: string };

const TERMS = join(".local", "private-terms.txt");
const TOO_BIG = 3 * 1024 * 1024;

/** Addresses that belong to nobody: the domains reserved for examples, and robots. */
const NOBODY =
	/@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|domain\.com|example|test|invalid|localhost)$|^(?:git|noreply|no-reply)@|@users\.noreply\.github\.com$/i;
/** Names used as an example of a home folder, or that a server uses. */
const EXAMPLE_HOME =
	/^(?:you|me|user|name|username|runner|node|app|sam|alex)$/i;

const ibanIsReal = (text: string) => {
	const s = text.replaceAll(" ", "");
	if (s.length < 15 || s.length > 34) return false;
	const digits = (s.slice(4) + s.slice(0, 4))
		.split("")
		.map((c) => Number.parseInt(c, 36))
		.join("");
	return BigInt(digits) % 97n === 1n;
};

/** The check digit of a payment card. */
const cardIsReal = (text: string) => {
	const digits = text.replace(/\D/g, "").split("").reverse().map(Number);
	if (digits.length < 13 || digits.length > 19 || new Set(digits).size < 4)
		return false;
	const sum = digits.reduce((total, d, i) => {
		const n = i % 2 ? d * 2 : d;
		return total + (n > 9 ? n - 9 : n);
	}, 0);
	return sum % 10 === 0;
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
		// national forms, written with the word that says what they are, or in pairs as in France
		kind: "phone number",
		find: /\b0[1-9](?:[ .]\d{2}){4}\b|\b(?:tel|phone|mobile|cell)\W{1,4}\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/gi,
	},
	{
		kind: "card number",
		find: /\b\d{4}([ -]?)\d{4}\1\d{4}\1\d{1,7}\b/g,
		real: ([m]) => cardIsReal(m),
	},
	{
		kind: "password",
		find: /\b(?:password|passwd|secret|api_?key|token)["']?\s*[:=]\s*["']([^"'\s]{8,})["']/gi,
		// a name of a variable, a placeholder, a word of the interface: no digit mixed with letters
		real: ([, value]) =>
			/\d/.test(value) &&
			/[a-z]/i.test(value) &&
			!/^(?:your|example|test|dev|\$|<)|0123456789|(.)\1{5}/i.test(value),
	},
	{
		kind: "address with a password",
		find: /\b[a-z][a-z+]*:\/\/[^\s:/@"'`$<{]+:([^\s@/"'`$<{]+)@([\w.-]+)/gi,
		real: ([, password, host]) =>
			!/^(?:localhost|127\.0\.0\.1|db|postgres)$/.test(host) &&
			password.length > 3 &&
			!NOBODY.test(`@${host}`),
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

/** The words to look for: those of the person who publishes, and the secrets of this very copy. */
export function readTerms(root = ROOT): string[] {
	const file = join(root, TERMS);
	const words = existsSync(file)
		? readFileSync(file, "utf8")
				.split("\n")
				.map((l) => l.trim())
				.filter((l) => l && !l.startsWith("#"))
		: [];
	const values = (x: unknown): string[] =>
		typeof x === "string"
			? [x]
			: typeof x === "object" && x !== null
				? Object.values(x).flatMap(values)
				: [];
	const secrets = ["secrets.json", "keys.json"].flatMap((name) =>
		values(readLocal<unknown>(root, name, {})),
	);
	return [...words, ...secrets.filter((s) => s.length >= 8)];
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
	terms: string[],
) {
	const text = bytes.length > TOO_BIG ? null : textOf(bytes);
	const found = scanText(where, text ?? "", terms);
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
	const terms = readTerms(root);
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
		if (stat.isSymbolicLink()) return scanText(file, readlinkSync(path), terms);
		return stat.isFile()
			? scanBytes(file, file, readFileSync(path), terms)
			: [];
	});
}

/** Every version of every file, every message and signature: what publishing a repository really shows. */
export function scanHistory(root = ROOT): Finding[] {
	const terms = readTerms(root);
	const found: Finding[] = [];
	const objects = needed(git(["rev-list", "--objects", "--all"], root))
		.split("\n")
		.map((l) => /^([0-9a-f]+) (.+)$/.exec(l))
		.filter((m) => m !== null);
	const contents = readObjects(
		objects.map(([, id]) => id),
		root,
	);
	for (const [, id, file] of objects) {
		const bytes = contents.get(id);
		if (bytes)
			found.push(
				...scanBytes(`${file} (${id.slice(0, 8)})`, file, bytes, terms),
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
	found.push(...scanText("commit messages", log, terms));
	found.push(...scanText("tags", tags, terms));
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
