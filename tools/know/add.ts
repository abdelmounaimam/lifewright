// `lw know add`: links and files become texts. What is there already is left alone, so the same command
// goes on where it stopped; what fails is written in missing.json and tried again the next time.

import { existsSync, rmSync, statSync } from "node:fs";
import { BlockList, isIP } from "node:net";
import { join } from "node:path";

import { wordsOf } from "@lifewright/core/knowledge/search";

import { Refusal } from "../lw/shell.ts";
import {
	type Block,
	formatText,
	parseText,
	readMissing,
	readSubject,
	readText,
	type Text,
	textFile,
	textIds,
	writeJson,
	writeWhole,
} from "./base.ts";
import {
	decode,
	type Found,
	readFile,
	readPage,
	readPdf,
	slug,
} from "./files.ts";
import {
	listVideos,
	SlowDown,
	videoLink,
	videoText,
	videoTextId,
	youtubeAddress,
	ytDlp,
	type YtDlp,
} from "./youtube.ts";

export type Outside = {
	ytDlp: YtDlp;
	fetch: (url: string, options: RequestInit) => Promise<Response>;
	wait: (ms: number) => Promise<unknown>;
};
const OUTSIDE: Outside = {
	ytDlp,
	fetch,
	wait: (ms) => new Promise((done) => setTimeout(done, ms)),
};

const isLink = (source: string) => /^https?:\/\//.test(source);

/** What one helper reads whole and still remembers. A longer document is cut in parts of this size. */
const PART_WORDS = 15_000;
/** Under that, there is nothing to learn: music, a cover, a page that did not load. */
const FEW = 30;
/** Above that, the person chooses: each text costs them something to distil. */
const MANY = 60;

export const countWords = (blocks: Block[]) =>
	blocks.reduce((n, b) => n + wordsOf(b.text).length, 0);

export function cutInParts(blocks: Block[], most = PART_WORDS): Block[][] {
	const total = countWords(blocks);
	const each = total / Math.ceil(total / most);
	const parts: Block[][] = [[]];
	let read = 0;
	for (const block of blocks) {
		if (read >= each * parts.length) parts.push([]);
		parts[parts.length - 1].push(block);
		read += countWords([block]);
	}
	return parts;
}

/** The texts to write for what one link or file gave. */
function textsOf(
	found: Found[],
	link: string,
	options: { author?: string; date?: string },
): Text[] {
	return found.flatMap((f) => {
		const author = options.author ?? f.author;
		if (!author)
			throw new Refusal(
				'Nothing in it says who wrote it. Add --author "Their name".',
			);
		if (countWords(f.blocks) < FEW)
			throw new Refusal(
				link
					? "Almost no text could be read in this page: it builds itself in the browser, or it asks to sign in. Ask the person to open it and save it, or its text, in a file; then add the file."
					: "There is almost no text in this file.",
			);
		const parts = f.kind === "video" ? [f.blocks] : cutInParts(f.blocks);
		return parts.map((blocks, i) => ({
			head: {
				id:
					(f.id ?? slug(f.title)) +
					(parts.length > 1 ? `-${String(i + 1).padStart(2, "0")}` : ""),
				title:
					parts.length > 1
						? `${f.title} (part ${i + 1} of ${parts.length})`
						: f.title,
				author,
				date: options.date ?? f.date,
				link,
				kind: f.kind,
				obtained: f.obtained,
			},
			blocks,
		}));
	});
}

const HERE = new BlockList();
for (const [net, bits] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.168.0.0", 16],
] as const)
	HERE.addSubnet(net, bits);
for (const [net, bits] of [
	["::", 127],
	["fc00::", 7],
	["fe80::", 10],
] as const)
	HERE.addSubnet(net, bits, "ipv6");

/** An address of this computer or of the network of the house. */
function isHome({ hostname }: URL) {
	const host = hostname.replace(/^\[|\]$/g, "");
	const kind = isIP(host);
	return kind
		? HERE.check(host, kind === 6 ? "ipv6" : "ipv4")
		: !host.includes(".") ||
				/\.(?:local|internal|localhost|lan|home)$/.test(host);
}

/** A page may send elsewhere, but not into the person's own network: it would be read, and kept as if the
 * site had said it. */
