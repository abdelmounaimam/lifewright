// `lw doctor`: what is ready on this computer and what is not, each problem with the way out. Written to
// be read by an assistant, which fixes what it can and says the rest in plain words.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { githubName, installGuard, visibilityOf } from "./guard.ts";
import { missingKeys } from "./keys.ts";
import { lockDown } from "./personal.ts";
import { git, installed, isDeveloper, read, ROOT } from "./shell.ts";
import { wrongPages } from "./skills.ts";

export type Check = {
	what: string;
	ok: boolean;
	/** what to do; for something optional, what is lost without it */
	fix?: string;
	optional?: boolean;
};

export const NODE_WANTED = [22, 18] as const;

export const nodeIsRecent = (version = process.versions.node) => {
	const [major, minor] = version.split(".").map(Number);
	const [wantMajor, wantMinor] = NODE_WANTED;
	return major > wantMajor || (major === wantMajor && minor >= wantMinor);
};

/** The repository this copy is saved to, as far as privacy goes. */
async function backupCheck(root: string): Promise<Check> {
	const what = "A copy of your own on GitHub, private";
	const origin = git(["remote", "get-url", "origin"], root);
	const { repository } = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	) as { repository: string };
	if (!origin || githubName(origin) === repository.replace("github:", ""))
		return {
			what,
			ok: false,
			optional: true,
			fix: "Without it, a broken computer means a lost life folder. The setup skill creates it.",
		};
	const visibility = await visibilityOf(origin, root);
	if (visibility === "public")
		return {
			what: "Your own copy on GitHub is PUBLIC",
			ok: false,
			fix: "Make it private now (gh repo edit --visibility private), and check with the person what was already sent.",
		};
	return {
		what,
		ok: visibility === "private",
		optional: true,
		fix: "It could not be checked that this repository is private: gh auth login. Until then, pushes are refused.",
	};
}

export async function doctor(root = ROOT): Promise<Check[]> {
	const guard = installGuard(root);
	lockDown(root);
	const checks: Check[] = [
		{
			what: `Node ${process.versions.node}`,
			ok: nodeIsRecent(),
			fix: `Install Node ${NODE_WANTED.join(".")} or later (https://nodejs.org).`,
		},
		{
			what: "pnpm",
			ok: read("pnpm", ["--version"]) !== null,
			fix: "Run: corepack enable pnpm (or npm install -g pnpm).",
		},
		{
			what: "Packages installed",
			ok: installed(root),
			fix: "Run: pnpm install",
		},
		{
			what: "Push guard on (personal files never go to a public repository)",
			ok: guard === null,
			fix: guard ?? undefined,
		},
	];
	if (!installed(root)) return checks;

	const { readProfileFile, ProfileError } =
		await import("@lifewright/core/profile/server");
	const { openQuestions, readRegistry, profileProblems } =
		await import("@lifewright/core/registry");
	const { dockerProblem, needsDocker } = await import("./containers.ts");
	const { entries, problems } = readRegistry(root);
	for (const p of problems) checks.push({ what: "Modules", ok: false, fix: p });

	if (wrongPages(root).length)
		checks.push({
			what: "The skills, as Claude Code finds them",
			ok: false,
			fix: "Run: pnpm lw skills",
		});

	if (needsDocker(root)) {
		const problem = dockerProblem();
		checks.push({
			what: "Docker, where the apps of this copy run",
			ok: problem === null,
			fix: problem ?? undefined,
		});
	}

	if (isDeveloper(root)) return checks;
	const { backupProblem } = await import("./backup.ts");
	const { runningApps } = await import("./run.ts");
	const { hasTimer, timerName } = await import("./schedule.ts");
	try {
		const profile = readProfileFile(root);
		checks.push({
			what: "Profile",
			ok: profile !== null,
			fix: "Use the setup skill: it asks the questions and writes the profile.",
		});
		if (profile) {
			const { modules, answers } = profileProblems(profile, entries);
			for (const id of modules)
				checks.push({
					what: `Module "${id}"`,
					ok: false,
					fix: "The profile lists it but this copy does not have it. Remove it from the profile, or update Lifewright.",
				});
			for (const { module: m } of entries) {
				const problem = profile.modules.includes(m.id)
					? backupProblem(m.id, root)
					: null;
				if (problem)
					checks.push({
						what: `The backup of ${m.name}`,
						ok: false,
						fix: problem,
					});
			}
			for (const { module: m } of entries)
				if (profile.modules.includes(m.id))
					for (const name of missingKeys(m, root))
						checks.push({
							what: `Key ${name} of ${m.name}`,
							ok: false,
							fix: `Run: pnpm lw keys ${m.id}. A page opens where the person types it.`,
						});
			// taken out of the profile, an app is out of every list: what it still does would go unseen
			const running = runningApps(root);
			for (const { module: m } of entries) {
				if (profile.modules.includes(m.id)) continue;
				const timed = hasTimer(timerName(m.id, root));
				if (!timed && !running.includes(m.id)) continue;
				const stops = [
					timed && `pnpm lw work ${m.id} --never`,
					running.includes(m.id) && `pnpm lw stop ${m.id}`,
				].filter(Boolean);
				checks.push({
					what: `${m.name} is not one of their apps, and still ${timed ? "works by itself" : "runs"}`,
					ok: false,
					optional: true,
					fix: `Run: ${stops.join(", then: ")}. What it holds stays.`,
				});
			}
			for (const { person, module: m, first, later } of openQuestions(
				profile,
				entries,
			)) {
				if (first.length)
					checks.push({
						what: `Questions of ${m.name} (${m.id}) for its first screen, ${person}`,
						ok: false,
						optional: true,
						fix: `Not asked yet: ${first.join(", ")}. Ask them before the app is opened: the setup skill.`,
					});
				if (later.length)
					checks.push({
						what: `Questions of ${m.name} (${m.id}) that can wait, ${person}`,
						ok: false,
						optional: true,
						fix: `Not asked yet: ${later.join(", ")}. The app works without them. Ask them when the person opens it: the setup skill.`,
					});
			}
			for (const a of answers)
				checks.push({
					what: `Answer "${a.id}" of ${a.module}, ${a.person}`,
					ok: false,
					fix: `${a.problem}. Ask the person, then write it in the profile.`,
				});
		}
	} catch (e) {
		if (!(e instanceof ProfileError)) throw e;
		for (const p of e.problems)
			checks.push({ what: "Profile", ok: false, fix: p });
	}
	checks.push(
		{
			what: "A life folder",
			// AGENTS.md may be a link to CLAUDE.md, where there are links
			ok: ["AGENTS.md", "CLAUDE.md"].some((name) =>
				existsSync(join(root, "life", name)),
			),
			fix: "Copy templates/life to life, then fill it with the person.",
		},
		await backupCheck(root),
	);
	return checks;
}

export const isHealthy = (checks: Check[]) =>
	checks.every((c) => c.ok || c.optional);

export const reportOf = (checks: Check[]) =>
	checks
		.map((c) =>
			c.ok
				? `ok    ${c.what}`
				: `${c.optional ? "later" : "TO DO"} ${c.what}\n        ${c.fix}`,
		)
		.join("\n");
