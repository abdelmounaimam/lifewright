// `pnpm lw know ...`: the commands on knowledge/, and what they print. The assistant reads it, so each
// line of a result carries what must be said with it: the date, who speaks, the place, and whether the
// same person said otherwise later.

import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";

import {
	type KnowledgePack,
	linkAt,
	type Statement,
	textOf,
} from "@lifewright/core/knowledge";
import {
	byDate,
	makeSearch,
	standing,
} from "@lifewright/core/knowledge/search";

import { lockDown } from "../lw/personal.ts";
import { Refusal, ROOT } from "../lw/shell.ts";
import { add, countWords } from "./add.ts";
import {
	blockAt,
	folderOf,
	needText,
	readDistilled,
	readMissing,
	readQuestions,
	readSubject,
	readText,
	startSubject,
	subjects,
	textIds,
} from "./base.ts";
import { check } from "./check.ts";
import { load, readSynthesis } from "./pack.ts";

export const KNOW_HELP = `pnpm lw know <command>        what the people they trust teach, in knowledge/<subject>/

  new <subject>          an empty subject: fill subject.json with the person
  add <subject> <link or file ...> [--last 30] [--author "..."] [--date 2024-05]
                         a video, playlist or channel of YouTube, a web page, or a file:
                         .txt .md .html .pdf .epub .vtt .srt. Again: goes on where it stopped
  status [subject]       what is there, what is left to distil and in which slices, what is missing
  check <subject> [text] every statement has its place, and its quote is there word for word
  search <subject> <2 to 5 words> [-n 10]
  topic <subject> <topic>
                         every statement of a topic, the newest first
  quote <subject> <statement>, or <text> <place>
                         the passage itself and its link. Before any figure is given
  text <subject> <text>  all that one text says
  grep <subject> <words or /pattern/>
                         in the texts themselves
  sample <subject> [-n 30]
                         statements drawn at random, to check them against their text
  test <subject>         how many of questions.json the search answers`;

type Say = (text: string) => void;

const LANGUAGES = new Intl.DisplayNames("en", { type: "language" });

const short = (title: string) =>
	title.length > 70 ? `${title.slice(0, 68)}…` : title;

/** One statement, on two lines. */
export function lineOf(s: Statement, pack: KnowledgePack): string {
	const text = pack.texts.find((t) => t.id === textOf(s.id));
	if (!text) return `${s.id}: ${s.says}`;
	const { voice, guest, latest } = standing(s, text, pack);
	const dated = (id: string) =>
		pack.texts.find((t) => t.id === textOf(id))?.date ?? "unknown";
	return [
		`[${text.date === "unknown" ? "no date" : text.date}, ${s.kind}] ${voice}${guest ? " (GUEST, not one of the voices they chose)" : ""}: ${s.says}${s.for ? ` [holds for: ${s.for}]` : ""}`,
		s.replacedBy &&
			`      REPLACED, never as advice. The same voice later: ${latest ? `[${dated(latest.id)}] ${latest.says} (${latest.id})` : s.replacedBy}`,
		`      ${short(text.title)}, ${s.place}  ${s.id}`,
	]
		.filter(Boolean)
		.join("\n");
}

function loaded(folder: string, say: Say) {
	const { pack, left } = load(folder);
	if (left.length)
		say(
			`(${left.length} files cannot be read and are left out: pnpm lw know check ${basename(folder)})`,
		);
	if (!pack.statements.length)
		throw new Refusal(
			`Nothing is distilled yet in ${basename(folder)}: the distill skill does it. Its texts can be read with pnpm lw know grep.`,
		);
	return pack;
}

const SLICE_WORDS = 60_000;

/** The texts left to distil, in slices one helper can read whole; the chapters of a book stay together. */
export function slicesOf(texts: { id: string; words: number }[]) {
	const slices: { ids: string[]; words: number }[] = [];
	for (const { id, words } of texts) {
		const last = slices.at(-1);
		if (last && last.words + words <= SLICE_WORDS) {
			last.ids.push(id);
			last.words += words;
		} else slices.push({ ids: [id], words });
	}
	return slices;
}

const amount = (n: number) => n.toLocaleString("en");

