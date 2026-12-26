// Files of the person: books, documents, notes, captions. Their own copy; a protected one is refused.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname, posix } from "node:path";
import { inflateRawSync } from "node:zlib";

import type { TextHead } from "@lifewright/core/knowledge";

import { Refusal } from "../lw/shell.ts";
import type { Block } from "./base.ts";
import { blocksOfCaptions, looksTranslated } from "./captions.ts";
import { decodeEntities, pageHead, readable } from "./html.ts";

/** What a file or a page gives, before it has an id. */
export type Found = {
	/** when its title is not enough to name it: the chapters of a book, in order */
	id?: string;
	title: string;
	/** empty when it does not say */
	author: string;
	date: string;
	kind: TextHead["kind"];
	obtained: string;
	blocks: Block[];
};

/** Text of any encoding: what it says it is, UTF-8, or the one of older Windows files. */
export function decode(bytes: Uint8Array, said?: string): string {
	if (said)
		try {
			return new TextDecoder(said).decode(bytes);
		} catch {
			// a name nobody knows: looked at like the others
		}
	const [a, b] = bytes;
	if (a === 0xff && b === 0xfe)
		return new TextDecoder("utf-16le").decode(bytes);
	if (a === 0xfe && b === 0xff)
		return new TextDecoder("utf-16be").decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

/** The name of a file from a title, in any script. */
export const slug = (title: string) =>
	title
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.normalize("NFC")
		.toLowerCase()
		.replace(/['’]/g, "")
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
		.slice(0, 60)
		.replace(/^-+|-+$/g, "") || "text";

export const numbered = (paragraphs: string[]): Block[] =>
	paragraphs.map((text, i) => ({ place: `¶ ${i + 1}`, text }));

/** Paragraphs are separated by an empty line; in a text that has none, each line is one. */
export function paragraphsOf(text: string): string[] {
	const clean = text.replace(/\r\n?/g, "\n").trim();
	return clean
		.split(/\n[^\S\n]*\n/.test(clean) ? /\n(?:[^\S\n]*\n)+/ : "\n")
		.map((p) => p.replace(/\s+/g, " ").trim())
		.filter((p) => /[\p{L}\p{N}]/u.test(p));
}

/** A web page, from the internet or saved by the person. */
export const readPage = (html: string, obtained: string): Found => {
	const { title, author, date, changed } = pageHead(html);
	return {
		title,
		author,
		date: date || changed || "unknown",
		kind: "article",
		// which of the two counts depends on the page: an essay is from its first day, a table of rates from its last
		obtained:
			date && changed > date
				? `${obtained}. Published on ${date}, changed on ${changed}`
				: obtained,
		blocks: numbered(readable(html)),
	};
};

/** The files of a zip, by name. */
export function unzip(zip: Buffer): Map<string, () => Buffer> {
	const files = new Map<string, () => Buffer>();
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
	if (end < 0) throw new Refusal("This file is damaged, or is not an .epub.");
	const count = zip.readUInt16LE(end + 10);
	let at = zip.readUInt32LE(end + 16);
	for (let i = 0; i < count; i++) {
		const method = zip.readUInt16LE(at + 10);
		const size = zip.readUInt32LE(at + 20);
		const [name, extra, comment] = [28, 30, 32].map((o) =>
			zip.readUInt16LE(at + o),
		);
		const local = zip.readUInt32LE(at + 42);
		files.set(zip.toString("utf8", at + 46, at + 46 + name), () => {
			const from =
				local +
				30 +
				zip.readUInt16LE(local + 26) +
				zip.readUInt16LE(local + 28);
			const content = zip.subarray(from, from + size);
			return method === 0 ? content : inflateRawSync(content);
		});
		at += 46 + name + extra + comment;
	}
	return files;
}

/** Hiding the fonts of a book is not a protection of its text. */
const FONTS_ONLY = /idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/;

/** One text for each chapter: that is how a book is quoted and read. */
export function readEpub(bytes: Buffer): Found[] {
	const files = unzip(bytes);
	const read = (name: string) => {
		const file = files.get(name);
		if (!file) throw new Refusal(`This .epub is damaged: it has no ${name}.`);
		return decode(file());
	};
	const encrypted = files.has("META-INF/encryption.xml")
		? [
				...read("META-INF/encryption.xml").matchAll(
					/EncryptionMethod[^>]*Algorithm="([^"]*)"/g,
				),
			]
		: [];
	if (encrypted.some(([, how]) => !FONTS_ONLY.test(how)))
		throw new Refusal(
			"This book is protected against copying, and that is not worked around. The person's own notes and highlights, or an edition sold without protection, will do.",
		);
	const opf = /full-path="([^"]+)"/.exec(read("META-INF/container.xml"))?.[1];
	if (!opf) throw new Refusal("This .epub is damaged: it names no book.");
	const book = read(opf);
	const of = (name: string) =>
		decodeEntities(
			new RegExp(`<dc:${name}\\b[^>]*>([^<]*)<`).exec(book)?.[1] ?? "",
		).trim();
	const hrefs = new Map(
		[...book.matchAll(/<(?:\w+:)?item\s[^>]*>/g)].map(([tag]) => [
			/\sid="([^"]*)"/.exec(tag)?.[1],
			/\shref="([^"]*)"/.exec(tag)?.[1] ?? "",
		]),
	);
	return (
		[...book.matchAll(/<(?:\w+:)?itemref\s[^>]*idref="([^"]*)"/g)]
			.map(([, id]) =>
				posix.join(
					posix.dirname(opf),
					decodeURIComponent(decodeEntities(hrefs.get(id) ?? "")),
				),
			)
			.filter((name) => files.has(name))
			.map((name, i) => {
				const html = read(name);
				const [, heading = ""] =
					/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html) ?? [];
				const chapter = decodeEntities(heading.replace(/<[^>]*>/g, " "))
					.replace(/\s+/g, " ")
					.trim();
				return {
					id: `${slug(of("title"))}-${String(i + 1).padStart(2, "0")}`,
					title: `${of("title")}${chapter && chapter !== of("title") ? `, ${chapter}` : ""}`,
					author: of("creator"),
					date: "unknown",
					kind: "book" as const,
					obtained: "the person's own .epub",
					blocks: numbered(readable(html)),
				};
			})
			// covers, half titles and blank pages
			.filter((c) => c.blocks.reduce((n, b) => n + b.text.length, 0) > 400)
	);
}

