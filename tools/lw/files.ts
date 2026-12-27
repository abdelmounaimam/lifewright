// The pictures an app keeps, beside the rows of its backup: backups/<app>.files/<id>, once each. The id is the
// sha256 of the bytes, so a second backup asks the app only for those it does not have, and a copy that was
// damaged is known: each is read again, and taken from the app or from git when it is. One at a time: a
// thousand photos never are in memory together.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	copyFileSync,
	existsSync,
	linkSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { askDoor, askDoorBytes, Unreachable } from "./door.ts";
import { replaceFile } from "./local.ts";
import { git, Refusal, ROOT } from "./shell.ts";

export const filesFolder = (id: string) => `backups/${id}.files`;
/** Those of an app on its way somewhere. Left there by a move that was cut, for the next try. */
const movingFolder = (id: string) => `.local/moving/${id}.files`;
/** What is left of pictures that nobody has whole: never deleted, a repair may still read them. */
const damagedFolder = (id: string) => `.local/damaged/${id}.files`;
/** Where a picture may be already. */
const shelves = (id: string) => [
	filesFolder(id),
	movingFolder(id),
	`.local/before-restore/${id}.files`,
	`.local/last-backups/${id}.files`,
	damagedFolder(id),
];

const nameOf = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");

const ROW = '{"t":"stored_files"';

/** The pictures that a person had erased for good, as the rows of a backup say it. */
export function erasedIn(text: string): Set<string> {
	const erased = new Set<string>();
	for (const line of text.split("\n"))
		if (line.startsWith('{"t":"erased_files"'))
			erased.add((JSON.parse(line) as { r: string[] }).r[0]);
	return erased;
}

/** The first line of a backup. */
export function headOf(text: string) {
	try {
		return JSON.parse(text.slice(0, text.indexOf("\n"))) as {
			at: string;
			tables?: Record<string, string[]>;
		};
	} catch {
		throw new Refusal("This file is not a backup made by Lifewright.");
	}
}

/** Whole, from its first line to its last. */
export function isBackup(text: string): boolean {
	try {
		const { end } = JSON.parse(text.trimEnd().split("\n").at(-1) ?? "") as {
			end?: object;
		};
		filesOf(text);
		return Boolean(headOf(text).at && end) && !/^[<=>]{7}/m.test(text);
	} catch {
		return false;
	}
}

/** To whom these pictures belong in a backup: how many for each person. */
export function ownersOf(text: string, files: Set<string>) {
	const owners = new Map<string, number>();
	const columns = headOf(text).tables?.stored_files ?? [];
	const [owner, id] = [columns.indexOf("owner"), columns.indexOf("id")];
	for (const line of text.split("\n")) {
		if (!line.startsWith(ROW)) continue;
		const { r } = JSON.parse(line) as { r: string[] };
		if (files.has(r[id])) owners.set(r[owner], (owners.get(r[owner]) ?? 0) + 1);
	}
	return owners;
}

/** The pictures that the rows of a backup name. Almost always none. */
export function filesOf(text: string): Set<string> {
	const files = new Set<string>();
	const columns = headOf(text).tables?.stored_files;
	if (!columns) return files;
	const id = columns.indexOf("id");
	for (const line of text.split("\n")) {
		if (!line.startsWith(ROW)) continue;
		const { r } = JSON.parse(line) as { r: string[] };
		// it becomes the name of a file here
		if (!/^[0-9a-f]{64}$/.test(r[id]))
			throw new Refusal("This backup names a picture in a way it never does.");
		files.add(r[id]);
	}
	return files;
}

/** There, and what its name says. A disk loses a bit without a word, and the size stays the same. */
const isWhole = (path: string) =>
	existsSync(path) && nameOf(readFileSync(path)) === path.slice(-64);

