// What the assistant is told when a conversation starts (.claude/settings.json,
// .codex/hooks.json), or when it asks. It must work on a copy
// where nothing is installed, never fail, and stay short: every conversation pays for it.

import { existsSync } from "node:fs";
import { join } from "node:path";

import { askWhich, assistantOf } from "./assistant.ts";
import { NODE_WANTED, nodeIsRecent } from "./doctor.ts";
import { installGuard } from "./guard.ts";
import { lockDown } from "./personal.ts";
import { toLookAt } from "./plan.ts";
import { inSandbox, OUTSIDE } from "./sandbox.ts";
import { installed, isDeveloper, ROOT } from "./shell.ts";

const NOT_SET_UP = `This copy of Lifewright belongs to nobody yet: no profile, no app running.
Unless the person clearly asks for something else, welcome them in one or two plain sentences, in their language, and start the "setup" skill. They may not be a developer: never ask them to run a command or edit a file, do it for them.`;

export async function status(root = ROOT): Promise<string> {
	const guard = installGuard(root);
	lockDown(root);
	const said = [await state(root), ...(inSandbox() ? [OUTSIDE] : [])].join(
		"\n",
	);
	return guard
		? `${said}\nThe guard that keeps personal files out of public repositories is NOT on (${guard}). Push nothing until pnpm lw doctor says it is.`
		: said;
}

async function state(root: string): Promise<string> {
	if (isDeveloper(root))
		return "Development copy of Lifewright (.local/developer exists): you are working on the project itself, not for someone who uses it. No setup to offer.";
	if (!existsSync(join(root, "profile", "profile.json"))) return NOT_SET_UP;
	if (!nodeIsRecent())
		return `Lifewright needs Node ${NODE_WANTED.join(".")} or later, this computer has ${process.versions.node}. Update it before anything else.`;
	if (!installed(root))
		return "Lifewright is set up, but its packages are not installed on this computer. Run: pnpm install, then: pnpm lw doctor";

	const { readProfileFile } = await import("@lifewright/core/profile/server");
	const { openQuestions, readRegistry } =
		await import("@lifewright/core/registry");
	const { addressOf, holdsHere, runningApp } = await import("./run.ts");
	const { isInDocker, wantsDocker } = await import("./containers.ts");
	const { onlineAddress } = await import("./hosting.ts");
	const { oldBackups } = await import("./backup.ts");
	const { timeToLook } = await import("./update.ts");
	const { workToSay } = await import("./work.ts");
	const { knowledgeToSay } = await import("../know/give.ts");
	const profile = readProfileFile(root);
	if (!profile) return NOT_SET_UP;
	const me = profile.people[profile.owner];
	const { entries } = readRegistry(root);
	const byId = new Map(entries.map((e) => [e.module.id, e.module]));
	const again = toLookAt(
		entries.filter((e) => profile.modules.includes(e.module.id)),
		root,
		new Intl.DateTimeFormat("en-CA", { timeZone: me.timeZone }).format(),
	);
	const apps = profile.modules.map((id) => {
		const m = byId.get(id);
		if (!m) return `${id} (missing: pnpm lw doctor)`;
		const now = m.app ? runningApp(id, root) : null;
		const address =
			onlineAddress(id, root) ?? (now ? addressOf(now.port) : null);
		return `${m.name} (${id}${address ? `, ${address}` : ""})`;
	});
	// only the apps that hold something
	const old = oldBackups(
		profile.modules.filter(
			(id) => onlineAddress(id, root) ?? holdsHere(id, root),
		),
		root,
	);
	const inDocker = profile.modules.filter((id) => isInDocker(id, root));
	const where = wantsDocker(root)
		? " On this computer they run in Docker."
		: inDocker.length
			? ` Still in Docker: ${inDocker.join(", ")}. pnpm lw start brings them out.`
			: "";
	const open = openQuestions(profile, entries).filter(
		(o) => o.person === profile.owner,
	);
	const first = open.filter((o) => o.first.length);
	const later = open.filter((o) => o.later.length);
	return [
		assistantOf(root) ? null : askWhich(),
		`You are ${profile.assistant.name}, the assistant of ${me.name}${me.pronouns ? ` (${me.pronouns})` : ""}. Speak ${me.language}. Time zone ${me.timeZone}, currency ${me.currency}.`,
		me.principles.length
			? [
					"Principles, above everything you do for them:",
					...me.principles.map((p) => `- ${p}`),
				].join("\n")
			: null,
		apps.length
			? `Apps: ${apps.join(", ")}.${where}`
			: "No app chosen yet: the setup skill continues where it stopped.",
		first.length
			? `Never asked, and the first screen of the app needs them: ${first.map((o) => `${o.module.id} (${o.first.join(", ")})`).join("; ")}. The setup skill asks them.`
			: null,
		later.length
			? `Questions that wait for the day they open the app or speak of it: ${later.map((o) => `${o.module.id} (${o.later.join(", ")})`).join("; ")}. Then, once, offer to ask them, a few at a time, as in the setup skill.`
			: null,
		old.length
			? `Not saved lately: ${old.map((b) => `${b.id} (${b.days === null ? "never" : `${b.days} days ago`})`).join(", ")}. Run pnpm lw backup during this conversation, without asking.`
			: null,
		workToSay(
			entries.filter((e) => profile.modules.includes(e.module.id)),
			profile,
			root,
		),
		knowledgeToSay(profile.modules, root),
		...again.map(
			(a) =>
				`Since ${a.since} it is time to see with them whether ${a.name} (${a.id}) does what it was made for: "Afterwards" in the first-principles skill. Offer it at a good moment, once.`,
		),
		timeToLook(root)
			? "Nobody looked for a new version of Lifewright for a month: pnpm lw update says what is new."
			: null,
	]
		.filter(Boolean)
		.join("\n");
}
