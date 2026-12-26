// What turns a source into a text, on small invented ones. Nothing here goes on the internet.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { Refusal } from "../lw/shell.ts";
import { add, cutInParts, type Outside } from "./add.ts";
import { readMissing, readText, startSubject, textIds } from "./base.ts";
import { blocksOfCaptions, looksTranslated } from "./captions.ts";
import { decode, numbered, paragraphsOf, readEpub, slug } from "./files.ts";
import { pageHead, readable } from "./html.ts";
import { chooseTrack, type Ran, youtubeAddress } from "./youtube.ts";

const root = mkdtempSync(join(tmpdir(), "lifewright-know-"));
after(() => rmSync(root, { recursive: true, force: true }));
let folder = "";
let count = 0;
beforeEach(() => {
	folder = startSubject(`plants-${++count}`, root);
});

const sentence =
	"Water the pots when the first two centimetres of soil are dry, never on fixed days. ";
const long = sentence.repeat(4);

test("captions: rolling lines once, sounds left out, a stamp for each minute", () => {
	const rolling = `WEBVTT
Kind: captions

00:00:01.000 --> 00:00:03.000 align:start position:0%
 
water<00:00:01.500><c> the</c><00:00:02.000><c> [music]</c><00:00:02.500><c> pots</c>

00:00:03.000 --> 00:00:03.010 align:start position:0%
water the [music] pots
 

00:00:03.010 --> 00:00:05.000 align:start position:0%
water the [music] pots
when<00:00:03.500><c> it&#39;s</c><00:00:04.000><c> dry</c>

01:02:05.000 --> 01:02:06.000
>> really?
`;
	assert.deepEqual(blocksOfCaptions(rolling), [
		{ place: "00:01", text: "water the pots when it's dry" },
		{ place: "1:02:05", text: ">> really?" },
	]);
	const srt =
		"1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>no</i>\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nno\r\n";
	assert.deepEqual(blocksOfCaptions(srt), [{ place: "00:01", text: "no no" }]);
});

test("captions whose words are spread evenly were translated by a machine", () => {
	const line = (gaps: number[]) => {
		let at = 0;
		return gaps
			.map((g) => `<00:00:${(at += g).toFixed(3).padStart(6, "0")}><c> w</c>`)
			.join("");
	};
	const many = (gaps: number[]) => Array(12).fill(line(gaps)).join("\n");
	assert.equal(looksTranslated(many([1, 0.4, 0.4, 0.4])), true);
	assert.equal(looksTranslated(many([1, 0.2, 0.7, 0.4])), false);
	assert.equal(looksTranslated("1\nplain words"), false);
});

test("a page: its text without its menus, its lines, its tables, its date", () => {
	const page = `<html><head><title>Pots &amp; soil</title>
<script type="application/ld+json">{"@graph":[{"@type":"Article","datePublished":"2024-03-02T08:00","author":[{"@type":"Person","name":"Ana Verde"}]}]}</script></head>
<body><nav><p>${long}</p></nav><div class="layout sidebar-right"><ul><li><a href="/">Home and a rather long menu entry</a></li></ul>
<article><p class="intro">In short: wait.</p><div><p>${long}</p><p>The second<br>line, with a <b>w</b>ord[12] &eacute;t&eacute;.<p>Not closed
<table><tr><th>Plant</th><th>Litres</th></tr><tr><td>Fern</td><td>2</td></tr></table>
<p>${long}</p></div><div class="comments"><p>${long} says a reader</p></div></article></div>
<script>if (a < b) document.write("<p>no</p>")</script><footer><p>${long}</p></footer></body></html>`;
	const text = readable(page);
	assert.deepEqual(
		text.map((p) => p.slice(0, 40)),
		[
			"In short: wait.",
			long.slice(0, 40),
			"The second line, with a word été.",
			"Not closed",
			"Plant | Litres",
			"Fern | 2",
			long.slice(0, 40),
		],
	);
	assert.deepEqual(pageHead(page), {
		title: "Pots & soil",
		author: "Ana Verde",
		date: "2024-03-02",
		changed: "",
	});
	assert.deepEqual(
		readable(
			"<p><ruby><rb>鉢</rb><rp>(</rp><rt>はち</rt><rp>)</rp></ruby>の土</p>",
		),
		["鉢の土"],
	);
	assert.deepEqual(readable(""), []);
});

