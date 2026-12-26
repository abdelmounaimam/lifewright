// A plan that is complete, for the tests that need an app.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PARTS, PLAN_FILE } from "./plan.ts";

export const plan = (agreed = "2026-01-01", lookAgain = "2026-02-01") =>
	[
		`---\nagreed: ${agreed}\nlook_again: ${lookAgain}\n---\n\n# Why it exists\n`,
		...PARTS.map((name, i) => `## ${i + 1}. ${name}\nWhat they said.\n`),
	].join("\n");

export function putPlan(folder: string, text = plan()) {
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, PLAN_FILE), text);
}
