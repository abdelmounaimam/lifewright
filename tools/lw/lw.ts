// The one command of Lifewright: `pnpm lw <command>`, or `node tools/lw/lw.ts <command>` before
// anything is installed. The assistant runs it, the person never has to.
//
// Commands that need the installed packages are imported when called, so that `status`, `doctor` and
// `guard` answer on a bare computer.

import { parseArgs } from "node:util";

import { git, installed, Refusal } from "./shell.ts";

const HELP = `pnpm lw <command>

  status                 what this copy is: said to the assistant when a conversation starts
  doctor                 what is ready, what is not, and how to fix it
  modules [--json]       the modules, what each one needs and asks
  profile check          whether profile/profile.json is right
  start [id...]          start the chosen apps on this computer (all of them by default)
  stop [id...]           stop them
  code                   the code to sign in to the apps
  new <id> --name "..." --tagline "..." [--core]
                         a new app that works, in extensions/ (--core: in apps/)
  scan [--history]       nothing private in what would be published
`;

const say = (text: string) => console.log(text);

async function profileAndModules() {
	if (!installed())
		throw new Refusal("The packages are not installed. Run: pnpm install");
	const { readProfileFile } = await import("@lifewright/core/profile/server");
	const { readRegistry } = await import("@lifewright/core/registry");
	const { ROOT } = await import("./shell.ts");
	return { profile: readProfileFile(ROOT), registry: readRegistry(ROOT) };
}

async function chosenApps(ids: string[]) {
	const { profile, registry } = await profileAndModules();
	if (!profile)
		throw new Refusal(
			"No profile yet. The setup skill asks the questions and writes it.",
		);
	const wanted = ids.length ? ids : profile.modules;
	if (!wanted.length)
		throw new Refusal("No app is chosen in the profile. Name one, or add it.");
	const apps = wanted.map((id) => {
		const entry = registry.entries.find((e) => e.module.id === id);
		if (!entry)
			throw new Refusal(
				`There is no module "${id}". pnpm lw modules lists them.`,
			);
		return entry;
	});
	return { profile, apps: apps.filter((e) => e.module.app) };
}

const readStdin = async () => {
	let text = "";
	for await (const chunk of process.stdin) text += String(chunk);
	return text;
};

const COMMANDS: Record<string, (args: string[]) => Promise<void>> = {
	async status() {
		const { status } = await import("./status.ts");
		// said at the start of every conversation: a problem is told, never thrown
		say(
			await status().catch(
				(e: unknown) =>
					`Lifewright has a problem, fix it first (pnpm lw doctor): ${e instanceof Error ? e.message : String(e)}`,
			),
		);
	},

	async doctor() {
		const { doctor, isHealthy, reportOf } = await import("./doctor.ts");
		const checks = await doctor();
		say(reportOf(checks));
		if (!isHealthy(checks)) process.exitCode = 1;
	},

	async modules(args) {
		const { values } = parseArgs({
			args,
			options: { json: { type: "boolean" } },
		});
		const { registry } = await profileAndModules();
		if (values.json) say(JSON.stringify(registry, null, 2));
		else {
			for (const { module: m, path } of registry.entries)
				say(
					`${m.id.padEnd(12)} ${m.name}: ${m.tagline}${m.status === "draft" ? " (draft)" : ""}  [${path}]`,
				);
			if (!registry.entries.length) say("No module yet.");
			for (const p of registry.problems) say(`TO DO ${p}`);
		}
		if (registry.problems.length) process.exitCode = 1;
	},

	async profile([what]) {
		if (what !== "check") throw new Refusal("Only: pnpm lw profile check");
		const { profile, registry } = await profileAndModules();
		if (!profile) throw new Refusal("No profile yet: profile/profile.json.");
		const { profileProblems } = await import("@lifewright/core/registry");
		const { modules, answers } = profileProblems(profile, registry.entries);
		const wrong = [
			...modules.map((id) => `modules: "${id}" does not exist`),
			...answers.map(
				(a) => `people.${a.person}.modules.${a.module}.${a.id}: ${a.problem}`,
			),
		];
		if (wrong.length) throw new Refusal(wrong.join("\n"));
		say("The profile is right.");
	},

	async start(ids) {
		const { profile, apps } = await chosenApps(ids);
		const { addressOf, startApp } = await import("./run.ts");
		// one at a time: two builds at once are too much for a small computer
		for (const entry of apps) {
			const { port, already } = await startApp(entry, profile);
			say(
				`${entry.module.name}: ${addressOf(port)}${already ? " (was already running)" : ""}`,
			);
		}
		say("The sign in code: pnpm lw code");
	},

	async stop(ids) {
		const { apps } = await chosenApps(ids);
		const { stopApp } = await import("./run.ts");
		for (const { module: m } of apps)
			say(
				`${m.name}: ${(await stopApp(m.id)) ? "stopped" : "was not running"}`,
			);
	},

	async code() {
		const { profile } = await profileAndModules();
		if (!profile) throw new Refusal("No profile yet.");
		const { secretsFor } = await import("./secrets.ts");
		const { codes } = secretsFor(Object.keys(profile.people), []);
		for (const [label, person] of Object.entries(profile.people))
			say(`${person.name}: ${codes[label]}`);
	},

	async new(args) {
		const { values, positionals } = parseArgs({
			args,
			allowPositionals: true,
			options: {
				name: { type: "string" },
				tagline: { type: "string" },
				core: { type: "boolean", default: false },
			},
		});
		const [id] = positionals;
		if (!id || !values.name || !values.tagline)
			throw new Refusal(
				'Usage: pnpm lw new <id> --name "Garden" --tagline "What grows, and what needs water."',
			);
		if (!installed()) throw new Refusal("Run first: pnpm install");
		const { newApp } = await import("./new.ts");
		const { path, module: m } = newApp({
			id,
			name: values.name,
			tagline: values.tagline,
			origin: values.core ? "apps" : "extensions",
		});
		say(
			`${m.name} is in ${path}, on port ${m.app?.port}. Next: pnpm install, then read ${path}/CLAUDE.md.`,
		);
	},

	async scan(args) {
		const { values } = parseArgs({
			args,
			options: { history: { type: "boolean" } },
		});
		const { scanFiles, scanHistory } = await import("./scan.ts");
		const found = [...scanFiles(), ...(values.history ? scanHistory() : [])];
		if (!found.length) return say("Nothing private found.");
		for (const f of found)
			say(`${f.where}${f.line ? `:${f.line}` : ""}  ${f.kind}`);
		throw new Refusal(
			`${found.length} to look at. The values are not printed on purpose.`,
		);
	},

	async guard([url = ""]) {
		const { guardPush } = await import("./guard.ts");
		await guardPush(
			url || (git(["remote", "get-url", "origin"]) ?? ""),
			await readStdin(),
		);
	},
};

const [name = "help", ...args] = process.argv.slice(2);
const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
if (!command) {
	say(HELP);
	if (!["help", "--help", "-h"].includes(name)) process.exitCode = 1;
} else {
	try {
		await command(args);
	} catch (e) {
		// a mistake in the command or something to fix: said plainly. Anything else is a bug: its stack helps
		const plain =
			e instanceof Refusal ||
			(e instanceof Error &&
				(e.name === "ProfileError" ||
					String((e as { code?: unknown }).code).startsWith("ERR_PARSE_ARGS")));
		console.error(plain ? (e as Error).message : e);
		process.exitCode = 1;
	}
}
