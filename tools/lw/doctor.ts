// `lw doctor`: what is ready on this computer and what is not, each problem with the way out. Written to
// be read by an assistant, which fixes what it can and says the rest in plain words.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { githubName } from "./guard.ts";
import { git, installed, isDeveloper, read, ROOT } from "./shell.ts";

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

/** Whether git sends this copy to a repository of the person, and not to the one of the project. */
function hasOwnRemote(root: string): boolean {
	const origin = git(["remote", "get-url", "origin"], root);
	if (!origin) return false;
	const { repository } = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	) as { repository: string };
	return githubName(origin) !== repository.replace("github:", "");
}

export async function doctor(root = ROOT): Promise<Check[]> {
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
			ok: git(["config", "core.hooksPath"], root) === "tools/git-hooks",
			fix: "Run: git config core.hooksPath tools/git-hooks",
		},
	];
	if (!installed(root)) return checks;

	const { readProfileFile, ProfileError } =
		await import("@lifewright/core/profile/server");
	const { readRegistry, profileProblems } =
		await import("@lifewright/core/registry");
	const { entries, problems } = readRegistry(root);
	for (const p of problems) checks.push({ what: "Modules", ok: false, fix: p });

	if (isDeveloper(root)) return checks;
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
			for (const a of answers)
				checks.push({
					what: `Answer "${a.id}" of ${a.module}`,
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
			ok: existsSync(join(root, "life", "CLAUDE.md")),
			fix: "Copy templates/life to life, then fill it with the person.",
		},
		{
			what: "A copy of your own on GitHub, private",
			ok: hasOwnRemote(root),
			fix: "Without it, a broken computer means a lost life folder. The setup skill creates it.",
			optional: true,
		},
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