test("a file of any encoding, paragraphs with or without empty lines, long documents in parts", () => {
	assert.equal(decode(new Uint8Array([0xe9, 0x74, 0xe9])), "été");
	assert.equal(decode(new Uint8Array([0xff, 0xfe, 0x74, 0])), "t");
	assert.deepEqual(paragraphsOf("one\ntwo\r\n\r\n***\n\nthree"), [
		"one two",
		"three",
	]);
	assert.deepEqual(paragraphsOf("one\ntwo"), ["one", "two"]);
	assert.equal(slug("L’été, à Paris !"), "lete-a-paris");
	assert.equal(slug("睡眠と、昼寝"), "睡眠と-昼寝");
	const blocks = numbered(Array(10).fill("one two three four"));
	const parts = cutInParts(blocks, 15);
	assert.deepEqual(parts.flat(), blocks);
	assert.deepEqual(
		parts.map((p) => p.length),
		[4, 3, 3],
	);
	assert.equal(cutInParts(blocks).length, 1);
});

/** A zip that only stores. */
function zip(files: Record<string, string>): Buffer {
	const local: Buffer[] = [];
	const central: Buffer[] = [];
	let at = 0;
	for (const [name, text] of Object.entries(files)) {
		const content = Buffer.from(text);
		const head = Buffer.alloc(30);
		head.writeUInt32LE(0x04034b50);
		head.writeUInt16LE(name.length, 26);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50);
		entry.writeUInt32LE(content.length, 20);
		entry.writeUInt16LE(name.length, 28);
		entry.writeUInt32LE(at, 42);
		local.push(head, Buffer.from(name), content);
		central.push(entry, Buffer.from(name));
		at += 30 + name.length + content.length;
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50);
	end.writeUInt16LE(Object.keys(files).length, 10);
	end.writeUInt32LE(at, 16);
	return Buffer.concat([...local, ...central, end]);
}

const book = {
	"META-INF/container.xml":
		'<container><rootfiles><rootfile full-path="in/book.opf"/></rootfiles></container>',
	"in/book.opf": `<package><metadata><dc:title>Pots</dc:title><dc:creator id="a">Ana Verde</dc:creator></metadata>
<manifest><item href="b%20two.xhtml" id="b"/><item id="a" href="a.xhtml"/><item id="c" href="cover.xhtml"/></manifest>
<spine><itemref idref="c"/><itemref idref="a"/><itemref linear="yes" idref="b"/></spine></package>`,
	"in/cover.xhtml": "<p>Pots</p>",
	"in/a.xhtml": `<h2>Water</h2><p>${long}</p><p>${long}</p>`,
	"in/b two.xhtml": `<h2>Light</h2><p>${long}</p><p>${long}</p>`,
};

test("a book: its chapters in order, and a protected one is refused", () => {
	const chapters = readEpub(zip(book));
	assert.deepEqual(
		chapters.map((c) => [c.id, c.title, c.author]),
		[
			["pots-02", "Pots, Water", "Ana Verde"],
			["pots-03", "Pots, Light", "Ana Verde"],
		],
	);
	assert.equal(chapters[0].blocks[1].place, "¶ 2");
	const locked = (how: string) =>
		zip({
			...book,
			"META-INF/encryption.xml": `<enc:EncryptionMethod Algorithm="${how}"/>`,
		});
	assert.throws(
		() => readEpub(locked("http://www.w3.org/2001/04/xmlenc#aes128-cbc")),
		/not worked around/,
	);
	assert.equal(
		readEpub(locked("http://www.idpf.org/2008/embedding")).length,
		2,
	);
	assert.throws(() => readEpub(Buffer.from("not a zip")), Refusal);
});

