// Which modules exist: the folders of apps/ and extensions/ that have a module.json. The folder is the
// list. The lint, the tools and the deployment all read it from here, so adding a module never means
// editing a list somewhere else.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import {
	type AnswerProblem,
	answerProblems,
	type Module,
	moduleSchema,
} from "./module.ts";
import { issuesOf } from "./profile.server.ts";
import type { Profile } from "./profile.ts";

export const MODULE_FILE = "module.json";
const FOLDERS = ["apps", "extensions"] as const;

export type Origin = (typeof FOLDERS)[number];

export type Entry = {
	module: Module;
	origin: Origin;
	/** from the root of the copy, with forward slashes: "apps/food" */
	path: string;
};

export type Registry = {
	entries: Entry[];
	/** "apps/food/module.json: ...": a broken module is reported and left out, it never stops the others */
	problems: string[];
};

export function readRegistry(root: string): Registry {
	const entries: Entry[] = [];
	const problems: string[] = [];
	for (const origin of FOLDERS) {
		const base = join(root, origin);
		if (!existsSync(base)) continue;
		const folders = readdirSync(base, { withFileTypes: true })
			.filter((d) => d.isDirectory() && !d.name.startsWith("."))
			.map((d) => d.name)
			.sort();
		for (const folder of folders) {
			const file = join(base, folder, MODULE_FILE);
			if (!existsSync(file)) continue;
			const where = relative(root, file).replaceAll("\\", "/");
			const read = readModule(file);
			if ("problems" in read) {
				problems.push(...read.problems.map((p) => `${where}: ${p}`));
				continue;
			}
			if (read.module.id !== folder) {
				problems.push(`${where}: id must be the folder name, "${folder}"`);
				continue;
			}
			entries.push({
				module: read.module,
				origin,
				path: `${origin}/${folder}`,
			});
		}
	}
	return { entries: withoutClashes(entries, problems), problems };
}

function readModule(file: string): { module: Module } | { problems: string[] } {
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return { problems: ["it is not JSON"] };
	}
	const parsed = moduleSchema.safeParse(raw);
	return parsed.success
		? { module: parsed.data }
		: { problems: issuesOf(parsed.error) };
}

/**
 * Two modules cannot share an id (one database schema each) nor a port. The first one found stays, and
 * apps/ is read first: an extension can never take the place of a built-in module.
 */
function withoutClashes(entries: Entry[], problems: string[]): Entry[] {
	const ids = new Map<string, string>();
	const ports = new Map<number, string>();
	return entries.filter(({ module: m, path }) => {
		const sameId = ids.get(m.id);
		if (sameId) {
			problems.push(`${path}/${MODULE_FILE}: id already used by ${sameId}`);
			return false;
		}
		const samePort = m.app ? ports.get(m.app.port) : undefined;
		if (samePort) {
			problems.push(
				`${path}/${MODULE_FILE}: port ${m.app?.port} already used by ${samePort}`,
			);
			return false;
		}
		ids.set(m.id, path);
		if (m.app) ports.set(m.app.port, path);
		return true;
	});
}

/** The next free port for a new app. */
export function freePort(entries: Entry[]): number {
	const taken = new Set(entries.map((e) => e.module.app?.port));
	let port = 3301;
	while (taken.has(port)) port += 1;
	return port;
}

export type ProfileProblem = { person: string; module: string } & AnswerProblem;

/** What stops the chosen modules from starting: a module that does not exist, an answer missing or wrong. */
export function profileProblems(
	profile: Profile,
	entries: Entry[],
): { modules: string[]; answers: ProfileProblem[] } {
	const byId = new Map(entries.map((e) => [e.module.id, e.module]));
	const owner = profile.people[profile.owner];
	return {
		modules: profile.modules.filter((id) => !byId.has(id)),
		answers: profile.modules.flatMap((id) => {
			const m = byId.get(id);
			return m
				? answerProblems(m, owner.modules[id] ?? {}).map((p) => ({
						person: profile.owner,
						module: id,
						...p,
					}))
				: [];
		}),
	};
}
