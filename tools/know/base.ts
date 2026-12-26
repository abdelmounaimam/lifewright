// The files of one subject, knowledge/<subject>/. Plain text on purpose: the person can read them,
// correct them, and take them elsewhere.
//
//   subject.json          why, whom, the topics, what is not covered
//   texts/<id>.md         one source: a head, then blocks that start with their place
//   statements/<id>.json  what that text says
//   SYNTHESIS.md          the positions of today, written from the statements
//   questions.json        what a person would ask, to measure the search
//   missing.json          what was asked for and could not be had, and why

import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
	type Distilled,
	distilledSchema,
	questionsSchema,
	secondsOf,
	SUBJECT_ID,
	type Subject,
	subjectSchema,
	type TextHead,
	textHeadSchema,
} from "@lifewright/core/knowledge";
import { joinWords } from "@lifewright/core/knowledge/search";

import { Refusal, ROOT } from "../lw/shell.ts";

/** One place of a text: a minute of a video, a page, a paragraph. A quote is checked against it. */
export type Block = { place: string; text: string };
export type Text = { head: TextHead; blocks: Block[] };
export type Missing = Record<string, { title: string; why: string }>;

const PLACE = /^\[(\d{1,3}(?::\d{2}){1,2}|p\. \d+|¶ \d+)\][ \t]*/;

export const subjects = (root = ROOT) =>
	existsSync(join(root, "knowledge"))
		? readdirSync(join(root, "knowledge"), { withFileTypes: true })
				.filter((d) => d.isDirectory() && SUBJECT_ID.test(d.name))
				.map((d) => d.name)
		: [];

/** The folder of a subject that exists. */
export function folderOf(subject: string | undefined, root = ROOT) {
	const known = subjects(root);
	if (subject && known.includes(subject))
		return join(root, "knowledge", subject);
	throw new Refusal(
		`${subject ? `There is no subject "${subject}"` : "Name the subject"}. ${known.length ? `Those that exist: ${known.join(", ")}` : "None exists yet: pnpm lw know new <subject>"}.`,
	);
}

/** Whole or not at all: another helper may be reading. */
export function writeWhole(file: string, content: string) {
	writeFileSync(`${file}.new`, content);
	renameSync(`${file}.new`, file);
}
export const writeJson = (file: string, content: unknown) =>
	writeWhole(file, `${JSON.stringify(content, null, 2)}\n`);

type Shape<T> = {
	safeParse(data: unknown):
		| { success: true; data: T }
		| {
				success: false;
				error: { issues: { path: PropertyKey[]; message: string }[] };
		  };
};

/** What a file holds, or everything that is wrong in it. */
export function readShape<T>(
	file: string,
	shape: Shape<T>,
	given?: unknown,
): { data: T | null; problems: string[] } {
	let content = given;
	if (content === undefined) {
		if (!existsSync(file))
			return { data: null, problems: ["it does not exist"] };
		try {
			content = JSON.parse(readFileSync(file, "utf8"));
		} catch (e) {
			return {
				data: null,
				problems: [`not JSON: ${e instanceof Error ? e.message : String(e)}`],
			};
		}
	}
	const read = shape.safeParse(content);
	return read.success
		? { data: read.data, problems: [] }
		: {
				data: null,
				problems: read.error.issues.map(
					(i) => `${i.path.map(String).join(".") || "the file"}: ${i.message}`,
				),
			};
}

export const readSubject = (folder: string) =>
	readShape<Subject>(join(folder, "subject.json"), subjectSchema);
export const readQuestions = (folder: string) =>
	readShape(join(folder, "questions.json"), questionsSchema);
export const readDistilled = (folder: string, id: string) =>
	readShape<Distilled>(
		join(folder, "statements", `${id}.json`),
		distilledSchema,
	);

export const readMissing = (folder: string): Missing => {
	const file = join(folder, "missing.json");
	return existsSync(file)
		? (JSON.parse(readFileSync(file, "utf8")) as Missing)
		: {};
};

const idsIn = (folder: string, end: string) =>
	existsSync(folder)
		? readdirSync(folder)
				.filter((f) => f.endsWith(end))
				// some disks give accents back in two pieces
				.map((f) => f.slice(0, -end.length).normalize("NFC"))
				.sort()
		: [];
export const textIds = (folder: string) => idsIn(join(folder, "texts"), ".md");
export const distilledIds = (folder: string) =>
	idsIn(join(folder, "statements"), ".json");

export const textFile = (folder: string, id: string) =>
	join(folder, "texts", `${id}.md`);

