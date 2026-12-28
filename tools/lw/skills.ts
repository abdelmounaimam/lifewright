// The skills are in .agents/skills, where most assistants look for them. Claude Code looks in .claude/skills
// only: it finds there a page of the same name for each, which sends it to the real one. `lw skills` writes
// these pages, and `lw doctor` says when one is not right.

import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { Refusal, ROOT } from "./shell.ts";

const REAL = ".agents/skills";
const PAGES = ".claude/skills";
const MADE = "Written by `pnpm lw skills`";

const foldersOf = (path: string) =>
	existsSync(path)
		? readdirSync(path).filter((name) =>
				existsSync(join(path, name, "SKILL.md")),
			)
		: [];

/** The same name and description, word for word: they decide when a skill is used. */
function pageOf(name: string, root: string): string {
	const text = readFileSync(join(root, REAL, name, "SKILL.md"), "utf8");
	const [head] = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(text) ?? [];
	if (!head) throw new Refusal(`${REAL}/${name}/SKILL.md has no head.`);
	return `${head}
Read \`${REAL}/${name}/SKILL.md\`, from the root of this copy, whole, and follow it. The files it names are beside it.

${MADE}: change the other page, never this one.
`;
}

/** What is not as it should be in .claude/skills: file, and its right content (null: it goes). A skill that
 * someone wrote for Claude Code alone is theirs, and is left alone. */
export function wrongPages(root = ROOT): [string, string | null][] {
	const real = foldersOf(join(root, REAL));
	const read = (name: string) => {
		const file = join(root, PAGES, name, "SKILL.md");
		return existsSync(file) ? readFileSync(file, "utf8") : null;
	};
	return [
		...real.flatMap((name): [string, string][] => {
			const page = pageOf(name, root);
			return read(name) === page ? [] : [[name, page]];
		}),
		...foldersOf(join(root, PAGES))
			.filter((name) => !real.includes(name) && read(name)?.includes(MADE))
			.map((name): [string, null] => [name, null]),
	];
}

export function writePages(root = ROOT): string[] {
	const wrong = wrongPages(root);
	for (const [name, page] of wrong) {
		const folder = join(root, PAGES, name);
		if (page === null) rmSync(folder, { recursive: true });
		else {
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "SKILL.md"), page);
		}
	}
	return wrong.map(([name]) => name);
}