/** From the backups in git: those of `day` first, then any day that had it. */
function fromGit(id: string, file: string, day: string, root: string) {
	const path = `${filesFolder(id)}/${file}`;
	const read = (commit: string) => {
		const { status, stdout } = spawnSync(
			"git",
			["cat-file", "blob", `${commit}:${path}`],
			{ cwd: root, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
		);
		return status === 0 && nameOf(stdout) === file ? stdout : null;
	};
	const there = read(day);
	if (there) return there;
	for (const commit of (git(["rev-list", "--all", "--", path], root) ?? "")
		.split("\n")
		.filter(Boolean)) {
		const bytes = read(commit);
		if (bytes) return bytes;
	}
	return null;
}

/** Where this copy has it whole, git apart. */
const nearby = (id: string, file: string, root: string, also: string[] = []) =>
	[...also, ...shelves(id)]
		.map((shelf) => join(root, shelf, file))
		.find(isWhole);

/** The pictures of a backup that this copy has nowhere whole. */
export const lostIn = (id: string, text: string, root = ROOT) =>
	new Set(
		[...filesOf(text)].filter(
			(file) => !nearby(id, file, root) && !fromGit(id, file, "HEAD", root),
		),
	);

/** Puts in a folder every picture that a backup names, whole: from another folder of this copy, from the app
 * or from git. Returns those that are nowhere. */
async function gather(
	id: string,
	text: string,
	folder: string,
	root: string,
	{
		fromApp = async () => null,
		day = "HEAD",
		also = [],
		goOn = true,
	}: {
		/** what the app has, damaged or not; null: nothing */
		fromApp?: (file: string) => Promise<Uint8Array | null>;
		/** the commit where it is looked for first */
		day?: string;
		/** other folders where they may be */
		also?: string[];
		/** what is left of those that are nowhere is set aside, and the rest goes on without them */
		goOn?: boolean;
	},
): Promise<Set<string>> {
	const missing = new Set<string>();
	const files = filesOf(text);
	if (files.size)
		mkdirSync(join(root, folder), { recursive: true, mode: 0o700 });
	for (const file of files) {
		const path = join(root, folder, file);
		if (isWhole(path)) continue;
		// never under its name before it is whole: a command that is cut leaves nothing that looks like it
		const draft = `${path}.new`;
		rmSync(draft, { force: true });
		const near = nearby(id, file, root, also);
		if (near)
			try {
				// the same file under two names takes its room once
				linkSync(near, draft);
			} catch {
				copyFileSync(near, draft);
			}
		else {
			const given = await fromApp(file);
			const bytes =
				given && nameOf(given) === file ? given : fromGit(id, file, day, root);
			if (!bytes) {
				missing.add(file);
				if (goOn) setDamagedAside(id, file, given, root);
				continue;
			}
			writeFileSync(draft, bytes, { mode: 0o600 });
		}
		renameSync(draft, path);
	}
	return missing;
}

/** Every copy that is left of a picture nobody has whole, each under its name and what it holds now. */
function setDamagedAside(
	id: string,
	file: string,
	given: Uint8Array | null,
	root: string,
) {
	const aside = join(root, damagedFolder(id));
	mkdirSync(aside, { recursive: true, mode: 0o700 });
	const nameFor = (bytes: Uint8Array) =>
		join(aside, `${file}.${nameOf(bytes).slice(0, 8)}`);
	for (const shelf of shelves(id)) {
		const path = join(root, shelf, file);
		if (!existsSync(path)) continue;
		const kept = nameFor(readFileSync(path));
		copyFileSync(path, kept);
		rmSync(path);
	}
	if (given?.length) writeFileSync(nameFor(given), given, { mode: 0o600 });
}

/** Asks an app for one picture; null when it does not have it. Any other trouble stops the command: the
 * picture is there, and will be given the next time. */
function asksApp(id: string, address: string, root: string) {
	let whole: Set<string> | undefined;
	return async (file: string) => {
		try {
			return await askDoorBytes(id, address, `backup?file=${file}`, root);
		} catch (e) {
			if (e instanceof Unreachable) throw e;
			// a 404 may come from something in front of the app: the app itself says what it has
			whole ??= await heldBy(id, address, root);
			if (whole.has(file)) throw e;
			return null;
		}
	};
}

/** The pictures that an app has, whole. */
async function heldBy(id: string, address: string, root: string) {
	const said = await askDoor(id, address, "backup?files", root);
	return new Set((JSON.parse(said) as { files: string[] }).files);
}

/** Beside a file of rows that is kept in `folder`: the pictures it names. Returns those that neither the app
 * nor this copy has any more: the rows are kept without them (withoutFiles), or they would never come back. */
export const keepFiles = (
	id: string,
	address: string,
	text: string,
	folder: string,
	root = ROOT,
) => gather(id, text, folder, root, { fromApp: asksApp(id, address, root) });

/** What an app holds is about to go elsewhere: its pictures wait on this computer. Returns those that are
 * nowhere, as keepFiles does. */
export const takeFiles = (
	id: string,
	address: string,
	text: string,
	root = ROOT,
) => keepFiles(id, address, text, movingFolder(id), root);

/** The pictures of a backup, ready to go back in the app: those of the folder, or of that day in git. Returns
 * its rows, and the pictures that they go back without. */
export async function findFiles(
	id: string,
	text: string,
	from: string | undefined,
	root: string,
	{
		withoutLost = false,
		again,
	}: {
		/** the person knows that some are lost, and said to go on */
		withoutLost?: boolean;
		/** the command that is running, as it is typed */
		again: string;
	},
) {
	const isFile = from !== undefined && existsSync(join(root, from));
	const missing = await gather(id, text, movingFolder(id), root, {
		day: isFile ? undefined : from,
		also: isFile ? [from.replace(/\.ndjson$/, ".files")] : [],
		goOn: withoutLost,
	});
	if (missing.size && !withoutLost)
		throw new Refusal(lostInBackup(id, text, missing, again));
	return { text: withoutFiles(text, missing), missing };
}

/** A backup whose pictures are not all there: what to try, then what only the person decides. */
export const lostInBackup = (
	id: string,
	text: string,
	missing: Set<string>,
	again: string,
) =>
	`${missing.size} of the ${filesOf(text).size} pictures in the backup of ${id} ${missing.size === 1 ? "is" : "are"} lost: this copy has no whole one, neither in ${filesFolder(id)} nor in git. Nothing was changed.
First look elsewhere: git fetch, or ${filesFolder(id)} on another computer of the person. With them back, the same command again.
If they are nowhere, everything else can come back without them, and the app shows nothing in their place. That is for the person to decide: tell them how many are lost, and ask. Only after their yes: ${again} --without-lost
Lost: ${[...missing].join(", ")}`;

/** For the person: these are lost, unless another place has them. */
export function lostInWords(id: string, missing: Set<string>, root = ROOT) {
	const one = missing.size === 1;
	const left = filesIn(join(root, damagedFolder(id))).some((f) =>
		missing.has(f.slice(0, 64)),
	);
	return `${one ? "a picture" : `${missing.size} pictures`} that ${id} names ${one ? "is" : "are"} lost or damaged, and this copy has no whole one. Everything else is there. ${left ? `What is left of ${one ? "it" : "them"} is kept in ${damagedFolder(id)}. ` : ""}Tell the person: ${[...missing].join(", ")}`;
}

/** Sends an app the pictures it does not have, before the rows that name them. */
export async function sendFiles(
	id: string,
	address: string,
	text: string,
	root = ROOT,
) {
	const files = filesOf(text);
	if (!files.size) return;
	let held: Set<string>;
	try {
		held = await heldBy(id, address, root);
	} catch (e) {
		if (e instanceof Refusal) throw e;
		throw new Refusal(
			`${id}: the version that runs does not know pictures yet. Bring it up to date first: pnpm lw start ${id}, or pnpm lw deploy ${id} if it is online.`,
		);
	}
	for (const file of files)
		if (!held.has(file))
			await askDoor(id, address, `backup?file=${file}`, root, {
				method: "PUT",
				body: readFileSync(join(root, movingFolder(id), file)),
			});
}

/** They arrived. */
export const filesArrived = (id: string, root = ROOT) =>
	rmSync(join(root, movingFolder(id)), { recursive: true, force: true });

/** After a backup: a picture that the app does not hold any more leaves the folder, and stays with the
 * backup of before for a copy that is not in git. */
export function tidyFiles(
	id: string,
	text: string,
	last: string | null,
	root = ROOT,
) {
	const folder = join(root, filesFolder(id));
	const before = join(root, ".local", "last-backups", `${id}.files`);
	const [now, then] = [filesOf(text), last ? filesOf(last) : new Set()];
	for (const file of filesIn(folder)) {
		if (now.has(file)) continue;
		if (then.has(file)) {
			mkdirSync(before, { recursive: true, mode: 0o700 });
			renameSync(join(folder, file), join(before, file));
		} else rmSync(join(folder, file));
	}
	for (const file of filesIn(before))
		if (!then.has(file)) rmSync(join(before, file));
	if (!now.size) rmSync(folder, { recursive: true, force: true });
}

const filesIn = (folder: string) =>
	existsSync(folder) ? readdirSync(folder) : [];

/** One that was erased stays nowhere on this computer: it leaves what this copy keeps aside. The rows kept
 * there name it no more, and can still be brought back. */
export function eraseHere(id: string, erased: Set<string>, root: string) {
	if (!erased.size) return;
	for (const shelf of shelves(id))
		for (const file of filesIn(join(root, shelf)))
			// a draft that was cut begins with the name too
			if (erased.has(file.slice(0, 64))) rmSync(join(root, shelf, file));
	const aside = join(root, ".local", "before-restore");
	const kept = filesIn(aside)
		.filter((f) => f.startsWith(`${id}-`) && f.endsWith(".ndjson"))
		.map((f) => join(aside, f));
	for (const path of [
		join(root, ".local", "last-backups", `${id}.ndjson`),
		...kept,
	]) {
		if (!existsSync(path)) continue;
		const text = readFileSync(path, "utf8");
		// one that cannot be read names nothing that could come back
		if (!isBackup(text)) continue;
		const without = withoutFiles(text, erased);
		if (without !== text) replaceFile(path, without);
	}
}

/** The rows of a backup, without those that say it holds these pictures. The rows of the app that show them
 * stay. */
export function withoutFiles(text: string, gone: Set<string>): string {
	if (![...filesOf(text)].some((file) => gone.has(file))) return text;
	const lines = text.split("\n");
	const left = lines.filter(
		(line) =>
			!line.startsWith(ROW) ||
			!(JSON.parse(line) as { r: string[] }).r.some((v) => gone.has(v)),
	);
	const last = left.findIndex((line) => line.startsWith('{"end":'));
	const { end } = JSON.parse(left[last]) as { end: Record<string, number> };
	end.stored_files -= lines.length - left.length;
	left[last] = JSON.stringify({ end });
	return left.join("\n");
}
