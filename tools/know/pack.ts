// A subject read as one value: for a search here, and for the app that will hold it.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { KnowledgePack } from "@lifewright/core/knowledge";

import { Refusal, ROOT } from "../lw/shell.ts";
import {
	distilledIds,
	folderOf,
	readDistilled,
	readSubject,
	readText,
	textFile,
} from "./base.ts";
import { check, quoteProblem } from "./check.ts";

export const SYNTHESIS = "SYNTHESIS.md";

export const readSynthesis = (folder: string) => {
	const file = join(folder, SYNTHESIS);
	return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
};

/** What can be read today, even when the work is not finished. `left` names what is left out: a file that
 * cannot be read, a statement whose quote is not in its text. */
export function load(folder: string): { pack: KnowledgePack; left: string[] } {
	const { data: subject, problems } = readSubject(folder);
	if (!subject)
		throw new Refusal(`subject.json is not ready:\n${problems.join("\n")}`);
	const pack: KnowledgePack = {
		version: 1,
		subject,
		texts: [],
		statements: [],
		synthesis: readSynthesis(folder),
	};
	const left: string[] = [];
	for (const id of distilledIds(folder)) {
		const { data } = readDistilled(folder, id);
		const text = existsSync(textFile(folder, id))
			? readText(folder, id).text
			: null;
		if (!data || !text) {
			left.push(id);
			continue;
		}
		const { about: _, ...head } = text.head;
		pack.texts.push({ ...head, summary: data.summary });
		for (const s of data.statements)
			if (quoteProblem(s, text.blocks)) left.push(s.id);
			else pack.statements.push(s);
	}
	return { pack, left };
}

/** Everything a subject says, without its texts: only once the check has nothing left to say. */
export function pack(subject: string, root = ROOT): KnowledgePack {
	const folder = folderOf(subject, root);
	const { problems } = check(folder);
	if (problems.length)
		throw new Refusal(
			`knowledge/${subject} has ${problems.length} problems: pnpm lw know check ${subject}`,
		);
	const { pack } = load(folder);
	if (!pack.statements.length || !pack.synthesis)
		throw new Refusal(
			`knowledge/${subject} is not finished: pnpm lw know status ${subject}`,
		);
	return pack;
}