export function readPdf(bytes: Uint8Array): Block[] {
	const run = spawnSync("pdftotext", ["-enc", "UTF-8", "-q", "-", "-"], {
		input: bytes,
		maxBuffer: 256 * 1024 * 1024,
		windowsHide: true,
	});
	if (run.error && "code" in run.error && run.error.code === "ENOENT")
		throw new Refusal(
			"A .pdf needs pdftotext (from Poppler, free), which is not on this computer. Install it: brew install poppler (macOS), winget install oschwartz10612.Poppler (Windows), the package poppler-utils (Linux). Then the same command again.",
		);
	if (run.status !== 0)
		throw new Refusal(
			`This .pdf could not be read: ${run.stderr.toString().trim() || "it is damaged or protected"}.`,
		);
	const pages = run.stdout
		.toString("utf8")
		.split("\f")
		.map((page, i) => ({
			place: `p. ${i + 1}`,
			// a word cut at the end of a line is one word
			text: page
				.replace(/(\p{Ll})-\r?\n(?=\p{Ll})/gu, "$1")
				.replace(/\s+/g, " ")
				.trim(),
		}));
	const written = pages.filter((p) => /[\p{L}\p{N}]/u.test(p.text));
	if (written.reduce((n, p) => n + p.text.length, 0) < 60 * pages.length)
		throw new Refusal(
			"This .pdf holds pictures of pages, not their text (a scan). Ask the person for a version whose text can be selected.",
		);
	return written;
}

export function readFile(path: string): Found[] {
	const type = extname(path).toLowerCase();
	const bytes = readFileSync(path);
	const name = basename(path, extname(path));
	const found = {
		title: name.replace(/[_-]+/g, " ").trim(),
		author: "",
		date: "unknown",
	};
	const from = `the person's file ${basename(path)}`;
	switch (type) {
		case ".epub":
			return readEpub(bytes);
		case ".pdf":
			return [
				{
					...found,
					kind: "document",
					obtained: `${from}. Pages are counted from the first of the file`,
					blocks: readPdf(bytes),
				},
			];
		case ".vtt":
		case ".srt": {
			const captions = decode(bytes);
			if (looksTranslated(captions))
				throw new Refusal(
					"These captions were translated by a machine: they are not the words that were said. Look for the track in the language that is spoken.",
				);
			return [
				{
					...found,
					kind: "video",
					obtained: `${from} (captions)`,
					blocks: blocksOfCaptions(captions),
				},
			];
		}
		case ".html":
		case ".htm": {
			const page = readPage(decode(bytes), from);
			return [{ ...page, title: page.title || found.title }];
		}
		case ".txt":
		case ".md": {
			const text = decode(bytes);
			return [
				{
					...found,
					title: /^#[ \t]+(.+)$/m.exec(text)?.[1].trim() ?? found.title,
					kind: "document",
					obtained: from,
					blocks: numbered(paragraphsOf(text)),
				},
			];
		}
		default:
			throw new Refusal(
				`A ${type || "file without extension"} cannot be read. These can: .txt .md .html .pdf .epub .vtt .srt. Ask the person for one of them, or save the text yourself in a .txt.`,
			);
	}
}
