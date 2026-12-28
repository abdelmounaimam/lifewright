// `lw know give` and `take-back`: an app holds what was distilled, so its screens can say whose an advice
// is, and the assistant answers from it on their phone. The texts stay here: only the statements go.
//
// knowledge/<subject>/given.json says which app got which version. It is kept with the base, so another
// computer of the person knows it too, and a conversation can start with "this app holds an older one"
// without asking any app.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import type { KnowledgePack } from "@lifewright/core/knowledge";
import { cite, lineOf } from "@lifewright/core/knowledge/search";
import { usersOf } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";
import { z } from "zod";

import { withApp } from "../lw/backup.ts";
import { askDoor } from "../lw/door.ts";
import { onlineAddress } from "../lw/hosting.ts";
import { addressOf, runningApp } from "../lw/run.ts";
import { Refusal, ROOT } from "../lw/shell.ts";
import type { Tools } from "../lw/work.ts";
import { folderOf, readShape, subjects, writeJson } from "./base.ts";
import { load, pack } from "./pack.ts";

const givenSchema = z.record(
	z.string(),
	z.object({ hash: z.string(), at: z.iso.datetime() }),
);
/** `at`: by the clock of this computer, as the dates of its files. */
type Given = z.infer<typeof givenSchema>;

const fileIn = (folder: string) => join(folder, "given.json");
const readGiven = (folder: string): Given =>
	readShape<Given>(fileIn(folder), givenSchema).data ?? {};

/** The same as the app computes on what it receives. */
const hashOf = (content: string) =>
	createHash("sha256").update(content).digest("hex");

async function oneApp(id: string | undefined, usage: string, tools: Tools) {
	if (!id) throw new Refusal(`Usage: ${usage}`);
	const { profile, apps } = await tools.apps([id]);
	if (!apps[0]) throw new Refusal(`"${id}" has no app to give anything to.`);
	await tools.sameSecrets();
	return { profile, entry: apps[0] };
}

