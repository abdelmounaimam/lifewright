// The one command of Lifewright: `pnpm lw <command>`, or `node tools/lw/lw.ts <command>` before
// anything is installed. The assistant runs it, the person never has to.
//
// Commands that need the installed packages are imported when called, so that `status`, `doctor` and
// `guard` answer on a bare computer.

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { installed, Refusal, ROOT } from "./shell.ts";

const HELP = `pnpm lw <command>

  status                 what this copy is: said to the assistant when a conversation starts
  doctor                 what is ready, what is not, and how to fix it
  modules [--json]       the modules, what each one needs and asks
  profile check          whether profile/profile.json is right
  start [id...]          start the chosen apps on this computer (all of them by default)
  stop [id...]           stop them
  code                   the code to sign in to the apps
  deploy [id...]         put the chosen apps on the internet, or send their new version there.
                         What they hold here goes with them [--project <name>] [--workspace <name>]
                         [--replace: this computer is right, whatever the internet has]
  backup [id...]         save what the apps hold in backups/, keep it in git, send it to the private copy
  restore <id> [--from <day in git or file>] --yes
                         put a backup back in an app (the last one by default)
  update [--yes]         what is new in Lifewright; with --yes, brings it in and starts the apps again
  work <id>              what an app needs from this computer: reads its sources, judges, sends to the app
                         [--dry: nothing is sent] [--again: judges again what is on disk]
                         [--every <07:30, or a number of hours>: by itself] [--never: not any more]
  requests <id>          what they asked for in the app and that waits for you.
                         Then: requests <id> take <request>, requests <id> done <request> "<what was done>"
  check <id>             uses a running app from outside, as a browser and the assistant do
  keys <id>              opens a page where the person types the keys an app needs
  new <id> --name "..." --tagline "..." [--core]
                         a new app that works, in extensions/my_<id> (--core: in apps/<id>).
                         Its plan is there first: WHY.md, from the first-principles skill
  know [command]         what the people they trust teach: collect it, check it, question it,
                         give it to an app.
                         Alone: its own list of commands
  client list            the clients of this person for sites (the site-client skill)
  client <site> <read> [name=value...] [--json]
                         reads the site for them, with their own access
  client <site> doctor   whether every read still works: an empty answer proves nothing without it
  client <site> check | session | forget
                         the rules it must keep; keeps the cookies piped to it; removes them
  scan [--history]       nothing private in what would be published
`;

const say = (text: string) => console.log(text);

