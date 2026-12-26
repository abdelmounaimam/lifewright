// `lw know check`: what makes the rest worth trusting. Every statement must show the exact words it comes
// from, at the place it gives. A quote that nobody said does not pass.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
	type Distilled,
	isBefore,
	type Statement,
	type Subject,
	textOf,
} from "@lifewright/core/knowledge";
import { holdsQuote, plain, wordsOf } from "@lifewright/core/knowledge/search";

import {
	type Block,
	distilledIds,
	readDistilled,
	readQuestions,
	readSubject,
	readText,
	type Text,
	textFile,
	textIds,
} from "./base.ts";

/** Under that, words are found by chance; above, it is copying more than proving. */
const QUOTE_WORDS = [4, 40] as const;
const CITED = /[\p{L}\p{M}\p{N}_-]+#\d+/gu;

/** The words may begin at the end of the block before, or finish in the next one. */
const around = (blocks: Block[], at: number) =>
	blocks
		.slice(Math.max(0, at - 1), at + 2)
		.map((b) => b.text)
		.join(" ");

/** What is wrong with the proof of a statement, or null. */
export function quoteProblem({ place, quote }: Statement, blocks: Block[]) {
	const [least, most] = QUOTE_WORDS;
	const long = wordsOf(quote).length;
	if (long < least || long > most)
		return `the quote has ${long} words: between ${least} and ${most}`;
	const at = blocks.findIndex((b) => b.place === place);
	if (at >= 0 && holdsQuote(around(blocks, at), quote)) return null;
	const elsewhere = blocks.findIndex((_, i) =>
		holdsQuote(around(blocks, i), quote),
	);
	if (elsewhere >= 0) {
		const exact = blocks.find((b) => holdsQuote(b.text, quote));
		return `${at < 0 ? `there is no place "${place}"` : `the quote is not at "${place}"`}: these words are at "${(exact ?? blocks[elsewhere + 1] ?? blocks[elsewhere]).place}"`;
	}
	return `these words are nowhere in the text, copy them exactly: "${quote}"`;
}

function statementProblems(
	{ id, statements }: Distilled,
	text: Text,
	subject: Subject | null,
	other: (id: string) => { statement: Statement; text: Text } | null,
): string[] {
	const problems: string[] = [];
	const seen = new Set<string>();
	for (const s of statements) {
		const say = (what: string) => problems.push(`${s.id}: ${what}`);
		if (seen.has(s.id)) say("this id is there twice");
		seen.add(s.id);
		if (!new RegExp(`#\\d+$`).test(s.id) || textOf(s.id) !== id)
			say(`the id must be ${id}#1, ${id}#2 and so on`);
		if (subject && !Object.hasOwn(subject.topics, s.topic))
			say(
				`"${s.topic}" is not a topic of subject.json (${Object.keys(subject.topics).join(", ")})`,
			);
		const quote = quoteProblem(s, text.blocks);
		if (quote) say(quote);
		if (!s.replacedBy) continue;
		const later = other(s.replacedBy);
		const voice = s.voice ?? text.head.author;
		if (!later) say(`replacedBy: there is no statement ${s.replacedBy}`);
		else if (
			plain(later.statement.voice ?? later.text.head.author) !== plain(voice)
		)
			say(
				`replacedBy: ${s.replacedBy} is said by someone else. Two people who disagree are both kept`,
			);
		else if (isBefore(later.text.head.date, text.head.date))
			say(`replacedBy: ${s.replacedBy} is older`);
		else if (later.statement.replacedBy === s.id || later.statement.id === s.id)
			say("replacedBy goes round in a circle");
	}
	return problems;
}

export type Checked = {
	/** each one says where it is and what to do */
	problems: string[];
	texts: number;
	statements: number;
	/** who speaks, and how many times: one person under two names shows here */
	voices: Map<string, number>;
};

/** Checks a subject, or one of its texts while others are still being written. */
export function check(folder: string, only?: string): Checked {
	const problems: string[] = [];
	const { data: subject, problems: wrong } = readSubject(folder);
	problems.push(...wrong.map((p) => `subject.json: ${p}`));

	const texts = new Map<string, Text>();
	const readOne = (id: string) => {
		const known = texts.get(id);
		if (known || !existsSync(textFile(folder, id))) return known ?? null;
		const { text } = readText(folder, id);
		if (text) texts.set(id, text);
		return text;
	};
	const distilled = new Map<string, ReturnType<typeof readDistilled>>();
	const readTwo = (id: string) => {
		let read = distilled.get(id);
		if (!read) distilled.set(id, (read = readDistilled(folder, id)));
		return read;
	};
	const statementOf = (id: string) => {
		const statement = readTwo(textOf(id)).data?.statements.find(
			(s) => s.id === id,
		);
		const text = statement && readOne(textOf(id));
		return statement && text ? { statement, text } : null;
	};

	for (const id of only ? [only] : textIds(folder)) {
		if (!existsSync(textFile(folder, id))) {
			problems.push(`texts/${id}.md does not exist`);
			continue;
		}
		const { text, problems: wrong } = readText(folder, id);
		problems.push(...wrong.map((p) => `texts/${id}.md: ${p}`));
		if (text && text.head.id !== id)
			problems.push(`texts/${id}.md: its id is "${text.head.id}"`);
	}

	const voices = new Map<string, number>();
	let count = 0;
	for (const id of only ? [only] : distilledIds(folder)) {
		const { data, problems: wrong } = readTwo(id);
		const where = `statements/${id}.json`;
		problems.push(...wrong.map((p) => `${where}: ${p}`));
		if (!data) continue;
		if (data.id !== id) problems.push(`${where}: its id is "${data.id}"`);
		const text = readOne(id);
		if (!text) {
			if (!only) problems.push(`${where}: its text is missing or not right`);
			continue;
		}
		problems.push(...statementProblems(data, text, subject, statementOf));
		count += data.statements.length;
		for (const s of data.statements) {
			const voice = s.voice ?? text.head.author;
			voices.set(voice, (voices.get(voice) ?? 0) + 1);
		}
	}
	const result = {
		problems,
		texts: only ? 1 : textIds(folder).length,
		statements: count,
		voices,
	};
	if (only) return result;

	const synthesis = join(folder, "SYNTHESIS.md");
	if (existsSync(synthesis))
		for (const [id] of readFileSync(synthesis, "utf8").matchAll(CITED))
			if (!statementOf(id.normalize("NFC")))
				problems.push(`SYNTHESIS.md: there is no statement ${id}`);
	if (existsSync(join(folder, "questions.json"))) {
		const questions = readQuestions(folder);
		problems.push(...questions.problems.map((p) => `questions.json: ${p}`));
		for (const { question, answers } of questions.data ?? [])
			for (const id of answers)
				if (id.includes("#") ? !statementOf(id) : !readTwo(id).data)
					problems.push(
						`questions.json: "${question}" is answered by ${id}, which does not exist`,
					);
	}
	return result;
}