async function follow(link: string, outside: Outside) {
	let url = new URL(link);
	for (let hops = 0; hops < 10; hops++) {
		const answer = await outside
			.fetch(url.href, {
				headers: { "user-agent": "Mozilla/5.0 (compatible; Lifewright)" },
				redirect: "manual",
				signal: AbortSignal.timeout(30_000),
			})
			.catch(() => {
				throw new Refusal("The site did not answer.");
			});
		const to = answer.status >= 300 && answer.headers.get("location");
		if (!to || answer.status >= 400) return answer;
		const next = new URL(to, url);
		if (!/^https?:$/.test(next.protocol) || (isHome(next) && !isHome(url)))
			throw new Refusal(
				"The site sends to an address of this computer or of the network at home. It was not read.",
			);
		url = next;
	}
	throw new Refusal("The site sends from page to page.");
}

async function readLink(link: string, outside: Outside): Promise<Found[]> {
	const answer = await follow(link, outside);
	if (!answer.ok)
		throw new Refusal(
			`The site answered ${answer.status}${[401, 403, 429].includes(answer.status) ? ": it does not want to be read by a program. Ask the person to open the page and save it in a file" : ""}.`,
		);
	const type = answer.headers.get("content-type") ?? "";
	const bytes = new Uint8Array(await answer.arrayBuffer());
	const day = new Date().toISOString().slice(0, 10);
	const name =
		decodeURIComponent(new URL(link).pathname.split("/").at(-1) ?? "")
			.replace(/\.\w+$/, "")
			.replace(/[_-]+/g, " ")
			.trim() || new URL(link).hostname;
	if (type.includes("pdf"))
		return [
			{
				title: name,
				author: "",
				date: "unknown",
				kind: "document",
				obtained: `the .pdf of the site on ${day}. Pages are counted from the first of the file`,
				blocks: readPdf(bytes),
			},
		];
	if (!/html|xml/.test(type))
		throw new Refusal(
			`This link gives ${type || "something unknown"}, not a page to read.`,
		);
	const [, inPage] =
		/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(
			new TextDecoder("latin1").decode(bytes.subarray(0, 4000)),
		) ?? [];
	const [, inAnswer] = /charset\s*=\s*"?([\w-]+)/i.exec(type) ?? [];
	const page = readPage(
		decode(bytes, inAnswer ?? inPage),
		`the page as it was on ${day}, read by a program: tables and boxes may be out of place`,
	);
	return [
		{
			...page,
			title: page.title || name,
			author: page.author || new URL(link).hostname,
		},
	];
}

