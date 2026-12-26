// `lw backup` and `lw restore`: what the apps hold, as text files in backups/, saved with the rest of the
// person's private copy. Git keeps every version, so any day that was saved can come back.

import { randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { withApp } from "./hosting.ts";
import { lockDown } from "./personal.ts";
import { adoptFromServer } from "./railway.ts";
import { secretsFor } from "./secrets.ts";
import { git, read, Refusal, ROOT } from "./shell.ts";

const FOLDER = "backups";
export const backupFile = (id: string) => `${FOLDER}/${id}.ndjson`;
const OLD_AFTER_DAYS = 7;
const ANSWERS_WITHIN_MS = 5 * 60_000;

async function ask(id: string, address: string, root: string, body?: string) {
	await adoptFromServer(id, root);
	const token = secretsFor([], [id], root).backups[id];
	let res: Response;
	try {
		res = await fetch(`${address}/api/backup`, {
			method: body === undefined ? "GET" : "POST",
			headers: { authorization: `Bearer ${token}` },
			body,
			signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
		});
	} catch {
		throw new Refusal(`${id} does not answer at ${address}.`);
	}
	const said = await res.text();
	if (res.ok) return said;
	let why = `it answered ${res.status}`;
	try {
		why = (JSON.parse(said) as { error: string }).error;
	} catch {
		// not an answer of the app
	}
	throw new Refusal(`${id}: ${why}`);
}

/** Everything an app holds, as it is now. */
export async function takeBackup(id: string, address: string, root = ROOT) {
	const text = await ask(id, address, root);
	rowsOf(text); // a cut answer is no backup
	return text;
}

export const putBackup = (
	id: string,
	address: string,
	text: string,
	root = ROOT,
) => ask(id, address, root, text);

/** How many rows a backup says it has, all tables together. */
export function rowsOf(text: string): number {
	const last = text.trimEnd().split("\n").at(-1) ?? "";
	try {
		const { end } = JSON.parse(last) as { end: Record<string, number> };
		return Object.values(end).reduce((a, b) => a + b, 0);
	} catch {
		throw new Refusal("The backup is not complete.");
	}
}

/** When a backup was made. */
export function whenOf(text: string): string {
	try {
		const { at } = JSON.parse(text.slice(0, text.indexOf("\n"))) as {
			at: string;
		};
		return new Date(at).toISOString();
	} catch {
		throw new Refusal("This file is not a backup made by Lifewright.");
	}
}

/** The content alone: two backups of the same data differ by their first line. */
export const contentOf = (text: string) => text.slice(text.indexOf("\n") + 1);

function save(root: string, folder: string, name: string, text: string) {
	mkdirSync(join(root, folder), { recursive: true, mode: 0o700 });
	const file = join(root, folder, name);
	// under a name of its own: two commands at once never write in the same draft
	const draft = `${file}.${randomBytes(4).toString("hex")}`;
	writeFileSync(draft, text, { mode: 0o600 });
	renameSync(draft, file);
	return `${folder}/${name}`;
}

/** Saves these apps in backups/. Returns how many rows each has. */
export async function backup(entries: Entry[], profile: Profile, root = ROOT) {
	const saved: { id: string; rows: number }[] = [];
	for (const entry of entries) {
		const { id } = entry.module;
		const text = await withApp(entry, profile, root, (address) =>
			takeBackup(id, address, root),
		);
		save(root, FOLDER, `${id}.ndjson`, text);
		saved.push({ id, rows: rowsOf(text) });
	}
	lockDown(root);
	return saved;
}

export type Kept = "sent" | "here" | "nothing" | "apart";

/** Keeps the backups in git, alone in their commit, and sends them to the person's private copy. */
export function keepBackups(root = ROOT): Kept {
	// the person did not want them there (.git/info/exclude)
	if (git(["check-ignore", "-q", `${FOLDER}/x.ndjson`], root) !== null)
		return "apart";
	if (git(["add", "--", FOLDER], root) === null)
		throw new Refusal("Git could not take the backups: pnpm lw doctor");
	if (git(["diff", "--cached", "--quiet", "--", FOLDER], root) !== null)
		return "nothing";
	if (
		git(["commit", "-q", "-m", "Backup of the apps", "--", FOLDER], root) ===
		null
	)
		throw new Refusal(
			"The backups are in backups/, but git refused to keep them. Does it know who the person is (user.name, user.email)?",
		);
	// the guard looks where this goes: a public place is refused
	const sent =
		git(["remote", "get-url", "origin"], root) !== null &&
		read("git", ["push", "-q", "origin", "HEAD"], root, 120_000) !== null;
	return sent ? "sent" : "here";
}

/** The backup to restore: the last one, one of a day in git, or a file. */
export function findBackup(id: string, from: string | undefined, root = ROOT) {
	if (from && existsSync(join(root, from)))
		return readFileSync(join(root, from), "utf8");
	const file = backupFile(id);
	if (from) {
		const old = git(["show", `${from}:${file}`], root);
		if (old) return `${old}\n`;
		throw new Refusal(
			`There is no backup of "${id}" at "${from}". The days that were saved: git log --format='%h %ad' --date=short -- ${file}`,
		);
	}
	if (existsSync(join(root, file)))
		return readFileSync(join(root, file), "utf8");
	throw new Refusal(`"${id}" was never saved: there is no ${file}.`);
}

/** Puts a backup back in an app, after keeping what the app holds now. Returns where that is kept. */
export function restore(
	entry: Entry,
	profile: Profile,
	text: string,
	root = ROOT,
) {
	const { id } = entry.module;
	return withApp(entry, profile, root, async (address) => {
		const now = await takeBackup(id, address, root);
		const time = new Date().toISOString().replace(/[:.]/g, "-");
		const kept = save(
			root,
			".local/before-restore",
			`${id}-${time}.ndjson`,
			now,
		);
		await putBackup(id, address, text, root);
		return { kept, before: rowsOf(now), rows: rowsOf(text) };
	});
}

/** The apps whose last backup is old, or that have none. For the start of a conversation: no app is
 * asked, only the files are read. */
export function oldBackups(
	ids: string[],
	root = ROOT,
	now = Date.now(),
): { id: string; days: number | null }[] {
	return ids.flatMap((id): { id: string; days: number | null }[] => {
		const file = join(root, backupFile(id));
		if (!existsSync(file)) return [{ id, days: null }];
		const at = whenOf(readFileSync(file, "utf8"));
		const days = Math.floor((now - Date.parse(at)) / 86_400_000);
		return days >= OLD_AFTER_DAYS ? [{ id, days }] : [];
	});
}
