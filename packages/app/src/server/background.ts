// Work the server does on its own: reminders, a purge of old rows. One timer per job, never two runs of
// the same job at once; an error is logged and the next run goes ahead. SCHEDULER=off turns all of it off
// (a second instance that must stay quiet, a debugging session).

import { loggable } from "@lifewright/platform/http";

export type Job<Context> = {
	/** for the log */
	name: string;
	everyMinutes: number;
	run: (context: Context) => Promise<unknown>;
};

/** the first run waits for the server to settle: an instance that is replaced at once does nothing */
const FIRST_RUN_MS = 20_000;
const DATABASE_RETRY_MS = 60_000;

export function startBackground<Context>(o: {
	jobs: readonly Job<Context>[];
	context: Context;
	/** resolves once the database is up and migrated */
	ready: () => Promise<unknown>;
	firstRunMs?: number;
}): () => void {
	const timers = new Set<ReturnType<typeof setTimeout>>();
	const later = (ms: number, f: () => void) => {
		const t = setTimeout(() => {
			timers.delete(t);
			f();
		}, ms);
		t.unref?.();
		timers.add(t);
	};

	const loop = async (job: Job<Context>) => {
		try {
			await job.run(o.context);
		} catch (err) {
			console.error(`[background] ${job.name} failed`, loggable(err));
		}
		if (!stopped) later(job.everyMinutes * 60_000, () => void loop(job));
	};
	let stopped = false;
	const start = () =>
		o.ready().then(
			() => {
				if (stopped) return;
				for (const job of o.jobs)
					later(o.firstRunMs ?? FIRST_RUN_MS, () => void loop(job));
				console.log(`[background] ${o.jobs.map((j) => j.name).join(", ")}`);
			},
			() => {
				if (!stopped) later(DATABASE_RETRY_MS, () => void start());
			},
		);
	if (o.jobs.length) void start();
	return () => {
		stopped = true;
		for (const t of timers) clearTimeout(t);
		timers.clear();
	};
}
