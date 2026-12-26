// WHY.md, the plan of an app: what the "first-principles" skill leaves behind. It lives in the folder of
// the app and is written before the app is: `lw new` refuses without it. What is checked is that the
// thinking was done and agreed to, never what it says. The parts are known by their number, so the
// person may have them in their own language.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Entry, Origin } from "@lifewright/core/registry";

export const PLAN_FILE = "WHY.md";
export const PARTS = [
	"the result",
	"what is true today",
	"whose knowledge",
	"what makes it work",
	"the loop",
	"what it is made of",
	"how it fails",
	"the first version",
] as const;

type Plan = {
	/** the day the person said yes */
	agreed: string | null;
	/** the day to see with them whether it works */
	lookAgain: string | null;
	parts: Map<number, string>;
};

const isDay = (text: string) => {
	const date = new Date(`${text}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
};

function readPlan(text: string): Plan {
	const [, head = "", body = text] =
		/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text) ?? [];
	const day = (key: string) => {
		const [, value = ""] =
			new RegExp(
				`^${key}:[ \\t]*["']?(\\d{4}-\\d{2}-\\d{2})["']?[ \\t]*\\r?$`,
				"m",
			).exec(head) ?? [];
		return value && isDay(value) ? value : null;
	};
	const parts = new Map<number, string>();
	for (const part of body.split(/^## /m).slice(1)) {
		const [, number, rest = ""] =
			/^(\d+)\.[^\n]*\n?([\s\S]*)$/.exec(part) ?? [];
		if (number) parts.set(Number(number), rest);
	}
	return { agreed: day("agreed"), lookAgain: day("look_again"), parts };
}

/** What was written in a part, without the guidance of the template nor the frame of an empty table. */
const written = (part: string) =>
	part
		.split("\n")
		.map((line) => line.trim())
		.filter(
			(line, i, lines) =>
				!/^\*[^*].*\*$/.test(line) &&
				!/^\|[\s|:-]+\|$/.test(line) &&
				!(line.startsWith("|") && /^\|[\s|:-]+\|$/.test(lines[i + 1] ?? "")),
		)
		.join("");

/** What is missing before anything may be built. Empty: the thinking is done and the person said yes. */
export function planProblems(folder: string, origin: Origin): string[] {
	const file = join(folder, PLAN_FILE);
	if (!existsSync(file)) return ["it does not exist"];
	const { agreed, lookAgain, parts } = readPlan(readFileSync(file, "utf8"));
	const problems = PARTS.flatMap((name, i) =>
		written(parts.get(i + 1) ?? "").length
			? []
			: [`part ${i + 1} is empty (${name})`],
	);
	if (!agreed)
		problems.push(
			"agreed: the day the person said yes to it, YYYY-MM-DD. Only they can give it",
		);
	// an app of Lifewright has no such day: when it works is different for each person who uses it
	if (origin === "apps") return problems;
	if (!lookAgain)
		problems.push(
			"look_again: the day to see with them whether it works, YYYY-MM-DD",
		);
	else if (agreed && lookAgain <= agreed)
		problems.push("look_again must come after agreed");
	return problems;
}

/** The person's own apps whose day to look again has come. */
export function toLookAt(
	entries: Entry[],
	root: string,
	today: string,
): { id: string; name: string; since: string }[] {
	return entries.flatMap(({ module: m, origin, path }) => {
		const file = join(root, path, PLAN_FILE);
		if (origin !== "extensions" || !existsSync(file)) return [];
		const { lookAgain } = readPlan(readFileSync(file, "utf8"));
		return lookAgain && lookAgain <= today
			? [{ id: m.id, name: m.name, since: lookAgain }]
			: [];
	});
}