export async function add(
	folder: string,
	sources: string[],
	options: { last?: number; author?: string; date?: string },
	say: (text: string) => void,
	outside: Outside = OUTSIDE,
) {
	const missing = readMissing(folder);
	const failed: string[] = [];
	const authors = new Set<string>();
	let added = 0;
	let there = 0;
	let videos = 0;

	/** the titles of what is there, by link: a long page has several parts */
	const links = new Map<string, string[]>();
	const remember = ({ link, title }: Text["head"]) =>
		link && links.set(link, [...(links.get(link) ?? []), title]);
	for (const id of textIds(folder)) {
		const { text } = readText(folder, id);
		if (text) remember(text.head);
	}
	const isWhole = (titles: string[] = []) =>
		titles.length >=
		Number(/\(part \d+ of (\d+)\)$/.exec(titles[0] ?? "")?.[1] ?? 1);

	const keep = (text: Text) => {
		const content = formatText(text);
		// what is written must read back, or a quote could never be checked
		const { problems } = parseText(content);
		if (problems.length) throw new Refusal(problems.join("; "));
		writeWhole(textFile(folder, text.head.id), content);
		remember(text.head);
		authors.add(text.head.author);
		added++;
		say(
			`+ ${text.head.id}  ${text.head.date}  ${countWords(text.blocks)} words  ${text.head.title}`,
		);
	};
	const fail = (what: string, title: string, error: unknown, wanted = true) => {
		if (!(error instanceof Refusal)) throw error;
		failed.push(what);
		say(`NOT OBTAINED ${title || what}: ${error.message}`);
		// a wrong file or list is a mistake of the command, a page or a video is a source they wanted
		if (!wanted) return;
		missing[what] = { title, why: error.message };
		writeJson(join(folder, "missing.json"), missing);
	};
	const obtained = (link: string) => {
		if (!missing[link]) return;
		delete missing[link];
		if (Object.keys(missing).length)
			writeJson(join(folder, "missing.json"), missing);
		else rmSync(join(folder, "missing.json"));
	};

	const addVideos = async (list: { id: string; title: string }[]) => {
		for (const { id, title } of list) {
			const link = videoLink(id);
			if (existsSync(textFile(folder, videoTextId(id)))) {
				there++;
				continue;
			}
			// a person watching would not open them faster
			if (videos++) await outside.wait(6000 + Math.random() * 6000);
			try {
				const text = videoText(id, outside.ytDlp);
				if (countWords(text.blocks) < FEW)
					throw new Refusal("Almost nothing is said in it.");
				keep({
					...text,
					head: {
						...text.head,
						author: options.author ?? text.head.author,
						date: options.date ?? text.head.date,
					},
				});
				obtained(link);
			} catch (error) {
				if (error instanceof SlowDown) throw error;
				fail(link, title, error);
			}
		}
	};

	/** Two texts may have the same title: each keeps its own name. */
	const freeId = (id: string) => {
		const ids = new Set(textIds(folder));
		let n = 2;
		while (ids.has(`${id}-${n}`)) n++;
		return ids.has(id) ? `${id}-${n}` : id;
	};

	const addFile = (file: string) => {
		if (!statSync(file, { throwIfNoEntry: false })?.isFile())
			throw new Refusal(
				"It is neither a link that starts with https:// nor a file that exists.",
			);
		const texts = textsOf(readFile(file), "", options);
		if (!texts.length) throw new Refusal("There is almost no text in it.");
		const changed = texts.filter((t) => {
			if (!existsSync(textFile(folder, t.head.id))) return false;
			const old = readText(folder, t.head.id).text?.blocks;
			return (
				JSON.stringify(old) !==
				JSON.stringify(parseText(formatText(t)).text?.blocks)
			);
		});
		if (changed.length)
			throw new Refusal(
				`${changed.map((t) => `texts/${t.head.id}.md`).join(", ")} is there with other words. If this is the new version of the same text, delete the old one, then add it again and distil it again. If it is another text, give the file another name.`,
			);
		for (const text of texts)
			if (existsSync(textFile(folder, text.head.id))) there++;
			else keep(text);
	};

	let slow: SlowDown | null = null;
	for (const source of sources) {
		const video = youtubeAddress(source);
		try {
			if (video && "video" in video) {
				await addVideos([{ id: video.video, title: "" }]);
			} else if (video) {
				const list = listVideos(video.list, options.last, outside.ytDlp);
				if (!list.length) throw new Refusal("No video was found there.");
				if (list.length > MANY && !options.last)
					throw new Refusal(
						`There are ${list.length} videos. Choose with the person: --last 30 for the most recent ones, or the links of those that matter for their question.`,
					);
				await addVideos(list);
			} else if (isLink(source)) {
				if (isWhole(links.get(source))) there++;
				else {
					for (const text of textsOf(
						await readLink(source, outside),
						source,
						options,
					)) {
						// a part that was lost comes back alone
						if (links.get(source)?.includes(text.head.title)) continue;
						text.head.id = freeId(text.head.id);
						keep(text);
					}
					obtained(source);
				}
			} else addFile(source);
		} catch (error) {
			if (error instanceof SlowDown) {
				slow = error;
				break;
			}
			fail(source, "", error, isLink(source) && !(video && "list" in video));
		}
	}

	say(
		`${added} added, ${there} already there, ${failed.length} not obtained${failed.length ? ". The same command tries again what failed, and only that" : ""}.`,
	);
	const { data } = readSubject(folder);
	const strangers = [...authors].filter(
		(a) =>
			data &&
			!data.voices.some((v) => v.name.toLowerCase() === a.toLowerCase()),
	);
	if (strangers.length)
		say(
			`Not among the voices of subject.json: ${strangers.join(", ")}. What they say will be shown as said by a guest. If it is the name of a channel of one of the voices, write the person's name as author in the head of the text (--author does it for all).`,
		);
	if (slow) throw slow;
	return { added, there, failed };
}