test("addresses of YouTube", () => {
	const video = { video: "-bcdefghijk" };
	for (const address of [
		"https://www.youtube.com/watch?v=-bcdefghijk&list=PL1",
		"https://youtu.be/-bcdefghijk?t=3",
		"https://m.youtube.com/shorts/-bcdefghijk",
	])
		assert.deepEqual(youtubeAddress(address), video);
	assert.deepEqual(youtubeAddress("https://www.youtube.com/@ana/"), {
		list: "https://www.youtube.com/@ana/videos",
	});
	const playlist = "https://www.youtube.com/playlist?list=PL1";
	assert.deepEqual(youtubeAddress(playlist), { list: playlist });
	assert.equal(youtubeAddress("https://example.com/watch?v=-bcdefghijk"), null);
	assert.equal(youtubeAddress("notes.md"), null);
});

test("only the words that were said: never a translated track, never a dubbed voice", () => {
	const real = [{ url: "https://y/t?lang=pt", ext: "vtt" }];
	const translated = [{ url: "https://y/t?lang=pt&tlang=en", ext: "vtt" }];
	const video = { id: "x", title: "x" };
	assert.deepEqual(
		chooseTrack({
			...video,
			language: "pt-BR",
			automatic_captions: { en: translated, "en-orig": real, "pt-orig": real },
		}),
		{ name: "pt-orig", automatic: true, spoken: "pt-BR" },
	);
	assert.equal(
		chooseTrack({
			...video,
			language: "pt",
			subtitles: { en: real, live_chat: real },
			automatic_captions: { en: translated, pt: translated },
		}),
		null,
	);
	assert.equal(
		chooseTrack({ ...video, subtitles: { pt: real, "pt-BR": real } })?.name,
		undefined,
		"nothing says which language is spoken",
	);
	assert.deepEqual(
		chooseTrack({
			...video,
			subtitles: { "pt-BR": real },
			automatic_captions: { "pt-orig": real },
		}),
		{ name: "pt-BR", automatic: false, spoken: "pt" },
	);
});

const ids = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"];

/** A YouTube with three videos: the second is private, and it can ask to slow down. */
function outside(slowAt?: string): Outside & { asked: string[] } {
	const asked: string[] = [];
	const ytDlp = (args: string[]): Ran => {
		if (args.includes("--flat-playlist"))
			return {
				ok: true,
				out: ids.map((id) => `${id}\tVideo ${id[0]}`).join("\n"),
				error: "",
			};
		const file = args[args.indexOf("-o") + 1];
		if (args.includes("--load-info-json")) {
			writeFileSync(
				`${file}.en.vtt`,
				`WEBVTT\n\n00:00:00.000 --> 00:00:09.000\n${long}\n`,
			);
			return { ok: true, out: "", error: "" };
		}
		const id = args[args.length - 1].slice(-11);
		asked.push(id);
		if (id === slowAt)
			return { ok: false, out: "", error: "ERROR: HTTP Error 429" };
		if (id === ids[1])
			return {
				ok: false,
				out: "",
				error: `ERROR: [youtube] ${id}: Private video`,
			};
		writeFileSync(
			`${file}.info.json`,
			JSON.stringify({
				id,
				title: `Video ${id[0]}: pots`,
				channel: "Ana Verde",
				upload_date: "20260102",
				language: "en",
				subtitles: { en: [{}] },
			}),
		);
		return { ok: true, out: "", error: "" };
	};
	return {
		asked,
		ytDlp,
		wait: async () => {},
		fetch: async () => {
			throw new Error("no page in this test");
		},
	};
}

test("a channel: what fails is written down and tried again, the rest is not asked twice", async () => {
	const said: string[] = [];
	const say = (t: string) => said.push(t);
	const channel = "https://www.youtube.com/@ana";
	const slow = outside(ids[2]);
	await assert.rejects(add(folder, [channel], {}, say, slow), /slow down/);
	assert.deepEqual(textIds(folder), ["yt-aaaaaaaaaaa"]);
	const [link] = Object.keys(readMissing(folder));
	assert.match(link, /bbbbbbbbbbb/);
	assert.match(readMissing(folder)[link].why, /Private video/);

	const again = outside();
	const { added, there, failed } = await add(folder, [channel], {}, say, again);
	assert.deepEqual([added, there, failed.length], [1, 1, 1]);
	assert.deepEqual(again.asked, [ids[1], ids[2]]);
	const { text } = readText(folder, "yt-ccccccccccc");
	assert.equal(text?.head.title, "Video c: pots");
	assert.equal(text?.head.date, "2026-01-02");
	assert.match(said.at(-1) ?? "", /not obtained/);
});

