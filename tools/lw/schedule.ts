// `lw work <id> --every`: the timer of the system runs the work, so that nothing of Lifewright stays open
// for it. systemd on Linux, launchd on macOS. Both do what was missed: systemd by itself, launchd when the
// person signs in, and `lw work --scheduled` then looks whether something is due.
//
// A timer has nothing of a terminal: every path is whole, and the folders where the programs are (node,
// the assistant, git, pnpm) are written in it.

import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { ENGINES } from "./engines.ts";
import { hashOf } from "./run.ts";
import { findProgram, Refusal, ROOT } from "./shell.ts";

/** A timer to install. */
export type Timer = {
	/** its name for the system: this copy and this app, since a computer may hold two copies */
	name: string;
	title: string;
	/** the program and its arguments, then where it runs */
	command: string[];
	folder: string;
	/** "07:30", in the time of this computer */
	times: string[];
	variables: Record<string, string>;
};

/** "07:30" each day, or every so many hours: the times of a day. */
export function timesOf(every: string, id: string): string[] {
	if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(every)) return [every];
	const hours = /^\d{1,2}$/.test(every) ? Number(every) : 0;
	if (!hours || 24 % hours)
		throw new Refusal(
			"--every takes a time of the day (07:30) or a number of hours that divides a day: 1, 2, 3, 4, 6, 8, 12 or 24.",
		);
	// not the same minute for each app: they would all start together
	const minute = Number.parseInt(hashOf(id).slice(0, 6), 16) % 60;
	return Array.from(
		{ length: 24 / hours },
		(_, i) =>
			`${String(i * hours).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
	);
}

/** The last time it should have run. */
export function lastDue(times: string[], now = new Date()): Date {
	const slots = [0, -1].flatMap((days) =>
		times.map((time) => {
			const [hours, minutes] = time.split(":").map(Number);
			const slot = new Date(now);
			slot.setDate(slot.getDate() + days);
			slot.setHours(hours, minutes, 0, 0);
			return slot;
		}),
	);
	return slots.filter((slot) => slot <= now).reduce((a, b) => (a > b ? a : b));
}

/** Where an assistant keeps who is signed in, when it is not the usual place. */
const SIGNED_IN = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME"];

/** Where the programs are. A version manager puts its folder behind a link that dies with the terminal:
 * the folder itself is kept. */
export function pathForTimer(): string {
	const judges = Object.values(ENGINES).map((engine) => engine.program);
	const found = [...judges, "docker", "git", "pnpm", "railway"].flatMap(
		(name) => findProgram(name) ?? [],
	);
	return [
		...new Set([
			...[process.execPath, ...found].map((file) =>
				realpathSync(dirname(file)),
			),
			"/usr/local/bin",
			"/usr/bin",
			"/bin",
		]),
	].join(delimiter);
}

export const timerName = (id: string, root = ROOT) =>
	`lifewright-${id}-${hashOf(root).slice(0, 6)}`;

export function timerFor(
	id: string,
	title: string,
	every: string,
	root = ROOT,
): Timer {
	const times = timesOf(every, id);
	return {
		name: timerName(id, root),
		title,
		command: [
			process.execPath,
			join(root, "tools", "lw", "lw.ts"),
			"work",
			id,
			"--scheduled",
			times.join(","),
		],
		folder: root,
		times,
		variables: {
			PATH: pathForTimer(),
			...Object.fromEntries(
				SIGNED_IN.flatMap((name) =>
					process.env[name] ? [[name, process.env[name]]] : [],
				),
			),
		},
	};
}

// ---- Linux ----

/** % starts a code of systemd. */
const percent = (text: string) => text.replaceAll("%", "%%");
const quoted = (text: string) =>
	`"${percent(text).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

export const systemdFiles = (t: Timer) => ({
	[`${t.name}.service`]: `[Unit]
Description=${percent(t.title)}

[Service]
Type=oneshot
WorkingDirectory=${percent(t.folder)}
${Object.entries(t.variables)
	.map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`)
	.join("\n")}
ExecStart=${t.command.map((part) => quoted(part).replaceAll("$", "$$$$")).join(" ")}
Nice=10
TimeoutStartSec=3h
`,
	[`${t.name}.timer`]: `[Unit]
Description=${percent(t.title)}

[Timer]
${t.times.map((time) => `OnCalendar=*-*-* ${time}:00`).join("\n")}
Persistent=true

[Install]
WantedBy=timers.target
`,
});

const systemdFolder = () =>
	join(
		process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
		"systemd",
		"user",
	);

// ---- macOS ----

const xml = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const launchdFile = (t: Timer) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${xml(t.name)}</string>
	<key>ProgramArguments</key>
	<array>
${t.command.map((part) => `\t\t<string>${xml(part)}</string>`).join("\n")}
	</array>
	<key>WorkingDirectory</key>
	<string>${xml(t.folder)}</string>
	<key>EnvironmentVariables</key>
	<dict>
${Object.entries(t.variables)
	.map(
		([name, value]) =>
			`\t\t<key>${xml(name)}</key>\n\t\t<string>${xml(value)}</string>`,
	)
	.join("\n")}
	</dict>
	<key>StartCalendarInterval</key>
	<array>
${t.times
	.map((time) => {
		const [hour, minute] = time.split(":").map(Number);
		return `\t\t<dict>\n\t\t\t<key>Hour</key>\n\t\t\t<integer>${hour}</integer>\n\t\t\t<key>Minute</key>\n\t\t\t<integer>${minute}</integer>\n\t\t</dict>`;
	})
	.join("\n")}
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>LowPriorityIO</key>
	<true/>
</dict>
</plist>
`;

const launchdFolder = () => join(homedir(), "Library", "LaunchAgents");

// ---- both ----

function run(command: string, args: string[]): string | null {
	const { status, stderr, error } = spawnSync(command, args, {
		encoding: "utf8",
		stdio: ["ignore", "ignore", "pipe"],
	});
	return status === 0 ? null : stderr?.trim() || String(error ?? status);
}

function filesOf(name: string): string[] {
	if (process.platform === "linux")
		return ["service", "timer"].map((kind) =>
			join(systemdFolder(), `${name}.${kind}`),
		);
	if (process.platform === "darwin")
		return [join(launchdFolder(), `${name}.plist`)];
	throw new Refusal(
		"Lifewright cannot set a timer on this system yet. The work still runs when it is asked for: pnpm lw work <id>. Offer it at the start of a conversation.",
	);
}

/** Installs a timer, in place of the one of the same name. */
export function installTimer(t: Timer) {
	const files = filesOf(t.name);
	mkdirSync(dirname(files[0]), { recursive: true });
	let problem: string | null;
	if (process.platform === "linux") {
		for (const [name, text] of Object.entries(systemdFiles(t)))
			writeFileSync(join(systemdFolder(), name), text, { mode: 0o600 });
		problem =
			run("systemctl", ["--user", "daemon-reload"]) ??
			run("systemctl", ["--user", "enable", `${t.name}.timer`]) ??
			// one that was there keeps its old times until it starts again
			run("systemctl", ["--user", "restart", `${t.name}.timer`]);
	} else {
		writeFileSync(files[0], launchdFile(t), { mode: 0o600 });
		const domain = `gui/${userInfo().uid}`;
		run("launchctl", ["bootout", `${domain}/${t.name}`]);
		problem = run("launchctl", ["bootstrap", domain, files[0]]);
	}
	if (!problem) return;
	removeTimer(t.name);
	throw new Refusal(`The system refused the timer: ${problem}`);
}

/** Every timer of this copy, those of apps it does not have any more too. */
export function timersOf(root = ROOT): string[] {
	const [folder, end] =
		process.platform === "linux"
			? [systemdFolder(), ".timer"]
			: process.platform === "darwin"
				? [launchdFolder(), ".plist"]
				: [null, ""];
	if (!folder || !existsSync(folder)) return [];
	const mine = `${timerName("", root).slice("lifewright-".length)}${end}`;
	return readdirSync(folder)
		.filter((f) => f.startsWith("lifewright-") && f.endsWith(mine))
		.map((f) => f.slice(0, -end.length));
}

export const hasTimer = (name: string) =>
	["linux", "darwin"].includes(process.platform) &&
	filesOf(name).some((file) => existsSync(file));

/** Removes a timer and everything it left. False: there was none. */
export function removeTimer(name: string): boolean {
	const files = filesOf(name).filter((file) => existsSync(file));
	if (!files.length) return false;
	if (process.platform === "linux") {
		run("systemctl", ["--user", "disable", "--now", `${name}.timer`]);
		run("systemctl", ["--user", "clean", "--what=state", `${name}.timer`]);
	} else run("launchctl", ["bootout", `gui/${userInfo().uid}/${name}`]);
	for (const file of files) rmSync(file);
	if (process.platform === "linux")
		run("systemctl", ["--user", "daemon-reload"]);
	return true;
}
