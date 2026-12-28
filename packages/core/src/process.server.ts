// Which process is which. A pid alone proves nothing: after a restart of the computer the same number is
// another program. The pid with the moment it started names one process for good.

import { spawnSync } from "node:child_process";
import {
	closeSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	statSync,
	writeSync,
} from "node:fs";
import { dirname } from "node:path";

import { z } from "zod";

/** When this process started, in a form that never changes while it runs; null: no such process. */
export function processStart(pid: number): string | null {
	if (process.platform === "linux") {
		try {
			// after the name, which may hold spaces and brackets: field 22 is the start, in ticks since boot
			const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
			const ticks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
			const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8");
			return `${boot.trim()}:${ticks}`;
		} catch {
			return null;
		}
	}
	const [command, args] =
		process.platform === "win32"
			? [
					"powershell",
					[
						"-NoProfile",
						"-Command",
						`(Get-Process -Id ${pid}).StartTime.ToUniversalTime().Ticks`,
					],
				]
			: ["ps", ["-o", "lstart=", "-p", String(pid)]];
	const run = spawnSync(command, args, {
		encoding: "utf8",
		// the same words and the same hour whatever the settings of the computer
		env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
		stdio: ["ignore", "pipe", "ignore"],
		windowsHide: true,
	});
	return run.status === 0 ? run.stdout.trim() || null : null;
}

export type ProcessId = {
	pid: number;
	start: string;
	/** on Linux, the processes and the network it was among */
	among?: { processes: string; network: string };
};

const schema = z.object({
	pid: z.int().positive(),
	start: z.string(),
	among: z.object({ processes: z.string(), network: z.string() }).optional(),
});

/** Linux gives a sandbox and a container a list of processes of their own: the same number is another program
 * there, and what runs outside is not in it. */
function amongOf(pid: number | "self"): ProcessId["among"] {
	if (process.platform !== "linux") return undefined;
	try {
		const [processes, network] = ["pid", "net"].map((kind) =>
			readlinkSync(`/proc/${pid}/ns/${kind}`),
		);
		return { processes, network };
	} catch {
		return undefined;
	}
}

/** This process, or another one that runs now. */
export function identify(pid = process.pid): ProcessId | null {
	const start = processStart(pid);
	if (start === null) return null;
	const among = amongOf(pid);
	return { pid, start, ...(among && { among }) };
}

/** The list that holds every process of the computer: Linux gives it this number. */
const ALL = "pid:[4026531836]";

/** What is known of a process that is not in our list. Null: it is in ours, its number says all. */
function elsewhere({
	start,
	among,
}: ProcessId): "runs" | "gone" | "hidden" | null {
	const mine = among && amongOf("self");
	if (!mine || mine.processes === among.processes) return null;
	// before the computer was started again
	if (start.split(":")[0] !== processStart(process.pid)?.split(":")[0])
		return "gone";
	const lives = readdirSync("/proc").some(
		(pid) =>
			/^\d+$/.test(pid) && amongOf(Number(pid))?.processes === among.processes,
	);
	if (lives) return "runs";
	// the same network, and another list that ended: WSL that was closed and opened again
	return mine.processes === ALL || mine.network === among.network
		? "gone"
		: "hidden";
}

/** Whether it runs. One that is hidden from here is said to run: a second one on the same data would break it. */
export const isRunning = (p: ProcessId) => {
	const there = elsewhere(p);
	return there ? there !== "gone" : processStart(p.pid) === p.start;
};

/** It runs, or may, where its number means nothing here: it cannot be stopped from here. */
export const isOutOfReach = (p: ProcessId) =>
	["runs", "hidden"].includes(elsewhere(p) ?? "");

const readHolder = (file: string): ProcessId | null => {
	try {
		return schema.parse(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		return null;
	}
};

/**
 * Removes the lock of a process that is gone, one process at a time: without that, a second one could
 * remove the lock that the first has just taken in its place.
 */
function removeAbandoned(file: string) {
	const turn = `${file}.turn`;
	try {
		mkdirSync(turn);
	} catch {
		// another one is at it; a turn never lasts, so an old one was left by a crash
		const since = statSync(turn, { throwIfNoEntry: false })?.mtimeMs;
		if (since !== undefined && Date.now() - since > 5000)
			rmSync(turn, { recursive: true, force: true });
		pause();
		return;
	}
	const holder = readHolder(file);
	if (!holder || !isRunning(holder)) rmSync(file, { force: true });
	rmSync(turn, { recursive: true, force: true });
}

const pause = () =>
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);

/**
 * Takes a lock file for this process. Returns how to give it back, or the process that holds it. A lock
 * left by a process that is gone (a crash, a power cut) is taken over.
 */
export function takeLock(
	file: string,
): { release: () => void } | { heldBy: ProcessId } {
	const me = identify();
	if (!me) throw new Error("this process cannot read its own start time");
	mkdirSync(dirname(file), { recursive: true });
	for (let tries = 0; ; tries++) {
		try {
			const fd = openSync(file, "wx", 0o600);
			writeSync(fd, JSON.stringify(me));
			closeSync(fd);
			const release = () => {
				const holder = readHolder(file);
				if (holder?.pid === me.pid && holder.start === me.start)
					rmSync(file, { force: true });
			};
			return { release };
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
			const holder = readHolder(file);
			if (holder && isRunning(holder)) return { heldBy: holder };
			// just created and not written yet: give its owner a moment before calling it abandoned
			if (!holder && tries < 5) {
				pause();
				continue;
			}
			if (tries > 200) throw new Error(`${file} cannot be taken`);
			removeAbandoned(file);
		}
	}
}
