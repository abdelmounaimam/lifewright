// `lw backup` and `lw restore`: what the apps hold, as text files in backups/ with their pictures beside them
// (files.ts), saved with the rest of the person's private copy (keep.ts). Git keeps every version, so any day
// that was saved can come back.

import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { hasHeld, isInDocker, whyLost } from "./containers.ts";
import { askDoor } from "./door.ts";
import {
	erasedIn,
	eraseHere,
	filesArrived,
	filesFolder,
	filesOf,
	findFiles,
	headOf,
	isBackup,
	keepFiles,
	lostIn,
	ownersOf,
	sendFiles,
	tidyFiles,
	withoutFiles,
} from "./files.ts";
import { onlineAddress, refuseIfMovingElsewhere } from "./hosting.ts";
import { keepBackups } from "./keep.ts";
import { forgetTold } from "./look.ts";
import { lockDown } from "./personal.ts";
import {
	addressOf,
	folderOf,
	isReallyHere,
	runningApp,
	startApp,
	type Started,
	stopApp,
	withBackups,
	withDocker,
} from "./run.ts";
import { git, Refusal, ROOT } from "./shell.ts";

const FOLDER = "backups";
export const backupFile = (id: string) => `${FOLDER}/${id}.ndjson`;
const OLD_AFTER_DAYS = 7;

/** The rows of an app, as they are now. They name its pictures. */
export async function takeBackup(id: string, address: string, root = ROOT) {
	const text = await askDoor(id, address, "backup", root);
	rowsOf(text); // a cut answer is no backup
	return text;
}

/** Replaces what an app holds. Its pictures wait for it in this copy (takeFiles, findFiles): they go first,
 * and the app refuses rows that name one it does not have. A command that is cut goes on from there. */
export async function putBackup(
	id: string,
	address: string,
	text: string,
	root = ROOT,
	/** the rows of an earlier day, and not those of the same day in another place */
	{ earlier = false } = {},
) {
	await sendFiles(id, address, text, root);
	await askDoor(id, address, earlier ? "backup?earlier" : "backup", root, {
		method: "POST",
		body: text,
	});
}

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
	const at = new Date(headOf(text).at);
	if (Number.isNaN(at.getTime()))
		throw new Refusal("This file is not a backup made by Lifewright.");
	return at.toISOString();
}

/** What a backup file holds. Cut, emptied or left in the middle of a git conflict, it is no backup. */
function readBackup(id: string, root: string): string {
	const file = backupFile(id);
	const text = readFileSync(join(root, file), "utf8");
	if (isBackup(text)) return text;
	throw new Refusal(
		`${file} is not a whole backup: ${!text.trim() ? "it is empty" : /^[<=>]{7}/m.test(text) ? "it holds the marks of a git conflict" : "it is cut or changed"}. Nothing was changed. git log --format='%h %ad' --date=short -- ${file} lists the days that were saved: git checkout <day> -- ${file} puts one back. Or, when ${id} runs and holds what it should, pnpm lw backup ${id} --anyway writes a new one from it.`,
	);
}

/** The app holds nothing on this computer, and its backup waits to be brought back. */
const waitsForBackup = async (id: string, root: string) =>
	!onlineAddress(id, root) &&
	existsSync(join(root, backupFile(id))) &&
	(existsSync(`${folderOf(id, root)}.empty`) ||
		!(await isReallyHere(id, root)));

/** The content alone: two backups of the same data differ by their first line. */
export const contentOf = (text: string) => text.slice(text.indexOf("\n") + 1);

function save(root: string, folder: string, name: string, text: string) {
	mkdirSync(join(root, folder), { recursive: true, mode: 0o700 });
	const file = join(root, folder, name);
	// always the same name, one command at a time: what a cut left is written over
	const draft = `${file}.new`;
	writeFileSync(draft, text, { mode: 0o600 });
	renameSync(draft, file);
	return `${folder}/${name}`;
}

/** What the person knows is lost, and goes on without. */
export type Lost = {
	/** everything: the app starts again with nothing */
	empty?: boolean;
	/** the pictures of its backup that are nowhere whole */
	withoutLost?: boolean;
};

/**
 * Starts an app on this computer. One that has no data here but has a backup gets it back first: this is a
 * new computer, or the app came back from the internet. An empty app in its place would be saved over it.
 * One whose data in Docker is gone, without a backup, is refused.
 */
