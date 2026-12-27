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
	notAsked,
	OWN_PREFIX,
	PORTS,
} from "./module.ts";
import { issuesOf } from "./profile.server.ts";
import { type Profile, usersOf } from "./profile.ts";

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
			const misplaced = placeProblem(read.module, origin);
			if (misplaced) {
				problems.push(`${where}: ${misplaced}`);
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

/** The ids and ports of extensions/ are apart from those of apps/ (module.ts says why). */
function placeProblem(m: Module, origin: Origin): string | null {
	if ((origin === "extensions") !== m.id.startsWith(OWN_PREFIX))
		return origin === "extensions"
			? `the id of an app in extensions/ starts with "${OWN_PREFIX}"`
			: `the id of an app in apps/ never starts with "${OWN_PREFIX}"`;
	const [first, last] = PORTS[origin];
	if (m.app && (m.app.port < first || m.app.port > last))
		return `the port of an app in ${origin}/ is between ${first} and ${last}`;
	return null;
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

/** Two modules cannot share an id (one database schema each) nor a port. The first one found stays. */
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
export function freePort(entries: Entry[], origin: Origin): number {
	const taken = new Set(entries.map((e) => e.module.app?.port));
	let [port] = PORTS[origin] as readonly [number, number];
	while (taken.has(port)) port += 1;
	return port;
}

export type ProfileProblem = { person: string; module: string } & AnswerProblem;

/** What is wrong between the profile and the modules: one that does not exist, an answer missing or that
 * does not fit, for each person who uses the module. */
export function profileProblems(
	profile: Profile,
	entries: Entry[],
): { modules: string[]; answers: ProfileProblem[] } {
	const byId = new Map(entries.map((e) => [e.module.id, e.module]));
	return {
		modules: profile.modules.filter((id) => !byId.has(id)),
		answers: profile.modules.flatMap((id) => {
			const m = byId.get(id);
			if (!m) return [];
			return usersOf(profile, id).flatMap((person) =>
				answerProblems(m, profile.people[person].modules[id] ?? {}).map(
					(p) => ({ person, module: id, ...p }),
				),
			);
		}),
	};
}

export type OpenQuestions = {
	person: string;
	module: Module;
	/** the ids of the questions nobody asked yet: those of before the first screen, and those that wait */
	first: string[];
	later: string[];
};

/** What was never asked, for each person and each of their modules. "I don't know" was asked. */
export function openQuestions(
	profile: Profile,
	entries: Entry[],
): OpenQuestions[] {
	return entries
		.filter((e) => profile.modules.includes(e.module.id))
		.flatMap(({ module: m }) =>
			usersOf(profile, m.id).map((person) => {
				const open = notAsked(m, profile.people[person].modules[m.id] ?? {});
				return {
					person,
					module: m,
					first: open.first.map((q) => q.id),
					later: open.later.map((q) => q.id),
				};
			}),
		)
		.filter((o) => o.first.length + o.later.length > 0);
}