test("a web page is read once; one that gives nothing is not counted as read", async () => {
	const pages: Record<string, () => Response> = {
		"https://example.com/pots": () =>
			new Response(`<title>Pots</title><p>${long}</p>`, {
				headers: { "content-type": "text/html" },
			}),
		"https://example.com/empty": () =>
			new Response("<div id=app></div>", {
				headers: { "content-type": "text/html" },
			}),
		"https://example.com/no": () => new Response("", { status: 403 }),
	};
	const web: Outside = { ...outside(), fetch: async (url) => pages[url]() };
	const links = Object.keys(pages);
	const one = await add(folder, links, {}, () => {}, web);
	assert.deepEqual([one.added, one.failed.length], [1, 2]);
	assert.deepEqual(Object.keys(readMissing(folder)), links.slice(1));
	const two = await add(folder, links.slice(0, 1), {}, () => {}, web);
	assert.deepEqual([two.added, two.there], [0, 1]);
	// another page with the same title keeps its own name
	pages["https://example.org/pots"] = pages["https://example.com/pots"];
	await add(folder, ["https://example.org/pots"], {}, () => {}, web);
	assert.deepEqual(textIds(folder), ["pots", "pots-2"]);
	// a site that sends into the network of the house
	for (const to of ["http://192.168.1.1/", "http://[::1]/", "http://nas/"]) {
		pages["https://example.com/moved"] = () =>
			new Response(null, { status: 302, headers: { location: to } });
		let said = "";
		const say = (text: string) => (said += text);
		await add(folder, ["https://example.com/moved"], {}, say, web);
		assert.match(said, /network at home/);
	}
	// a part of a long page that was lost comes back, alone
	const book = "https://example.com/book";
	pages[book] = () =>
		new Response(`<title>Book</title>${`<p>${long}</p>`.repeat(500)}`, {
			headers: { "content-type": "text/html" },
		});
	const parts = (await add(folder, [book], {}, () => {}, web)).added;
	assert.ok(parts > 1);
	rmSync(join(folder, "texts", "book-02.md"));
	const again = await add(folder, [book], {}, () => {}, web);
	assert.equal(again.added, 1);
	assert.ok(textIds(folder).includes("book-02"));
});

test("a file: who wrote it must be known, and other words never replace a text in silence", async () => {
	const file = join(root, "My notes.md");
	writeFileSync(file, `# Pots: a guide\n\n${long}\n\n[3:20] ${long}`);
	const quiet = () => {};
	const { failed } = await add(folder, [file], {}, quiet);
	assert.equal(failed.length, 1);
	assert.deepEqual(readMissing(folder), {});
	const options = { author: "Ana Verde", date: "2025" };
	assert.equal((await add(folder, [file], options, quiet)).added, 1);
	const { text, problems } = readText(folder, "pots-a-guide");
	assert.deepEqual(problems, []);
	assert.equal(text?.head.title, "Pots: a guide");
	assert.equal(text?.blocks.length, 3);
	assert.equal((await add(folder, [file], options, quiet)).there, 1);
	writeFileSync(file, `# Pots: a guide\n\n${long} Not any more.`);
	const said: string[] = [];
	await add(folder, [file], options, (t) => said.push(t));
	assert.match(said[0], /other words/);
	assert.equal(readText(folder, "pots-a-guide").text?.blocks.length, 3);
	mkdirSync(join(root, "a-folder"), { recursive: true });
	assert.equal(
		(await add(folder, [join(root, "a-folder")], options, quiet)).failed.length,
		1,
	);
});