export async function startHere(
	entry: Entry,
	profile: Profile,
	root = ROOT,
	{ empty = false, withoutLost = false }: Lost = {},
): Promise<Started & { back: string | null; lost: Set<string> }> {
	const { id, name } = entry.module;
	refuseIfMovingElsewhere(id, root);
	const saved = join(root, backupFile(id));
	// there until the backup is in: a command that is cut does it again
	const waiting = `${folderOf(id, root)}.empty`;
	if (!existsSync(saved)) rmSync(waiting, { force: true });
	const wasCut = existsSync(waiting);
	const held = isInDocker(id, root) && hasHeld(id, root);
	const isMissing = async () =>
		(existsSync(saved) || held) && !(await isReallyHere(id, root));
	if (!existsSync(waiting) && !(await isMissing()))
		return {
			...(await startApp(entry, profile, root)),
			back: null,
			lost: new Set(),
		};
	return withBackups(root, async () => {
		if (await isMissing()) {
			if (existsSync(saved)) {
				mkdirSync(join(root, ".data"), { recursive: true });
				writeFileSync(waiting, "");
			} else if (!empty)
				throw new Refusal(
					await withDocker(root, () => whyLost(id, name, root)),
				);
		}
		const waits = existsSync(waiting);
		// read before anything is started: what cannot come back is said at once
		const found = waits
			? await findFiles(id, readBackup(id, root), undefined, root, {
					withoutLost,
					again: `pnpm lw start ${id}`,
				}).catch((e: unknown) => {
					throw notStarted(name, e);
				})
			: null;
		const started = await startApp(entry, profile, root);
		if (!found) return { ...started, back: null, lost: new Set() };
		try {
			const address = addressOf(started.port);
			// it was left open: what someone wrote in it since is not lost
			if (wasCut)
				await keepAside(id, address, await takeBackup(id, address, root), root);
			await putBackup(id, address, found.text, root, {
				earlier: true,
			});
		} catch (e) {
			await stopApp(id, root);
			throw notStarted(name, e);
		}
		rmSync(waiting);
		filesArrived(id, root);
		return { ...started, back: whenOf(found.text), lost: found.missing };
	});
}

const notStarted = (name: string, e: unknown) =>
	new Refusal(
		`${name} has no data on this computer, and its backup could not be brought back. It is not started: an empty app would hide it.\n${e instanceof Error ? e.message : String(e)}`,
	);

/** Does something with an app that answers. One that is stopped on this computer runs for that time. */
export async function withApp<T>(
	entry: Entry,
	profile: Profile,
	root: string,
	work: (address: string) => Promise<T>,
	lost: Lost = {},
): Promise<T> {
	const { id } = entry.module;
	const online = onlineAddress(id, root);
	if (online) return work(online);
	const now = runningApp(id, root);
	if (now) return work(addressOf(now.port));
	const { port } = await startHere(entry, profile, root, lost);
	try {
		return await work(addressOf(port));
	} finally {
		await stopApp(id, root);
	}
}

/** Nothing left, or less than half and five gone at least: more likely an accident than a decision. */
const shrunk = (rows: number, before: number) =>
	(rows === 0 && before > 0) || (before - rows >= 5 && rows < before / 2);

function refuseShrunk(id: string, now: string, last: string) {
	const erased = erasedIn(now);
	const pictures = [...filesOf(last)].filter((f) => !erased.has(f));
	for (const [what, holds, had] of [
		["rows", rowsOf(now), rowsOf(last)],
		// erasing one was a decision
		["pictures", filesOf(now).size, pictures.length],
	] as const)
		if (shrunk(holds, had))
			throw new Refusal(
				`${id} holds ${holds} ${what}, and its backup of ${whenOf(last)} has ${had}. That backup is kept as it is. Ask the person: if something was lost, pnpm lw restore ${id}. If they removed it on purpose, pnpm lw backup ${id} --anyway.`,
			);
}

export type Saved = {
	id: string;
	rows: number;
	files: number;
	/** the pictures that the app names, and that are not in the backup: nobody has them whole */
	missing: Set<string>;
	/** nothing was saved: this computer has not brought its backup back yet, and that one is all there is */
	waits?: boolean;
};

/** Saves these apps in backups/. Returns how many rows and pictures each has. */
export const backup = (
	entries: Entry[],
	profile: Profile,
	{ anyway = false } = {},
	root = ROOT,
) =>
	withBackups(root, async () => {
		const saved: Saved[] = [];
		for (const entry of entries)
			saved.push(await saveApp(entry, profile, anyway, root));
		lockDown(root);
		return saved;
	});

/** The same, and keeps them in git and in the private copy before another command may touch them. */
export const backupAndKeep = (...asked: Parameters<typeof backup>) =>
	withBackups(asked[3] ?? ROOT, async () => {
		const saved = await backup(...asked);
		return { saved, kept: keepBackups(asked[3]) };
	});

