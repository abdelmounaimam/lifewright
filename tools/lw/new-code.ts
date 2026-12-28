// `lw code --new`: a phone is lost, or someone knows the code. One person gets another code in every app,
// and the apps close what the one before opened: every device, every connection of an assistant
// (packages/platform/src/sessions.server.ts).
//
// An app that runs here is started again at once, for until then the lost phone is still in. One that is on
// the internet is only named: sending it is asked first, as always.

import { type Profile, usersOf } from "@lifewright/core/profile";
import type { Registry } from "@lifewright/core/registry";

import { onlineAddress } from "./hosting.ts";
import { runningApps, startApp, stopApp } from "./run.ts";
import { renewCode, secretsFor } from "./secrets.ts";
import { Refusal, ROOT } from "./shell.ts";

type Say = (text: string) => void;

/** By label or by name, as people say it. Nobody named: the owner. */
function whoIs(said: string | undefined, { people, owner }: Profile): string {
	if (!said) return owner;
	const name = said.toLowerCase();
	const found = Object.entries(people).filter(
		([label, p]) => label === said || p.name.toLowerCase() === name,
	);
	if (found.length !== 1)
		throw new Refusal(
			`${found.length ? `More than one person is called "${said}"` : `Nobody in the profile is called "${said}"`}. Name one of: ${Object.keys(people).join(", ")}`,
		);
	return found[0][0];
}

/** The apps on the internet that still open with a code of before. */
export function sayBehind(say: Say, root = ROOT) {
	const behind = secretsFor([], [], root).behind.filter((id) =>
		onlineAddress(id, root),
	);
	if (!behind.length) return;
	say(
		`STILL OPEN on the internet, with the code of before and to every device that was signed in: ${behind.join(", ")}. The new code gets there with: pnpm lw deploy ${behind.join(" ")}. Say it to the person, and ask before sending.`,
	);
}

export async function renew(
	said: string | undefined,
	profile: Profile,
	{ entries }: Registry,
	say: Say,
	root = ROOT,
) {
	const person = whoIs(said, profile);
	const { name } = profile.people[person];
	const theirs = entries.filter((e) =>
		usersOf(profile, e.module.id).includes(person),
	);
	const online = theirs.filter((e) => onlineAddress(e.module.id, root));
	const code = renewCode(
		person,
		online.map((e) => e.module.id),
		root,
	);
	say(
		`${name}: ${code}\nIt is the new code, the same in every app. The one before, and what it opened, ends in each app as it starts again:`,
	);
	const running = new Set(runningApps(root));
	for (const entry of theirs) {
		const { id, name: app } = entry.module;
		if (!running.has(id)) continue;
		try {
			await startApp(entry, profile, root);
			say(`${app}: closed to every device, and started again`);
		} catch (e) {
			// one that still runs would still open with the code of before
			await stopApp(id, root);
			say(
				`${app}: closed to every device, and STOPPED, for it did not start again (pnpm lw start ${id}):\n${e instanceof Error ? e.message : String(e)}`,
			);
			process.exitCode = 1;
		}
	}
	if (!running.size) say("no app runs on this computer now");
	sayBehind(say, root);
	say(
		[
			`What ${name} does now: type the new code on each device, and turn notifications on again there, in the settings of each app.`,
			"The assistant is connected again to each app it was connected to: pnpm lw connect <id>.",
			"Nothing else changes: backups, and the work of this computer, go on by themselves.",
		].join("\n"),
	);
}
