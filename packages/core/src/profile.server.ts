// Reading and writing the profile. An app on this computer reads profile/profile.json; an app on a
// server gets the same JSON in the variable LIFEWRIGHT_PROFILE, so that changing an answer never needs
// a new build. An invalid profile is an error that says where, never a silent default: an app that
// starts with the wrong currency is worse than an app that does not start.

import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, parse } from "node:path";

import type { z } from "zod";

import { type Profile, type ProfileInput, profileSchema } from "./profile.ts";

export const PROFILE_FILE = join("profile", "profile.json");
/** the file that marks the root of a copy */
const ROOT_MARK = "pnpm-workspace.yaml";

export class ProfileError extends Error {
	readonly problems: string[];
	constructor(where: string, problems: string[]) {
		super(`[profile] ${where} is not valid: ${problems.join("; ")}`);
		this.name = "ProfileError";
		this.problems = problems;
	}
}

/** "people.me.currency: not a currency code". Names the place, never the value. */
export const issuesOf = (error: z.ZodError) =>
	error.issues.map((i) => {
		const path = i.path.map(String).join(".");
		return path ? `${path}: ${i.message}` : i.message;
	});

export function parseProfile(text: string, where: string): Profile {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new ProfileError(where, ["it is not JSON"]);
	}
	const parsed = profileSchema.safeParse(raw);
	if (!parsed.success) throw new ProfileError(where, issuesOf(parsed.error));
	return parsed.data;
}

/** The root of the copy that holds `from`, or null outside of one (a built image). */
export function findRoot(from: string): string | null {
	let dir = from;
	for (;;) {
		if (existsSync(join(dir, ROOT_MARK))) return dir;
		if (dir === parse(dir).root) return null;
		dir = dirname(dir);
	}
}

/** The profile file of a copy, or null when setup has not written one yet. */
export function readProfileFile(root: string): Profile | null {
	const file = join(root, PROFILE_FILE);
	return existsSync(file)
		? parseProfile(readFileSync(file, "utf8"), PROFILE_FILE)
		: null;
}

/** Validates, then replaces the file in one step: a crash leaves the old profile, never half of one. */
export function writeProfileFile(root: string, input: ProfileInput): Profile {
	const parsed = profileSchema.safeParse(input);
	if (!parsed.success)
		throw new ProfileError("the new profile", issuesOf(parsed.error));
	const file = join(root, PROFILE_FILE);
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const draft = `${file}.new`;
	writeFileSync(draft, `${JSON.stringify(parsed.data, null, 2)}\n`);
	renameSync(draft, file);
	return parsed.data;
}

/** The profile a server runs with: the variable first, then the file of the copy it runs in. */
export function loadProfile(
	opts: { variable?: string; from?: string } = {},
): Profile | null {
	if (opts.variable?.trim())
		return parseProfile(opts.variable, "LIFEWRIGHT_PROFILE");
	const root = findRoot(opts.from ?? process.cwd());
	return root ? readProfileFile(root) : null;
}