async function saveApp(
	entry: Entry,
	profile: Profile,
	anyway: boolean,
	root: string,
): Promise<Saved> {
	const { id } = entry.module;
	const file = join(root, backupFile(id));
	if (await waitsForBackup(id, root)) {
		const text = readBackup(id, root);
		const missing = lostIn(id, text, root);
		const [rows, files] = [rowsOf(text), filesOf(text).size];
		return { id, rows, files, missing, waits: true };
	}
	// one that is broken protects nothing, and the person said to write another
	const broken = existsSync(file) && !isBackup(readFileSync(file, "utf8"));
	const last =
		existsSync(file) && !(broken && anyway) ? readBackup(id, root) : null;
	const { text, missing } = await withApp(
		entry,
		profile,
		root,
		async (address) => {
			const now = await takeBackup(id, address, root);
			if (last !== null && !anyway) refuseShrunk(id, now, last);
			// before the rows: a backup never names a picture that is not beside it
			const missing = await keepFiles(id, address, now, filesFolder(id), root);
			return { text: withoutFiles(now, missing), missing };
		},
	);
	// the one before, for a copy whose backups are not in git
	if (last !== null) save(root, ".local/last-backups", `${id}.ndjson`, last);
	save(root, FOLDER, `${id}.ndjson`, text);
	// what a broken one named is not known: its pictures stay until the next time
	if (!broken) tidyFiles(id, text, last, root);
	eraseHere(id, erasedIn(text), root);
	return { id, rows: rowsOf(text), files: filesOf(text).size, missing };
}

/** The backup to restore: the last one, one of a day in git, or a file. */
export function findBackup(id: string, from: string | undefined, root = ROOT) {
	const file = backupFile(id);
	if (from) {
		const text = existsSync(join(root, from))
			? readFileSync(join(root, from), "utf8")
			: git(["show", `${from}:${file}`], root);
		if (text && isBackup(text)) return `${text.trimEnd()}\n`;
		if (text !== null)
			throw new Refusal(
				`What "${from}" has is not a whole backup of "${id}": it is empty, cut, or holds the marks of a git conflict. Nothing was changed. The days that were saved: git log --format='%h %ad' --date=short -- ${file}`,
			);
		throw new Refusal(
			`There is no backup of "${id}" at "${from}". The days that were saved: git log --format='%h %ad' --date=short -- ${file}`,
		);
	}
	if (existsSync(join(root, file))) return readBackup(id, root);
	throw new Refusal(`"${id}" was never saved: there is no ${file}.`);
}

/** Keeps what an app held just before it is replaced. Returns the file, and the pictures that could not be in
 * it: the app may be broken, and nothing has them any more. */
export async function keepAside(
	id: string,
	address: string,
	text: string,
	root = ROOT,
) {
	const folder = ".local/before-restore";
	const missing = await keepFiles(
		id,
		address,
		text,
		`${folder}/${id}.files`,
		root,
	);
	const file = `${id}-${stamp()}.ndjson`;
	return {
		kept: save(root, folder, file, withoutFiles(text, missing)),
		missing,
	};
}

/** A moment, as part of a file name. */
export const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

/** The pictures erased since the day of a backup, and that it brings back: how many for each person. What was
 * erased is in the last backup of this copy, and in `now`, what the app says. */
export function erasedSince(id: string, text: string, root = ROOT, now = "") {
	const file = join(root, backupFile(id));
	const last = existsSync(file) ? readFileSync(file, "utf8") : "";
	return ownersOf(text, new Set([...erasedIn(now), ...erasedIn(last)]));
}

/** Puts a backup back in an app, after keeping what the app holds now. Returns where that is kept. */
export function restore(
	entry: Entry,
	profile: Profile,
	text: string,
	/** the day in git, or the file, it was found in */
	from?: string,
	root = ROOT,
	lost: Lost = {},
) {
	const { id } = entry.module;
	const work = async (address: string) => {
		const now = await takeBackup(id, address, root);
		const aside = await keepAside(id, address, now, root);
		const back = await findFiles(id, text, from, root, {
			...lost,
			again: `pnpm lw restore ${id}${from ? ` --from ${from}` : ""} --yes`,
		});
		await putBackup(id, address, back.text, root, { earlier: true });
		filesArrived(id, root);
		return {
			...aside,
			/** the pictures of the backup that did not come back */
			lost: back.missing,
			erased: erasedSince(id, back.text, root, now),
			before: rowsOf(now),
			rows: rowsOf(back.text),
			/** its worker had sent things that may be missing now */
			resend: forgetTold(id, root),
		};
	};
	return withBackups(root, () => withApp(entry, profile, root, work, lost));
}

/** Why the backup of an app would not come back whole, for `lw doctor`; null: it would. */
export function backupProblem(id: string, root = ROOT): string | null {
	if (!existsSync(join(root, backupFile(id)))) return null;
	try {
		const text = readBackup(id, root);
		const lost = lostIn(id, text, root);
		return lost.size
			? `${lost.size} of its ${filesOf(text).size} pictures ${lost.size === 1 ? "is" : "are"} lost: this copy has no whole one. If ${id} runs, pnpm lw backup ${id} takes them again from it. If not, look on another computer of the person, or git fetch. If they are nowhere, tell the person, and ask before going on without them: pnpm lw start ${id} --without-lost`
			: null;
	} catch (e) {
		if (e instanceof Refusal) return e.message;
		throw e;
	}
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
		const text = existsSync(file) ? readFileSync(file, "utf8") : "";
		if (!isBackup(text)) return [{ id, days: null }];
		const at = whenOf(text);
		const days = Math.floor((now - Date.parse(at)) / 86_400_000);
		return days >= OLD_AFTER_DAYS ? [{ id, days }] : [];
	});
}
