// The push scheduler's logic, pure: timers, clock and disk come in as functions, so it is tested with a
// fake clock (push.test.ts). One job per key (the rest of one device of one person): a new one replaces it.
// `seq` orders the requests of one key as the phone made them: a late request (sent before a newer one,
// arrived after it on a bad signal) is refused, so a skipped rest never comes back.

import type { PushPayload } from "./push";

export type Job = {
	key: string;
	owner: string;
	/** the subscription to notify (the device that started the rest) */
	endpoint: string;
	/** when to send, epoch ms (server clock) */
	at: number;
	seq: number;
	payload: PushPayload;
};

export type Saved = { jobs: Job[]; seqs: Record<string, number> };

export type SchedulerDeps<H> = {
	now: () => number;
	setTimer: (fn: () => void, ms: number) => H;
	clearTimer: (h: H) => void;
	save: (s: Saved) => void;
	fire: (job: Job) => void;
};

export type ScheduleResult = "scheduled" | "stale" | "expired";

/** The last request numbers kept: one per device that ever had a rest, the oldest go first. */
export const MAX_SEQS = 500;

export function createScheduler<H>(deps: SchedulerDeps<H>) {
	const jobs = new Map<string, { job: Job; timer: H }>();
	const seqs = new Map<string, number>();
	// the newest last: a key seen again moves to the end, the first ones go past MAX_SEQS
	const setSeq = (key: string, seq: number) => {
		seqs.delete(key);
		seqs.set(key, seq);
		for (const k of seqs.keys()) {
			if (seqs.size <= MAX_SEQS) break;
			if (!jobs.has(k)) seqs.delete(k);
		}
	};

	const snapshot = (): Saved => ({
		jobs: [...jobs.values()].map((j) => j.job),
		seqs: Object.fromEntries(seqs),
	});
	const persist = () => deps.save(snapshot());

	function drop(key: string) {
		const cur = jobs.get(key);
		if (!cur) return false;
		deps.clearTimer(cur.timer);
		jobs.delete(key);
		return true;
	}

	function arm(job: Job) {
		const timer = deps.setTimer(
			() => {
				// only the job this timer was armed for (a replaced one has its own timer)
				if (jobs.get(job.key)?.job !== job) return;
				jobs.delete(job.key);
				persist();
				deps.fire(job);
			},
			Math.max(0, job.at - deps.now()),
		);
		jobs.set(job.key, { job, timer });
	}

	/** A request older than the last one seen for its key (equal is a retry of the same: accepted). */
	const isStale = (key: string, seq: number) => seq < (seqs.get(key) ?? -1);

	return {
		schedule(job: Job): ScheduleResult {
			if (isStale(job.key, job.seq)) return "stale";
			setSeq(job.key, job.seq);
			drop(job.key);
			// already over: nothing to send, and whatever was pending for this key is replaced by nothing
			if (job.at <= deps.now()) {
				persist();
				return "expired";
			}
			arm(job);
			persist();
			return "scheduled";
		},
		/** Cancel the key's job. False when the request is older than the last one (ignored). */
		cancel(key: string, seq: number) {
			if (isStale(key, seq)) return false;
			setSeq(key, seq);
			drop(key);
			persist();
			return true;
		},
		/** The device is gone (unsubscribed, signed out): its job and its numbering with it. */
		forget(key: string) {
			const had = drop(key);
			if (!seqs.delete(key) && !had) return false;
			persist();
			return true;
		},
		/** After a restart: jobs still in the future are armed again, past ones are dropped. */
		restore(saved: Saved | null) {
			for (const [k, v] of Object.entries(saved?.seqs ?? {}))
				if (typeof v === "number") setSeq(k, Math.max(v, seqs.get(k) ?? -1));
			let armed = 0;
			for (const job of saved?.jobs ?? []) {
				if (!job || typeof job.at !== "number" || job.at <= deps.now())
					continue;
				if (jobs.has(job.key) || isStale(job.key, job.seq)) continue;
				arm(job);
				armed++;
			}
			persist();
			return armed;
		},
		pending: () => [...jobs.values()].map((j) => j.job),
	};
}
