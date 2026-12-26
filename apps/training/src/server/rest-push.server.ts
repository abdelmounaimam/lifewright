// The rest timer's notification: when a rest ends, the phone that started it is told, even locked. The
// timers are in memory and the schedule is kept in app_meta, so a restart arms again what is pending.
// Devices, keys and sending are the frame's (server.push); the account's switch is the kind "rest".

import { loggable } from "@lifewright/platform/http";

import { createScheduler, type Job, type Saved } from "#/lib/push-schedule";

import { server } from "./app.server";

/** The app_meta key of the rest schedule (the scheduler's Saved: pending jobs and request numbers). */
export const SCHEDULE_KEY = "push.rest_schedule";

// One instance per server process, kept on globalThis: the boot and the routes may be separate module
// copies (dev), and two schedulers would send twice.
type Global = {
	scheduler?: ReturnType<typeof makeScheduler>;
	/** the saved schedule is written only once it was read back (armScheduler) */
	restored?: boolean;
	arming?: Promise<number>;
	saving?: Promise<unknown>;
};
const G = globalThis as typeof globalThis & { __restPush?: Global };
G.__restPush ??= {};
const global = G.__restPush;

/** Each change of the schedule saved in order; the last one wins. */
function saveSchedule(s: Saved) {
	if (!global.restored) return;
	const write = () =>
		server.meta
			.setMeta(SCHEDULE_KEY, s)
			.catch((err: unknown) =>
				console.error("[push] schedule not saved", loggable(err)),
			);
	global.saving = (global.saving ?? Promise.resolve()).then(write, write);
}

/** The account wants to hear about rests: one switch for all its devices. */
export async function wantsRest(owner: string) {
	return (await server.notifications.choices(owner)).some(
		(c) => c.id === "rest" && c.on,
	);
}

async function send(job: Job) {
	if (!(await wantsRest(job.owner))) return;
	await server.push.pushTo(
		job.owner,
		(s) => s.endpoint === job.endpoint && s.prefs.on,
		job.payload,
		// a rest notification is worth nothing a few minutes late; a newer one replaces it in transit
		{ TTL: 120, urgency: "high", topic: "rest" },
	);
}

function makeScheduler() {
	return createScheduler<ReturnType<typeof setTimeout>>({
		now: Date.now,
		// unref: a server told to stop (a redeploy) exits instead of waiting to send; the next one arms
		// the job again from the saved schedule
		setTimer: (fn, ms) => setTimeout(fn, ms).unref(),
		clearTimer: (h) => clearTimeout(h),
		save: saveSchedule,
		fire: (job) => {
			send(job).catch((err: unknown) =>
				console.error("[push] rest not sent", loggable(err)),
			);
		},
	});
}

/**
 * The process's scheduler. Its saved jobs are armed again by armScheduler (at boot; started here too,
 * so a boot that could not reach the database tries again on the first rest).
 */
export function scheduler() {
	global.scheduler ??= makeScheduler();
	if (!global.restored)
		armScheduler().catch((err: unknown) =>
			console.error("[push] schedule not restored yet", loggable(err)),
		);
	return global.scheduler;
}

/**
 * The schedule saved by the previous process armed again, past rests dropped. A rest scheduled before
 * this finishes stays (restore never replaces a newer one). Once per process; a failure is tried again
 * on the next call.
 */
export function armScheduler(): Promise<number> {
	global.arming ??= (async () => {
		const saved = await server.meta.getMeta<Saved>(SCHEDULE_KEY);
		global.scheduler ??= makeScheduler();
		global.restored = true;
		const armed = global.scheduler.restore(saved);
		if (armed) console.log(`[push] ${armed} pending rest(s) armed again`);
		return armed;
	})();
	const p = global.arming;
	p.catch(() => {
		if (global.arming === p) global.arming = undefined;
	});
	return p;
}

/** For tests: wait until every change of the schedule is saved. */
export const scheduleSaved = () => global.saving ?? Promise.resolve();

/** One rest per device of a person: a Skip on one phone leaves the other's rest alone. */
export const restKey = (owner: string, endpoint: string) =>
	`rest:${JSON.stringify([owner, endpoint])}`;
