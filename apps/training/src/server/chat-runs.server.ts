// Coach answers that outlive their request. A run keeps going when the phone locks or the signal drops
// (only the Stop button, through /api/chat-run, aborts it): its events are kept, in memory while it
// runs and then in the table chat_runs (the latest run of each conversation), so the app fetches the
// answer it missed and folds it as if it had streamed. At the end, an "Answer ready" push goes to the
// person's devices if nobody watched the answer finish.

import { loggable } from "@lifewright/platform/http";
import { and, eq, lt } from "drizzle-orm";

import { chatRuns } from "#/db/schema";
import { appendEvent, type RunEvent, type RunSnapshot } from "#/lib/chat-fold";
import type { ChatEvent } from "#/lib/protocol";
import { coachPayload, shouldPushAnswer } from "#/lib/push";

import { server } from "./app.server";

// a stored answer the app never came back for is dropped after two weeks
const KEEP_MS = 14 * 24 * 3600 * 1000;
const STATUSES = ["running", "done", "error", "stopped"] as const;
type StoredStatus = (typeof STATUSES)[number];
const isStatus = (x: unknown): x is StoredStatus =>
	STATUSES.some((s) => s === x);

export type Run = {
	owner: string;
	threadId: string;
	msgId: string;
	title: string;
	events: RunEvent[];
	status: RunSnapshot["status"];
	startedAt: number;
	/** aborted by Stop only (and by a newer message in the same conversation) */
	controller: AbortController;
	/** the request's stream is still open */
	attached: boolean;
	/** what the app last said about itself (it starts visible: a message is sent from the screen) */
	visible: boolean;
	/** the app said it was on screen again after the start: it follows the run even if its stream died */
	followed?: boolean;
};

// on globalThis: one registry per process even if the routes are separate module copies (dev)
const G = globalThis as typeof globalThis & {
	__coachRuns?: Map<string, Run>;
};
G.__coachRuns ??= new Map<string, Run>();
const runs = G.__coachRuns;
const keyOf = (owner: string, threadId: string) => `${owner}\u0000${threadId}`;

/** The run as its row: kept whole (insert or replace), in the background. */
function write(run: Run) {
	const row = {
		owner: run.owner,
		threadId: run.threadId,
		msgId: run.msgId,
		title: run.title,
		status: run.status === "lost" ? "error" : run.status,
		events: run.events,
		startedAtMs: run.startedAt,
		endedAtMs: run.status !== "running" ? Date.now() : null,
		updatedAt: new Date(),
	};
	const save = async () => {
		const db = await server.getDb();
		await db
			.insert(chatRuns)
			.values(row)
			.onConflictDoUpdate({
				target: [chatRuns.owner, chatRuns.threadId],
				set: row,
			});
	};
	// one write at a time per conversation, in order: the run's end never lands before its start
	const key = keyOf(run.owner, run.threadId);
	const next = (writes.get(key) ?? Promise.resolve())
		.then(save)
		.catch((err: unknown) => console.error("[chat-runs]", loggable(err)));
	writes.set(key, next);
	return next;
}
const writes = new Map<string, Promise<unknown>>();

/** Answers the app never came back for, older than two weeks, go. */
export async function purgeRuns() {
	const db = await server.getDb();
	await db
		.delete(chatRuns)
		.where(lt(chatRuns.updatedAt, new Date(Date.now() - KEEP_MS)));
}

/** A new run for a message. A run still going in the same conversation is superseded (aborted). */
export function beginRun(input: {
	owner: string;
	threadId: string;
	msgId: string;
	title: string;
	visible: boolean;
}): Run {
	const key = keyOf(input.owner, input.threadId);
	const old = runs.get(key);
	if (old && old.status === "running") old.controller.abort();
	const run: Run = {
		...input,
		events: [],
		status: "running",
		startedAt: Date.now(),
		controller: new AbortController(),
		attached: true,
	};
	runs.set(key, run);
	// stored from the start: after a restart, the app learns the answer was lost (not "unknown")
	void write(run);
	return run;
}

export function recordEvent(run: Run, e: ChatEvent) {
	if (e.type === "title") run.title = e.title;
	if (e.type === "ui" && e.block.kind === "plan") run.title = e.block.plan.name;
	appendEvent(run.events, Date.now(), e);
}

/** The run is over: kept in the database, and pushed if nobody watched it end. */
export function endRun(run: Run) {
	const failed = run.events.some((x) => x.e.type === "error");
	const done = run.events.some((x) => x.e.type === "done");
	run.status = run.controller.signal.aborted
		? "stopped"
		: failed || !done
			? "error"
			: "done";
	const key = keyOf(run.owner, run.threadId);
	// a run superseded by a newer message leaves the conversation's row to the newer one
	if (runs.get(key) !== run) return;
	void write(run);
	// the registry keeps only runs in progress; a finished one is read from its row
	runs.delete(key);
	if (run.status === "done" && shouldPushAnswer(run))
		server
			.notify(run.owner, "coach", coachPayload(run.threadId, run.title), {
				urgent: true,
				keepMinutes: 24 * 60,
			})
			.catch((err: unknown) =>
				console.error("[chat-runs] answer not announced", loggable(err)),
			);
	console.log(
		`[chat-runs] ${run.threadId} ${run.status} (${run.attached ? "attached" : "detached"}${run.followed ? ", followed" : ""}, ${run.visible ? "visible" : "hidden"})`,
	);
}

export async function findRun(
	owner: string,
	threadId: string,
): Promise<RunSnapshot | null> {
	const live = runs.get(keyOf(owner, threadId));
	if (live)
		return { msgId: live.msgId, status: live.status, events: live.events };
	// a write of this conversation still on its way (the run just ended) lands first
	await writes.get(keyOf(owner, threadId));
	const db = await server.getDb();
	const [s] = await db
		.select()
		.from(chatRuns)
		.where(and(eq(chatRuns.owner, owner), eq(chatRuns.threadId, threadId)));
	if (!s || !isStatus(s.status) || !Array.isArray(s.events)) return null;
	const events: RunEvent[] = s.events;
	// written as running by a process that is gone (a restart or a redeploy mid answer)
	return {
		msgId: s.msgId,
		status: s.status === "running" ? "lost" : s.status,
		events,
	};
}

/** The live run of this message, for Stop and for the app's visibility. */
export function liveRun(owner: string, threadId: string, msgId: string) {
	const r = runs.get(keyOf(owner, threadId));
	return r && r.msgId === msgId ? r : null;
}
