// Answers that outlive their request. A run goes on when the phone locks or the signal drops: only Stop aborts it, or a
// newer message in the same conversation. The app keeps what happens in it, in the table of its own that `save` writes;
// this holds the runs in progress and the order of the writes.

import { loggable } from "@lifewright/platform/http";

export type Run<D> = D & {
	owner: string;
	conversation: string;
	/** lost: kept as running by a process that is gone */
	status: "running" | "done" | "error" | "stopped" | "lost";
	startedAt: number;
	controller: AbortController;
};

export function createRuns<D extends object>(o: {
	/** one registry per name and process, even when a bundler makes two copies of the module (dev) */
	name: string;
	/** writes the run in its row, whole */
	save: (run: Run<D>) => Promise<unknown>;
}) {
	const G = globalThis as typeof globalThis & {
		__runs?: Map<string, Map<string, unknown>>;
	};
	G.__runs ??= new Map();
	const runs = (G.__runs.get(o.name) ?? new Map()) as Map<string, Run<D>>;
	G.__runs.set(o.name, runs);
	const writes = new Map<string, Promise<unknown>>();
	const keyOf = (owner: string, conversation: string) =>
		`${owner}\u0000${conversation}`;

	/** One write at a time per conversation, in order: the end of a run never lands before its start. */
	function save(run: Run<D>) {
		const key = keyOf(run.owner, run.conversation);
		const next: Promise<unknown> = (writes.get(key) ?? Promise.resolve())
			.then(() => o.save(run))
			.catch((err: unknown) =>
				console.error(`[${o.name}] not kept`, loggable(err)),
			)
			.finally(() => {
				if (writes.get(key) === next) writes.delete(key);
			});
		writes.set(key, next);
		return next;
	}

	return {
		save,
		/** The run in progress in a conversation, or null. */
		live: (owner: string, conversation: string) =>
			runs.get(keyOf(owner, conversation)) ?? null,
		/** Resolves once what was being written for a conversation is in its row. */
		settled: async (owner: string, conversation: string) => {
			await writes.get(keyOf(owner, conversation));
		},
		/** A new run. One still going in the same conversation gives way: it is aborted. */
		begin(owner: string, conversation: string, data: D): Run<D> {
			const key = keyOf(owner, conversation);
			runs.get(key)?.controller.abort();
			const run: Run<D> = {
				...data,
				owner,
				conversation,
				status: "running",
				startedAt: Date.now(),
				controller: new AbortController(),
			};
			runs.set(key, run);
			// kept from the start: after a restart, the app learns that the answer was lost
			void save(run);
			return run;
		},
		/** The run is over and kept. False: a newer message took its place, and the row is the newer one's. */
		end(run: Run<D>, status: "done" | "error"): boolean {
			run.status = run.controller.signal.aborted ? "stopped" : status;
			const key = keyOf(run.owner, run.conversation);
			if (runs.get(key) !== run) return false;
			void save(run);
			// only the runs in progress are here; one that is over is read from its row
			runs.delete(key);
			return true;
		},
	};
}