/** Lines no longer than what a reader takes in one go, cut between two sentences. */
const LINE = 1500;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
function linesOf(text: string) {
	if (text.length <= LINE) return [text];
	const lines = [""];
	for (const { segment } of sentences.segment(text)) {
		if (lines[lines.length - 1].length + segment.length > LINE) lines.push("");
		// a page without punctuation is one sentence
		for (let at = 0; at < segment.length; at += LINE) {
			if (at) lines.push("");
			lines[lines.length - 1] += segment.slice(at, at + LINE);
		}
	}
	return lines.map((l) => l.trim()).filter(Boolean);
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export const formatText = ({ head, blocks }: Text) =>
	[
		"---",
		...Object.entries(head).map(([key, value]) => `${key}: ${oneLine(value)}`),
		"---",
		"",
		...blocks.flatMap(({ place, text }) =>
			linesOf(oneLine(text)).map((line) => `[${place}] ${line}\n`),
		),
	].join("\n");

/** Reads a text back. Lines that follow each other with the same place are one block. */
export function parseText(content: string): {
	text: Text | null;
	problems: string[];
} {
	const [, headLines, body] =
		/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(content) ?? [];
	if (headLines === undefined)
		return {
			text: null,
			problems: ["no head: the lines between two --- at the top"],
		};
	const head = Object.fromEntries(
		headLines.split(/\r?\n/).map((line) => {
			const at = line.indexOf(":");
			return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
		}),
	);
	const { data, problems } = readShape<TextHead>("", textHeadSchema, head);
	const blocks: Block[] = [];
	for (const line of body.split(/\r?\n/).filter((l) => l.trim())) {
		const [mark, place] = PLACE.exec(line) ?? [];
		const last = blocks.at(-1);
		const text = line.slice(mark?.length ?? 0).trim();
		if (last && (!place || place === last.place))
			last.text = joinWords(last.text, text);
		else if (place) blocks.push({ place, text });
		else problems.push(`text before any place: "${line.slice(0, 60)}"`);
	}
	if (!blocks.length) problems.push("no text");
	const twice = blocks.find((b, i) =>
		blocks.some((other, j) => j < i && other.place === b.place),
	);
	if (twice) problems.push(`the place [${twice.place}] is there twice`);
	return {
		text: data && !problems.length ? { head: data, blocks } : null,
		problems,
	};
}

export const readText = (folder: string, id: string) =>
	parseText(readFileSync(textFile(folder, id), "utf8"));

/** The text of an id, or a sentence that says how to find it. */
export function needText(folder: string, id: string | undefined): Text {
	const ids = textIds(folder);
	if (!id || !ids.includes(id))
		throw new Refusal(
			`There is no text "${id ?? ""}". ${ids.length ? "A line of a search ends with its id; pnpm lw know status <subject> lists those that are not distilled yet" : "Nothing was collected yet: pnpm lw know add"}.`,
		);
	const { text, problems } = readText(folder, id);
	if (!text)
		throw new Refusal(`texts/${id}.md is not right: ${problems.join("; ")}`);
	return text;
}

/**
 * The block of a place. For a video, the one that holds this second; "41" is enough for a page or a
 * paragraph.
 */
export function blockAt(blocks: Block[], place: string): number {
	const wanted = place.replace(/^\[|\]$/g, "").trim();
	const exact = blocks.findIndex(
		(b) => b.place === wanted || b.place.replace(/^\D+/, "") === wanted,
	);
	if (exact >= 0 || !/^\d+(?::\d{2})+$/.test(wanted)) return exact;
	if (!blocks[0]?.place.includes(":")) return -1;
	return (
		blocks.filter((b) => secondsOf(b.place) <= secondsOf(wanted)).length - 1
	);
}

export function startSubject(subject: string | undefined, root = ROOT) {
	if (!subject || !SUBJECT_ID.test(subject))
		throw new Refusal(
			'A subject is one short word or two joined by a dash, in plain letters: "sleep", "home-buying".',
		);
	const folder = join(root, "knowledge", subject);
	if (existsSync(join(folder, "subject.json")))
		throw new Refusal(`knowledge/${subject} exists already.`);
	for (const inside of ["texts", "statements"])
		mkdirSync(join(folder, inside), { recursive: true });
	writeJson(join(folder, "subject.json"), {
		version: 1,
		name: "",
		why: "",
		language: "",
		topics: {},
		voices: [{ name: "", who: "" }],
		notCovered: [],
	});
	return folder;
}
