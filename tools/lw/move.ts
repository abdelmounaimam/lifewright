// What an app holds goes from one place to another: from a folder of this computer to Docker or back
// (`lw start --docker`, `lw start --no-docker`), or to the internet (deploy.ts). Always the same way: the
// app is closed to everyone, what it holds is taken, put in the other place, taken again there, compared.
// Until the two are the same, the first place keeps the truth. What it had is then set aside, never deleted.

import { existsSync, renameSync } from "node:fs";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import {
	contentOf,
	type Lost,
	putBackup,
	rowsOf,
	stamp,
	startHere,
	takeBackup,
} from "./backup.ts";
import { arrived, isInDocker, takeOut, wantsDocker } from "./containers.ts";
import { filesArrived, takeFiles, withoutFiles } from "./files.ts";
import {
	addressOf,
	anyPort,
	buildApp,
	folderOf,
	inTurn,
	isReallyHere,
	type Place,
	placeOf,
	runningApp,
	startApp,
	stopApp,
	withBackups,
	withDocker,
} from "./run.ts";
import { Refusal, ROOT } from "./shell.ts";

/** What an app holds, its pictures on this computer: the place they go to may not run beside this one. Those
 * that are lost already do not keep the others from going. */
export async function takeAll(id: string, address: string, root: string) {
	const rows = await takeBackup(id, address, root);
	const missing = await takeFiles(id, address, rows, root);
	return { mine: withoutFiles(rows, missing), missing };
}

/** Puts it in the same app somewhere else, and proves that all of it is there. */
export async function handOver(
	{ module: { id, name } }: Entry,
	mine: string,
	address: string,
	root: string,
) {
	await putBackup(id, address, mine, root);
	if (contentOf(await takeBackup(id, address, root)) !== contentOf(mine))
		throw new Refusal(
			`${name}: what arrived is not what left. Nothing is lost: everything is still where it was, and the app goes on there.`,
		);
	filesArrived(id, root);
}

/** Gives the folder of an app a name that nothing opens. */
function putAway(id: string, why: string, root: string) {
	const folder = folderOf(id, root);
	if (!existsSync(folder)) return null;
	const kept = `${id}.${why}-${stamp()}`;
	renameSync(folder, folderOf(kept, root));
	return `.data/${kept}`;
}

/** This computer still has something of an app whose data is on the internet now: the past, kept. */
export async function setAside(id: string, root: string) {
	if (isInDocker(id, root)) await withDocker(root, () => takeOut(id, root));
	putAway(id, "before-online", root);
}

/** What a move that was cut left in the place it was going to. */
async function clear(id: string, place: Place, root: string) {
	if (place === "docker") await withDocker(root, () => takeOut(id, root));
	else putAway(id, "unfinished", root);
}

/** Brings an app where the person wants their apps, in Docker or not, with what it holds. Returns how many
 * rows, and where what it was before is kept; null: it is there already, or holds nothing yet. */
export const moveToChosen = (
	entry: Entry,
	profile: Profile,
	root = ROOT,
	lost: Lost = {},
) =>
	inTurn(`${entry.module.id}.move`, root, async () => {
		const to: Place = wantsDocker(root) ? "docker" : "folder";
		// most of the time: a backup that goes on is not waited for
		if (placeOf(entry.module.id, root) === to) return null;
		// the long part, while the app still answers
		buildApp(entry, to, root);
		return withBackups(root, () => moveTo(to, entry, profile, root, lost));
	});

async function moveTo(
	to: Place,
	entry: Entry,
	profile: Profile,
	root: string,
	lost: Lost,
) {
	const { id } = entry.module;
	const wasOpen = runningApp(id, root) !== null;
	// its backup comes back first, or it is refused: an empty app is not what it held
	const back = (await isReallyHere(id, root))
		? null
		: await startHere(entry, profile, root, lost);
	// on a port that nobody knows: a phone or an assistant left open writes nothing meanwhile
	const open = async (place?: Place) =>
		addressOf(
			(
				await startApp(entry, profile, root, {
					aside: await anyPort(),
					place,
				})
			).port,
		);
	let taken: Awaited<ReturnType<typeof takeAll>>;
	try {
		await clear(id, to, root);
		taken = await takeAll(id, await open(), root);
		await stopApp(id, root);
		await handOver(entry, taken.mine, await open(to), root);
		await stopApp(id, root);
	} catch (e) {
		await stopApp(id, root);
		// what it leaves there is not read by anyone: the next try clears it, if Docker is what failed
		await clear(id, to, root).catch(() => {});
		if (wasOpen) await startApp(entry, profile, root);
		throw e;
	}
	// from here it is in its new place
	const missing = new Set([...taken.missing, ...(back?.lost ?? [])]);
	const moved = { rows: rowsOf(taken.mine), missing };
	if (to === "folder") {
		const old = await withDocker(root, () => takeOut(id, root));
		return { ...moved, kept: `in the database in Docker, as ${old}` };
	}
	await withDocker(root, () => arrived(id, root));
	return { ...moved, kept: putAway(id, "before-docker", root) };
}