function statusOf(folder: string, say: Say) {
	const { data: subject, problems } = readSubject(folder);
	const texts = textIds(folder).map((id) => {
		const { text } = readText(folder, id);
		return {
			id,
			date: text?.head.date ?? "unknown",
			words: text ? countWords(text.blocks) : 0,
			statements: readDistilled(folder, id).data?.statements,
		};
	});
	const done = texts.filter((t) => t.statements);
	const left = texts
		.filter((t) => !t.statements)
		.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
	const words = (list: typeof texts) =>
		amount(list.reduce((n, t) => n + t.words, 0));
	const statements = done.flatMap((t) => t.statements ?? []);
	say(
		`${basename(folder)}${subject ? ` (${subject.name})` : ""}: ${texts.length} texts, ${words(texts)} words. ${done.length} distilled, ${amount(statements.length)} statements.`,
	);
	if (left.length) {
		const slices = slicesOf(left);
		say(
			`Left to distil: ${left.length} texts, ${words(left)} words, for ${slices.length} helper${slices.length > 1 ? "s" : ""}:`,
		);
		for (const [i, { ids, words }] of slices.entries())
			say(`  slice ${i + 1}, ${amount(words)} words: ${ids.join(" ")}`);
	}
	const missing = Object.entries(readMissing(folder));
	if (missing.length) {
		say(`Asked for and not obtained: ${missing.length}`);
		for (const [link, { title, why }] of missing)
			say(`  ${title || link}: ${why}${title ? ` (${link})` : ""}`);
	}
	const undated = texts.filter((t) => t.date === "unknown").map((t) => t.id);
	const empty = Object.keys(subject?.topics ?? {}).filter(
		(topic) => !statements.some((s) => s.topic === topic),
	);
	const before = [
		...problems.map((p) => `subject.json: ${p}`),
		subject && !subject.notCovered.length
			? "subject.json: notCovered is empty. No source says everything: write what these do not, or it will be made up"
			: null,
		undated.length
			? `No date, so nobody can tell whether they were replaced: ${undated.join(", ")}. Write in the head of the text when it was said, a year is enough`
			: null,
		!texts.length ? "no text yet: pnpm lw know add" : null,
		left.length ? "the texts left above" : null,
		texts.length && !left.length && empty.length
			? `Nothing is said on: ${empty.join(", ")}. Remove the topic, or say it in notCovered`
			: null,
		readSynthesis(folder) ? null : "SYNTHESIS.md is not written",
		existsSync(join(folder, "questions.json"))
			? null
			: "questions.json is not written, so nobody knows whether the search finds",
	].filter((l) => l !== null);
	say(
		before.length
			? `Before it can be used:\n${before.map((l) => `  - ${l}`).join("\n")}`
			: `Ready, if this finds nothing: pnpm lw know check ${basename(folder)}`,
	);
}

/** Written between slashes: a pattern. Otherwise the words, as they are. */
function patternOf(asked: string) {
	const [, pattern] = /^\/(.+)\/$/.exec(asked) ?? [];
	try {
		return new RegExp(
			pattern ??
				asked
					.normalize("NFC")
					.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
					.replace(/\s+/g, "\\s+"),
			"giu",
		);
	} catch (e) {
		throw new Refusal(
			`This pattern is not right: ${e instanceof Error ? e.message : String(e)}`,
		);
	}
}

const COMMANDS: Record<
	string,
	(args: string[], say: Say, root: string) => Promise<void> | void