async function profileAndModules() {
	if (!installed())
		throw new Refusal("The packages are not installed. Run: pnpm install");
	const { readProfileFile } = await import("@lifewright/core/profile/server");
	const { readRegistry } = await import("@lifewright/core/registry");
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

/** Before anything makes a secret: an app that is online has them already, a new computer takes them back. */
async function sameSecrets() {
	const { readHosting } = await import("./hosting.ts");
	const { adoptFromServer } = await import("./railway.ts");
	for (const id of Object.keys(readHosting()?.apps ?? {}))
		await adoptFromServer(id);
}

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
		await sameSecrets();
		const { onlineAddress } = await import("./hosting.ts");
		const { addressOf } = await import("./run.ts");
		const { startHere } = await import("./backup.ts");
		// one at a time: two builds at once are too much for a small computer
		for (const entry of apps) {
			const online = onlineAddress(entry.module.id);
			if (online) {
				say(
					`${entry.module.name}: ${online} (on the internet: nothing to start here. A change is sent with pnpm lw deploy ${entry.module.id})`,
				);
				continue;
			}
			const { port, already, missing, back } = await startHere(entry, profile);
			say(
				`${entry.module.name}: ${addressOf(port)}${already ? " (was already running)" : ""}`,
			);
			if (back)
				say(`  it had no data on this computer: its backup of ${back} is back`);
			if (missing.length)
				say(
					`  it still needs ${missing.join(", ")}: pnpm lw keys ${entry.module.id}`,
				);
		}
		say("The sign in code: pnpm lw code");
	},

	async stop(ids) {
		if (!installed()) return say("Nothing runs.");
		const { runningApps, stopApp } = await import("./run.ts");
		const wanted = ids.length ? ids : runningApps();
		if (!wanted.length) say("Nothing runs.");
		for (const id of wanted)
			say(`${id}: ${(await stopApp(id)) ? "stopped" : "was not running"}`);
	},

	async deploy(args) {
		const { values, positionals } = parseArgs({
			args,
			allowPositionals: true,
			options: {
				project: { type: "string" },
				workspace: { type: "string" },
				replace: { type: "boolean" },
			},
		});
		const { profile, apps } = await chosenApps(positionals);
		await sameSecrets();
		const { deploy } = await import("./deploy.ts");
		for (const { entry, url, moved } of await deploy(apps, profile, {
			...values,
			say,
		})) {
			say(`${entry.module.name}: ${url}`);
			if (moved !== null)
				say(
					`  what it held here is there now (${moved} rows, compared one by one), and this computer does not run it any more`,
				);
		}
		say(
			"Where the apps are is in profile/hosting.json: commit it. The sign in code is the same: pnpm lw code",
		);
	},

	async backup(args) {
		const { values, positionals } = parseArgs({
			args,
			allowPositionals: true,
			options: { anyway: { type: "boolean" } },
		});
		const { profile, apps } = await chosenApps(positionals);
		await sameSecrets();
		const { backup, keepBackups } = await import("./backup.ts");
		for (const { id, rows } of await backup(apps, profile, values))
			say(`${id}: ${rows} rows saved in backups/${id}.ndjson`);
		say(
			{
				sent: "Kept in git and sent to their private copy.",
				here: "Kept in git, on this computer only: there is no private copy to send it to, or it could not be reached. If this computer breaks, the backup goes with it.",
				nothing: "Nothing new to keep.",
				apart:
					"On this computer only: the person asked to leave backups out of git.",
			}[keepBackups()],
		);
	},

	async restore(args) {
		const { values, positionals } = parseArgs({
			args,
			allowPositionals: true,
			options: { from: { type: "string" }, yes: { type: "boolean" } },
		});
		const [id] = positionals;
		if (!id) throw new Refusal("Usage: pnpm lw restore <id> --yes");
		const { profile, apps } = await chosenApps([id]);
		if (!apps[0]) throw new Refusal(`"${id}" has no app to restore.`);
		const { findBackup, restore, rowsOf, whenOf } = await import("./backup.ts");
		const text = findBackup(id, values.from);
		const at = whenOf(text);
		if (!values.yes)
			throw new Refusal(
				`This replaces everything "${id}" holds, for everyone who uses it, with its backup of ${at} (${rowsOf(text)} rows). Ask the person, then add --yes.`,
			);
		await sameSecrets();
		const { kept, before, rows, resend } = await restore(
			apps[0],
			profile,
			text,
		);
		say(
			`${id}: ${rows} rows are back, as on ${at}. What it held a moment ago (${before} rows) is in ${kept}: pnpm lw restore ${id} --from ${kept} --yes brings it back.`,
		);
		if (resend)
			say(
				`What its work on this computer found since that day is not in it any more: pnpm lw work ${id} sends back what is still on show${apps[0].module.worker?.judge ? `, and pnpm lw work ${id} --again everything that was judged` : ""}. A request that was done since that day waits again: ask the person before doing one.`,
			);
	},

	async update(args) {
		const { values } = parseArgs({
			args,
			options: { yes: { type: "boolean" } },
		});
		const { look, refuseUnfinished, update } = await import("./update.ts");
		const news = look();
		if (!news) return say("Nothing new.");
		if (!values.yes) {
			say(`New (${news.target}):`);
			for (const change of news.changes) say(`- ${change}`);
			return say("Say it to the person in plain words, then: update --yes");
		}
		refuseUnfinished();
		const { profile } = await profileAndModules();
		if (!profile)
			throw new Refusal("No profile yet: there is nothing to update.");
		const apps = profile.modules.length ? (await chosenApps([])).apps : [];
		await sameSecrets();
		const { onlineAddress } = await import("./hosting.ts");
		const { runningApp } = await import("./run.ts");
		const { backup, keepBackups } = await import("./backup.ts");
		const ids = apps.map((e) => e.module.id);
		const online = ids.filter((id) => onlineAddress(id));
		const here = ids.filter((id) => runningApp(id));
		// the stopped ones too: the new version changes their tables the next time they start
		for (const { id, rows } of await backup(apps, profile))
			say(`${id}: ${rows} rows saved`);
		keepBackups();
		update(news, { here, online }, say);
		say(`This copy is now at ${news.target}.`);
	},

	async work(args) {
		const { workCommand } = await import("./work.ts");
		await workCommand(args, { apps: chosenApps, sameSecrets, say });
	},

	async requests(args) {
		const { requestsCommand } = await import("./work.ts");
		await requestsCommand(args, { apps: chosenApps, sameSecrets, say });
	},

	async check([id]) {
		if (!id) throw new Refusal("Usage: pnpm lw check <id>");
		const { profile, apps } = await chosenApps([id]);
		await sameSecrets();
		const { onlineAddress } = await import("./hosting.ts");
		const { addressOf, portOf } = await import("./run.ts");
		const { secretsFor } = await import("./secrets.ts");
		const port = apps[0] && portOf(apps[0]);
		if (!port) throw new Refusal(`"${id}" has no app to check.`);
		// the code goes through the environment: it is never in a command someone may save
		const { codes } = secretsFor(Object.keys(profile.people), []);
		const address = onlineAddress(id) ?? addressOf(port);
		const run = spawnSync(
			process.execPath,
			["packages/app/scripts/smoke.mjs", address],
			{
				cwd: ROOT,
				stdio: "inherit",
				env: { ...process.env, ACCESS_CODE: codes[profile.owner] },
			},
		);
		process.exitCode = run.status ?? 1;
		const { PLAN_FILE, planProblems } = await import("./plan.ts");
		const { workerProblems } = await import("./work.ts");
		const [{ path, origin }] = apps;
		const missing = [
			...planProblems(join(ROOT, path), origin).map(
				(p) => `${PLAN_FILE}: ${p}`,
			),
			...(await workerProblems(apps[0], address)),
		];
		if (!missing.length) return;
		for (const p of missing) say(`TO DO ${path}/${p}`);
		process.exitCode = 1;
	},

	async keys([id]) {
		if (!id) throw new Refusal("Usage: pnpm lw keys <id>");
		const { registry } = await profileAndModules();
		const m = registry.entries.find((e) => e.module.id === id)?.module;
		if (!m) throw new Refusal(`There is no module "${id}".`);
		const { askKeys, openBrowser } = await import("./keys.ts");
		const names = await askKeys(m, (url) => {
			say(`The page is open in the browser: ${url}`);
			openBrowser(url);
		});
		say(
			names.length
				? `Given: ${names.join(", ")}. Now: pnpm lw start ${id}`
				: "Nothing was given.",
		);
	},

	async code() {
		const { profile } = await profileAndModules();
		if (!profile) throw new Refusal("No profile yet.");
		await sameSecrets();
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

	async know(args) {
		if (!installed())
			throw new Refusal("The packages are not installed. Run: pnpm install");
		const { know } = await import("../know/know.ts");
		await know(args, { apps: chosenApps, sameSecrets, say });
	},

	async client(args) {
		if (!installed()) throw new Refusal("Run first: pnpm install");
		const { client } = await import("./client.ts");
		await client(args, say);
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
