// `lw new <id>`: a new app that already works, copied from templates/app. The word "starter" is the
// template's id and nothing else (its package, its database schema): it becomes the new id everywhere.
// The plan is there before the app is (plan.ts). What the person sees (name, line under it, colour, port) lives in module.json alone.

import {
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
	isFreeId,
	type Module,
	moduleSchema,
	OWN_PREFIX,
} from "@lifewright/core/module";
import { freePort, type Origin, readRegistry } from "@lifewright/core/registry";

import { writeCompose } from "./compose.ts";
import { PLAN_FILE, planProblems } from "./plan.ts";
import { git, list, Refusal, ROOT } from "./shell.ts";

const TEMPLATE = "templates/app";
const TEXT = /\.(?:ts|tsx|mjs|js|json|sql|css|svg|md)$/;

export type NewApp = {
	/** a word for what it does; "my_" is put before it in extensions/ (packages/core/src/module.ts) */
	id: string;
	name: string;
	tagline: string;
	/** extensions/: the person's own. apps/: part of Lifewright itself. */
	origin?: Origin;
};

/** A colour as far as possible from the ones already there. */
export function freeAccent(taken: number[]): number {
	const distance = (hue: number) =>
		Math.min(
			360,
			...taken.map((t) => {
				const d = Math.abs(hue - t) % 360;
				return Math.min(d, 360 - d);
			}),
		);
	const hues = Array.from({ length: 36 }, (_, i) => (200 + i * 10) % 360);
	return hues.reduce((best, h) => (distance(h) > distance(best) ? h : best));
}

export function newApp(
	{ id: word, name, tagline, origin = "extensions" }: NewApp,
	root = ROOT,
): { path: string; module: Module } {
	const id =
		origin === "extensions" && !word.startsWith(OWN_PREFIX)
			? `${OWN_PREFIX}${word}`
			: word;
	if (!isFreeId(word) || !isFreeId(id))
		throw new Refusal(
			`"${word}" cannot be an id: 2 to 31 lower case letters, digits or _, starting with a letter, and not a word the database keeps for itself.`,
		);
	const { entries } = readRegistry(root);
	const path = `${origin}/${id}`;
	const same = entries.find((e) => e.module.id === id)?.path;
	const there = existsSync(join(root, path))
		? readdirSync(join(root, path)).filter((name) => name !== PLAN_FILE)
		: [];
	if (same ?? there.length)
		throw new Refusal(`${same ?? path} already exists. Choose another id.`);
	const missing = planProblems(join(root, path), origin);
	if (missing.length)
		throw new Refusal(
			[
				"Nothing is built before it is thought through. The first-principles skill writes this page with the person.",
				...missing.map((p) => `${path}/${PLAN_FILE}: ${p}`),
			].join("\n"),
		);

	const template = JSON.parse(
		readFileSync(join(root, TEMPLATE, "module.json"), "utf8"),
	) as { app: object };
	// checked before the first file is written: a refusal leaves nothing behind
	const parsed = moduleSchema.safeParse({
		...template,
		id,
		name,
		tagline,
		app: {
			...template.app,
			port: freePort(entries, origin),
			accent: freeAccent(entries.flatMap((e) => e.module.app?.accent ?? [])),
		},
	});
	if (!parsed.success)
		throw new Refusal(
			parsed.error.issues
				.map((i) => `${i.path.join(".")}: ${i.message}`)
				.join("\n"),
		);

	// what git knows of the template: no build, no data, no node_modules
	const files = list(
		git(["ls-files", "-z", "-co", "--exclude-standard", "--", TEMPLATE], root),
	);
	if (!files.length) throw new Refusal(`${TEMPLATE} is missing.`);
	for (const file of files) {
		const from = join(root, file);
		const to = join(root, path, file.slice(TEMPLATE.length + 1));
		mkdirSync(dirname(to), { recursive: true });
		if (lstatSync(from).isSymbolicLink()) symlinkSync(readlinkSync(from), to);
		else if (TEXT.test(file))
			writeFileSync(
				to,
				readFileSync(from, "utf8").replaceAll(/\bstarter\b/g, id),
			);
		else copyFileSync(from, to);
	}
	writeFileSync(
		join(root, path, "module.json"),
		`${JSON.stringify({ ...template, id, name, tagline, app: parsed.data.app }, null, 2)}\n`,
	);
	if (origin === "apps") writeCompose(root);
	return { path, module: parsed.data };
}