> = {
	new([subject], say, root) {
		startSubject(subject, root);
		lockDown(root);
		say(
			`knowledge/${subject} is ready. Fill its subject.json with the person (name, why these sources, language, topics, voices, what is not covered), then: pnpm lw know add ${subject} <link or file>`,
		);
	},

	async add(args, say, root) {
		const { values, positionals } = parseArgs({
			args,
			allowPositionals: true,
			options: {
				last: { type: "string" },
				author: { type: "string" },
				date: { type: "string" },
			},
		});
		const [subject, ...sources] = positionals;
		const folder = folderOf(subject, root);
		if (!sources.length) throw new Refusal("Name a link or a file to add.");
		const last = values.last === undefined ? undefined : Number(values.last);
		if (last !== undefined && !(Number.isInteger(last) && last > 0))
			throw new Refusal("--last takes a number: --last 30");
		const { failed } = await add(folder, sources, { ...values, last }, say);
		if (failed.length) process.exitCode = 1;
	},

	status([subject], say, root) {
		const all = subject ? [subject] : subjects(root);
		if (!all.length) say("No subject yet: pnpm lw know new <subject>");
		for (const one of all) statusOf(folderOf(one, root), say);
	},

	check([subject, text], say, root) {
		const { problems, texts, statements, voices } = check(
			folderOf(subject, root),
			text,
		);
		for (const p of problems) say(`TO DO ${p}`);
		say(
			`${texts} texts, ${statements} statements, ${problems.length} problems. Who speaks: ${[...voices].map(([who, n]) => `${who} (${n})`).join(", ") || "nobody yet"}.`,
		);
		if (problems.length) process.exitCode = 1;
	},

	search(args, say, root) {
		const { subject, rest, n } = withCount(args, 10);
		const pack = loaded(folderOf(subject, root), say);
		if (!rest.length) throw new Refusal("Search with 2 to 5 words.");
		const { found, unknown } = makeSearch(pack)(rest.join(" "));
		for (const { statement } of found.slice(0, n)) say(lineOf(statement, pack));
		say(
			`\n${found.length} statements share a word, ${Math.min(n, found.length)} shown.${unknown.length ? ` No statement has: ${unknown.join(", ")}.` : ""} If none answers, try other words in ${LANGUAGES.of(pack.subject.language) ?? pack.subject.language}, then pnpm lw know grep. Not covered by these sources: ${pack.subject.notCovered.join("; ") || "not written yet"}. What they did not say is said to be missing, never filled in.`,
		);
	},

	topic([subject, topic], say, root) {
		const pack = loaded(folderOf(subject, root), say);
		const { topics } = pack.subject;
		if (!topic || !Object.hasOwn(topics, topic))
			throw new Refusal(
				`The topics of ${subject}:\n${Object.entries(topics)
					.map(
						([name, what]) =>
							`  ${name} (${pack.statements.filter((s) => s.topic === name).length}): ${what}`,
					)
					.join("\n")}`,
			);
		const order = new Map(
			[...pack.texts].sort(byDate).map((t, i) => [t.id, i]),
		);
		const about = pack.statements
			.filter((s) => s.topic === topic)
			.sort(
				(a, b) =>
					(order.get(textOf(a.id)) ?? 0) - (order.get(textOf(b.id)) ?? 0),
			);
		say(`${topic}: ${topics[topic]}. ${about.length} statements.`);
		for (const s of about) say(lineOf(s, pack));
	},

	quote([subject, id, ...place], say, root) {
		const folder = folderOf(subject, root);
		if (!id) throw new Refusal("Name a statement, or a text and a place.");
		const { head, blocks } = needText(folder, textOf(id));
		const statement = id.includes("#")
			? readDistilled(folder, textOf(id)).data?.statements.find(
					(s) => s.id === id,
				)
			: undefined;
		if (id.includes("#") && !statement)
			throw new Refusal(`There is no statement ${id}.`);
		const at = blockAt(blocks, statement?.place ?? place.join(" "));
		if (at < 0)
			throw new Refusal(
				`There is no such place in ${head.id}: it goes from ${blocks[0].place} to ${blocks[blocks.length - 1].place}.`,
			);
		const link = linkAt(head.link, blocks[at].place);
		say(
			`${head.title}. ${statement?.voice ?? head.author}, ${head.date === "unknown" ? "no date" : head.date}, ${blocks[at].place}\n${link ? `${link}\n` : ""}(${head.obtained})`,
		);
		if (statement)
			say(`Statement: ${statement.says}\nIts proof: "${statement.quote}"`);
		for (let i = Math.max(0, at - 1); i <= at + 1 && i < blocks.length; i++)
			say(`${i === at ? ">>" : "  "} [${blocks[i].place}] ${blocks[i].text}`);
	},

	text([subject, id], say, root) {
		const folder = folderOf(subject, root);
		const { head, blocks } = needText(folder, id);
		say(
			`${head.title}. ${head.author}, ${head.date === "unknown" ? "no date" : head.date}, ${head.kind}, ${amount(countWords(blocks))} words\n${head.link || "No link"}  (${head.obtained})\nThe whole text: ${join("knowledge", basename(folder), "texts", `${head.id}.md`)}`,
		);
		const { data } = readDistilled(folder, head.id);
		if (!data) return say("Not distilled yet.");
		const { pack } = load(folder);
		say(data.summary);
		for (const s of data.statements) say(lineOf(s, pack));
	},

	grep([subject, ...words], say, root) {
		const folder = folderOf(subject, root);
		if (!words.length) throw new Refusal("Name the words to look for.");
		const pattern = patternOf(words.join(" "));
		const texts = textIds(folder)
			.map((id) => needText(folder, id))
			.sort((a, b) => byDate(a.head, b.head));
		let shown = 0;
		let holding = 0;
		for (const { head, blocks } of texts) {
			// a sentence may go from one block to the next
			let whole = "";
			const starts = blocks.map((b) => {
				const from = whole.length;
				whole += `${b.text} `;
				return from;
			});
			const hits = [...whole.matchAll(pattern)].filter((m) => m[0]);
			if (!hits.length) continue;
			holding++;
			if (shown >= 10) continue;
			shown++;
			say(
				`${head.title}. ${head.author}, ${head.date === "unknown" ? "no date" : head.date}  ${head.id}  (${hits.length} times)`,
			);
			let last = Number.NEGATIVE_INFINITY;
			for (const { index } of hits
				.filter((m) => {
					const apart = m.index - last > 300;
					if (apart) last = m.index;
					return apart;
				})
				.slice(0, 3))
				say(
					`  [${blocks[starts.filter((from) => from <= index).length - 1].place}] …${whole.slice(Math.max(0, index - 150), index + 200).trim()}…`,
				);
		}
		say(
			holding
				? `${holding} texts have it${holding > shown ? `, the ${shown} most recent are shown` : ""}.`
				: "No text has it. Captions made by a machine misspell names: try another spelling.",
		);
	},

	sample(args, say, root) {
		const { subject, n } = withCount(args, 30);
		const left = [...loaded(folderOf(subject, root), say).statements];
		for (let i = 0; i < n && left.length; i++)
			say(left.splice(Math.floor(Math.random() * left.length), 1)[0].id);
	},

	test([subject], say, root) {
		const folder = folderOf(subject, root);
		const { data, problems } = readQuestions(folder);
		if (!data)
			throw new Refusal(`questions.json is not ready: ${problems.join("; ")}`);
		const search = makeSearch(loaded(folder, say));
		const rankOf = (words: string, answers: string[]) =>
			search(words)
				.found.slice(0, 10)
				.findIndex(
					({ statement: { id } }) =>
						answers.includes(id) || answers.includes(textOf(id)),
				);
		const rows = data.map((q) => ({
			...q,
			byWords: rankOf(q.search, q.answers),
			byQuestion: rankOf(q.question, q.answers),
		}));
		const share = (rank: "byWords" | "byQuestion", within: number) => {
			const n = rows.filter((r) => r[rank] >= 0 && r[rank] < within).length;
			return `${n} of ${rows.length} (${Math.round((100 * n) / rows.length)} %) in the first ${within}`;
		};
		for (const r of rows)
			if (r.byWords < 0)
				say(`MISSED "${r.search}": ${r.question} (${r.answers.join(", ")})`);
		say(
			`With a few words: ${share("byWords", 5)}, ${share("byWords", 10)}.\nWith the whole question: ${share("byQuestion", 5)}, ${share("byQuestion", 10)}.`,
		);
	},
};

/** The words after the subject, and `-n`. */
function withCount(args: string[], usual: number) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { n: { type: "string", short: "n" } },
	});
	const n = Number(values.n ?? usual);
	if (!Number.isInteger(n) || n < 1) throw new Refusal("-n takes a number.");
	const [subject, ...rest] = positionals;
	return { subject, rest, n };
}

export async function know(
	[name = "help", ...args]: string[],
	say: Say,
	root = ROOT,
) {
	const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
	if (command) return command(args, say, root);
	say(KNOW_HELP);
	if (name !== "help") process.exitCode = 1;
}