/** The statements that the code of an app names, as "yt-abc#4". */
function citedIn(folder: string): string[] {
	const ids = readdirSync(folder, { recursive: true, encoding: "utf8" })
		.filter((f) => /\.tsx?$/.test(f) && !/\.(?:test|spec|gen)[.-]/.test(f))
		.flatMap((f) => [
			...readFileSync(join(folder, f), "utf8").matchAll(
				/(["'`])([\p{L}\p{M}\p{N}_-]+#\d+)\1/gu,
			),
		])
		.map((m) => m[2]);
	return [...new Set(ids)];
}

/** What the rules of the app stand on now. A text distilled again may number its statements otherwise. */
function citedLines(
	entry: Entry,
	subject: string,
	pack: KnowledgePack,
	root: string,
): string[] {
	const src = join(root, entry.path, "src");
	const ids = existsSync(src) ? citedIn(src) : [];
	if (!ids.length) return [];
	const others = subjects(root)
		.filter((s) => s !== subject)
		.map((s) => join(root, "knowledge", s))
		.filter((folder) => readGiven(folder)[entry.module.id])
		.flatMap((folder) => packNow(folder)?.statements ?? []);
	const lines = ids.flatMap((id) => {
		const s = pack.statements.find((one) => one.id === id);
		if (s) return [lineOf(cite(s, pack))];
		return others.some((one) => one.id === id)
			? []
			: [`NOT THERE: ${id}. No screen can show it.`];
	});
	return lines.length
		? [
				"Its code names these statements. Read each one next to the rule that names it: a new version may have moved or replaced it.",
				...lines,
			]
		: [];
}

export async function give(
	[subject, id]: string[],
	tools: Tools,
	root = ROOT,
): Promise<void> {
	const usage = "pnpm lw know give <subject> <app>";
	const folder = folderOf(subject, root);
	if (!id) throw new Refusal(`Usage: ${usage}`);
	const at = new Date().toISOString();
	const packed = pack(subject, root);
	const { profile, entry } = await oneApp(id, usage, tools);
	const content = JSON.stringify(packed);
	const { hash } = JSON.parse(
		await withApp(entry, profile, root, (address) =>
			askDoor(id, address, `knowledge?subject=${subject}`, root, {
				method: "PUT",
				body: content,
			}),
		),
	) as { hash: string };
	const given = readGiven(folder);
	writeJson(fileIn(folder), { ...given, [id]: { hash, at } });
	const who = usersOf(profile, id).map((p) => profile.people[p]?.name ?? p);
	tools.say(
		`${entry.module.name} holds ${packed.subject.name} now: ${packed.statements.length.toLocaleString("en")} statements from ${packed.texts.length} texts, and the synthesis${given[id] ? `. It took the place of what was given on ${given[id].at.slice(0, 10)}` : ""}. The texts themselves stay on this computer.`,
	);
	tools.say(
		`Everyone who uses ${entry.module.name} can question it: ${who.join(", ")}. Say it to the person. The assistant finds it by the connector of the app, in a new conversation.`,
	);
	for (const line of citedLines(entry, subject, packed, root)) tools.say(line);
}

export async function takeBack(
	[subject, id]: string[],
	tools: Tools,
	root = ROOT,
): Promise<void> {
	const usage = "pnpm lw know take-back <subject> <app>";
	if (!subject) throw new Refusal(`Usage: ${usage}`);
	const { profile, entry } = await oneApp(id, usage, tools);
	// the subject may be gone from this computer: the app can still give it back
	const { removed } = JSON.parse(
		await withApp(entry, profile, root, (address) =>
			askDoor(
				id,
				address,
				`knowledge?subject=${encodeURIComponent(subject)}`,
				root,
				{
					method: "DELETE",
				},
			),
		),
	) as { removed: boolean };
	if (subjects(root).includes(subject)) {
		const folder = folderOf(subject, root);
		const { [id]: _, ...others } = readGiven(folder);
		if (existsSync(fileIn(folder))) writeJson(fileIn(folder), others);
	}
	tools.say(
		removed
			? `${entry.module.name} does not hold ${subject} any more: its screens show no source from it, and the assistant cannot question it there. knowledge/${subject} is as it was. A backup made before still has it.`
			: `${entry.module.name} did not hold ${subject}.`,
	);
}

/** What the base says now, the unfinished parts left out; null: it cannot be read. */
function packNow(folder: string): KnowledgePack | null {
	try {
		return load(folder).pack;
	} catch {
		return null;
	}
}
const hashNow = (folder: string) => hashOf(JSON.stringify(packNow(folder)));

const older = (id: string, subject: string) =>
	`${id} holds an older version of ${subject} than this computer: pnpm lw know give ${subject} ${id}`;

/** For `know status`: the apps that hold this subject. One that runs is asked, since a restore may have
 * brought an older version back; for the others, what is written here. */
export async function givenLines(
	folder: string,
	root = ROOT,
): Promise<string[]> {
	const given = Object.entries(readGiven(folder));
	if (!given.length) return [];
	const subject = basename(folder);
	const now = hashNow(folder);
	return Promise.all(
		given.map(async ([id, note]) => {
			const here = runningApp(id, root);
			const address =
				onlineAddress(id, root) ?? (here ? addressOf(here.port) : null);
			let hash: string | undefined = note.hash;
			let asked = "";
			if (address)
				try {
					const { held } = JSON.parse(
						await askDoor(id, address, "knowledge", root),
					) as { held: { subject: string; hash: string }[] };
					hash = held.find((h) => h.subject === subject)?.hash;
				} catch (e) {
					asked = ` (as written here: ${e instanceof Error ? e.message : String(e)})`;
				}
			if (!hash)
				return `${id} does not hold it any more: pnpm lw know give ${subject} ${id}`;
			return hash === now
				? `${id} holds this version, given on ${note.at.slice(0, 10)}${asked}.`
				: `${older(id, subject)}${asked}`;
		}),
	);
}

/** When anything that a pack is made of last changed. */
function changedAt(folder: string): number {
	const inside = ["texts", "statements"].flatMap((name) => {
		const path = join(folder, name);
		return existsSync(path)
			? [path, ...readdirSync(path).map((f) => join(path, f))]
			: [];
	});
	return Math.max(
		...["subject.json", "SYNTHESIS.md"]
			.map((name) => join(folder, name))
			.filter((file) => existsSync(file))
			.concat(inside)
			.map((path) => statSync(path).mtimeMs),
	);
}

/** For the start of a conversation: the apps that hold an older version. No app is asked, and a base is
 * read only when one of its files changed since it was given. */
export function knowledgeToSay(ids: string[], root = ROOT): string | null {
	const said = subjects(root).flatMap((subject) => {
		const folder = join(root, "knowledge", subject);
		const given = Object.entries(readGiven(folder)).filter(([id]) =>
			ids.includes(id),
		);
		if (!given.length) return [];
		const changed = changedAt(folder);
		const stale = given.filter(([, { at }]) => changed > Date.parse(at));
		const now = stale.length ? hashNow(folder) : null;
		return stale
			.filter(([, { hash }]) => hash !== now)
			.map(([id]) => older(id, subject));
	});
	return said.length ? `Knowledge. ${said.join(". ")}.` : null;
}
