// What the server does for the money on its own, a pass every 10 minutes (the frame's background jobs).
// Nothing lives in memory between passes: each one reads the database to decide what is due, so a restart
// or a redeploy simply picks up where things stand. Two instances are safe: the sync takes a lease per
// owner, and every push or close is claimed by inserting a row first (notify.server.ts).
//
// For each person, each pass:
//   sync      when no run started in the last 6 hours (4 a day: the PSD2 budget of unattended access)
//   after it  close finished months, push urgent nudges
//   review    "month ready" push within 3 days after payday
//   weekly    check-in push, the last day of their week, between 19:00 and 22:00 where they are

import type { Job, JobContext } from "@lifewright/app/server";

import type { tables } from "#/db/schema";
import { engine } from "#/finance/engine";

import { providerKindFor } from "./bank.server";
import { afterSync, invalidateSnapshot } from "./core.server";
import {
	maybeMonthlyReview,
	maybeWeeklyCheckin,
	type NotifyDeps,
	pruneJobs,
} from "./notify.server";
import { loadSnapshot } from "./snapshot.server";
import { lastRun, runSync } from "./sync.server";

type Context = JobContext<typeof tables>;

export const SYNC_EVERY_MS = 6 * 3600_000;

export type TickDeps = Pick<NotifyDeps, "engine"> &
	Context & { now?: () => Date };

/** One pass over everyone. Returns what it did, for the log and the tests. */
export async function tick(o: TickDeps) {
	const now = o.now?.() ?? new Date();
	const deps: NotifyDeps = { engine: o.engine, send: o.notify };
	const report: Record<string, string[]> = {};
	for (const owner of o.owners()) {
		const did: string[] = [];
		report[owner] = did;
		try {
			const me = await o.as(owner);
			const bank = (await providerKindFor(me)) !== "none";
			const last = await lastRun(me);
			if (!bank) {
				// nothing to fetch, and an alert still tells what the pay leaves
				await afterSync(me, { ...deps, now: () => now });
			} else if (
				!last ||
				now.getTime() - last.startedAt.getTime() >= SYNC_EVERY_MS
			) {
				const r = await runSync(me, { mode: "unattended", now });
				did.push(r.ok ? `sync +${r.added}` : `sync ${r.code}`);
				if (r.ok) await afterSync(me, { ...deps, now: () => now });
			}
			invalidateSnapshot(owner);
			const s = await loadSnapshot(me, { now });
			if (await maybeMonthlyReview(me, s, deps)) did.push("review push");
			if (await maybeWeeklyCheckin(me, s, deps, now)) did.push("weekly push");
			await pruneJobs(me);
		} catch (err) {
			console.error(`[scheduler] ${owner}`, err);
			did.push("error");
		}
	}
	return report;
}

export const bankSync: Job<Context> = {
	name: "bank sync",
	everyMinutes: 10,
	run: async (context) => {
		const report = await tick({ ...context, engine });
		const lines = Object.entries(report)
			.filter(([, did]) => did.length)
			.map(([owner, did]) => `${owner}: ${did.join(", ")}`);
		if (lines.length) console.log(`[scheduler] ${lines.join(" | ")}`);
	},
};
