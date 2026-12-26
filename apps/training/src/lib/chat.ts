// Streaming client: posts to /api/chat and folds NDJSON events into the thread store.
// Runs are per thread: several conversations can answer at the same time.

import { toast } from "@lifewright/ui/sonner";
import { useSyncExternalStore } from "react";

import { coachContext } from "#/gym/context";
import {
	bookOwner,
	getBook,
	getDisplayBook,
	syncNow,
	today,
} from "#/gym/store";

import {
	applyEvent,
	applyToThread,
	foldRun,
	type RunSnapshot,
} from "./chat-fold";
import { onDeviceOwner, OWNER_HEADER, ownerHeader } from "./device-owner";
import type { UiItem } from "./genui";
import type { ChatEvent, RateLimited } from "./protocol";
import {
	type AssistantMsg,
	getThread,
	hydrate,
	type Thread,
	threadIds,
	uid,
	updateMessage,
	updateThread,
} from "./store";

export type Running = {
	threadId: string;
	msgId: string;
	controller: AbortController;
	stopping: boolean;
	/** drops the text not yet revealed by the typewriter, so Stop takes effect at once */
	discard?: () => void;
};
const runs = new Map<string, Running>();
// immutable snapshot for useSyncExternalStore
let snapshot: ReadonlyMap<string, Running> = new Map();
const listeners = new Set<() => void>();
const emit = () => {
	snapshot = new Map(runs);
	for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
	listeners.add(l);
	return () => {
		listeners.delete(l);
	};
};
const EMPTY: ReadonlyMap<string, Running> = new Map();

// Another person on this device now: the answers streaming here were the previous person's. Their
// streams are let go on this device only (the server keeps each run for its owner, who finds it on
// return), and the message limit shown was theirs.
if (typeof window !== "undefined")
	onDeviceOwner(() => {
		for (const r of runs.values()) {
			r.discard?.();
			r.controller.abort();
		}
		runs.clear();
		emit();
		setRetryAt(0);
	});

/** Every run in progress, keyed by thread id. */
export function useRuns() {
	return useSyncExternalStore(
		subscribe,
		() => snapshot,
		() => EMPTY,
	);
}

/** The run of one thread, if it is answering. */
export function useRunning(threadId: string | undefined) {
	const all = useRuns();
	return threadId ? all.get(threadId) : undefined;
}

// The hourly message limit: until this time (epoch ms), sending would only fail again.
let retryAt = 0;
const limitListeners = new Set<() => void>();
function setRetryAt(at: number) {
	retryAt = at;
	for (const l of limitListeners) l();
	const wait = at - Date.now();
	if (wait > 0)
		setTimeout(
			() => setRetryAt(retryAt > Date.now() ? retryAt : 0),
			Math.min(wait + 250, 2 ** 31 - 1),
		);
}
/** When the user can send again, or null when nothing holds them back. */
export function useRetryAt() {
	const at = useSyncExternalStore(
		(l) => {
			limitListeners.add(l);
			return () => limitListeners.delete(l);
		},
		() => retryAt,
		() => 0,
	);
	return at > Date.now() ? at : null;
}

export type AuthError = { kind: "auth" };
let onAuthLost: (() => void) | null = null;
export function setAuthLostHandler(fn: () => void) {
	onAuthLost = fn;
}

/** A UI block in words, for the history of a fresh agent session (it never saw the card). */
function uiAsText(u: UiItem) {
	const b = u.block;
	switch (b.kind) {
		case "questions":
			return `[Asked with options: ${b.questions.map((q) => `${q.label} (${q.options.map((o) => o.label).join(" / ")})`).join("; ")}]`;
		case "exercise_choice":
			return `[Offered exercises: ${b.groups.map((g) => `${g.label}: ${g.options.map((o) => o.name).join(" / ")}`).join("; ")}]`;
		case "plan":
			return `[Proposed plan "${b.plan.name}": ${b.plan.days.map((d) => `${d.name}: ${d.exercises.map((e) => `${e.name} ${e.sets}x${e.repMin}-${e.repMax}`).join(", ")}`).join(" | ")}]${u.answer?.kind === "applied" ? " [The person is now using this plan]" : ""}`;
		default:
			return `[Showed: ${b.title}]`;
	}
}

/** The exercise choice cards answered in this conversation: offered and picked names. */
function choicesOf(threadId: string) {
	const out: { offered: string[]; picked: string[] }[] = [];
	for (const m of getThread(threadId)?.messages ?? [])
		if (m.role === "assistant")
			for (const u of m.ui ?? [])
				if (u.block.kind === "exercise_choice" && u.answer?.kind === "picks")
					for (const g of u.block.groups)
						out.push({
							offered: g.options.map((o) => o.name),
							picked: u.answer.values[g.id] ?? [],
						});
	return out;
}

/** The last plan the coach proposed in this conversation. */
function lastPlanOf(threadId: string) {
	const t = getThread(threadId);
	let newest: { plan: unknown; at: number } | null = null;
	let applied: { plan: unknown; at: number } | null = null;
	for (const m of t?.messages ?? [])
		if (m.role === "assistant")
			for (const u of m.ui ?? []) {
				if (u.block.kind !== "plan") continue;
				newest = { plan: u.block.plan, at: m.startedAt };
				if (
					u.answer?.kind === "applied" &&
					getBook().settings.planId === u.answer.planId
				)
					applied = { plan: u.block.plan, at: u.answer.at };
			}
	// a version chosen after the newest one was proposed is the one the person works from
	return applied && newest && applied.at > newest.at
		? applied.plan
		: newest?.plan;
}

function historyOf(t: Thread) {
	return t.messages
		.filter(
			(m) =>
				m.role === "user" || (m.role === "assistant" && m.status === "done"),
		)
		.slice(-8)
		.map((m) => ({
			role: m.role,
			text: [
				m.text.replace(/\[\[[^\]]+\]\]/g, ""),
				...(m.role === "assistant" ? (m.ui ?? []).map(uiAsText) : []),
			].join("\n"),
		}));
}

export async function send(threadId: string, text: string) {
	if (runs.has(threadId)) return;
	const t = getThread(threadId);
	if (!t) return;
	const history = historyOf(t);
	const userMsg = { id: uid(), role: "user" as const, text, at: Date.now() };
	const msg: AssistantMsg = {
		id: uid(),
		role: "assistant",
		text: "",
		steps: [],
		sources: {},
		citations: {},
		status: "streaming",
		startedAt: Date.now(),
	};
	updateThread(threadId, (th) => ({
		...th,
		updatedAt: Date.now(),
		messages: [...th.messages, userMsg, msg],
	}));
	await stream(threadId, msg.id, {
		message: text,
		sessionId: t.sessionId,
		history,
	});
}

export async function regenerate(threadId: string) {
	if (runs.has(threadId)) return;
	const t = getThread(threadId);
	if (!t) return;
	const lastUser = [...t.messages].reverse().find((m) => m.role === "user");
	if (!lastUser) return;
	const idx = t.messages.lastIndexOf(lastUser);
	const kept = t.messages.slice(0, idx);
	// Keep earlier attempts that produced an answer, so Regenerate never destroys one.
	const old = t.messages
		.slice(idx + 1)
		.find((m): m is AssistantMsg => m.role === "assistant");
	const previous = [...(old?.previous ?? [])];
	if (old?.text.trim()) previous.push({ ...old, previous: undefined });
	const msg: AssistantMsg = {
		id: uid(),
		role: "assistant",
		text: "",
		steps: [],
		sources: {},
		citations: {},
		status: "streaming",
		startedAt: Date.now(),
		previous: previous.length ? previous : undefined,
	};
	// a fresh agent session: the old one already contains the answer being replaced
	updateThread(threadId, (th) => ({
		...th,
		sessionId: null,
		messages: [...kept, lastUser, msg],
	}));
	const history = historyOf({ ...t, messages: kept });
	await stream(threadId, msg.id, {
		message: lastUser.text,
		sessionId: null,
		history,
	});
}

/**
 * Edit a question already sent: the turns after it are dropped and the edited question runs again in a
 * fresh agent session (the old one holds the replaced turns), with the earlier turns as history.
 */
export async function editAndResend(
	threadId: string,
	userMsgId: string,
	text: string,
) {
	if (runs.has(threadId) || !text.trim()) return;
	const t = getThread(threadId);
	if (!t) return;
	const idx = t.messages.findIndex(
		(m) => m.id === userMsgId && m.role === "user",
	);
	if (idx === -1) return;
	const kept = t.messages.slice(0, idx);
	const userMsg = {
		id: uid(),
		role: "user" as const,
		text: text.trim(),
		at: Date.now(),
	};
	const msg: AssistantMsg = {
		id: uid(),
		role: "assistant",
		text: "",
		steps: [],
		sources: {},
		citations: {},
		status: "streaming",
		startedAt: Date.now(),
	};
	updateThread(threadId, (th) => ({
		...th,
		sessionId: null,
		updatedAt: Date.now(),
		messages: [...kept, userMsg, msg],
	}));
	const history = historyOf({ ...t, messages: kept });
	await stream(threadId, msg.id, {
		message: userMsg.text,
		sessionId: null,
		history,
	});
}

export function stop(threadId: string) {
	const run = runs.get(threadId);
	if (!run || run.stopping) return;
	run.stopping = true;
	emit();
	run.discard?.();
	run.controller.abort();
	// the run outlives its request: only this stops it on the server
	void fetch("/api/chat-run", {
		method: "DELETE",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ threadId, msgId: run.msgId }),
		keepalive: true,
	}).catch(() => {});
}

const reducedMotion = () =>
	typeof window !== "undefined" &&
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

async function stream(
	threadId: string,
	msgId: string,
	body: {
		message: string;
		sessionId: string | null;
		history: { role: string; text: string }[];
	},
) {
	const controller = new AbortController();
	const run: Running = { threadId, msgId, controller, stopping: false };
	runs.set(threadId, run);
	emit();
	watchPresence();
	let dropped = false;

	// Text deltas are revealed by a small typewriter, once per frame: one store update per frame, not
	// per token. Deltas often arrive in bursts (the whole answer within a second); revealing a share of
	// the backlog each frame keeps the answer visibly streaming without lagging far behind.
	let pendingText = "";
	let frame = 0;
	let drained: (() => void) | null = null;
	const flush = (all = false) => {
		frame = 0;
		if (!pendingText) return;
		const n =
			all || reducedMotion()
				? pendingText.length
				: Math.max(4, Math.ceil(pendingText.length / 36));
		// never split a citation token: reveal up to its end
		let cut = Math.min(n, pendingText.length);
		const open = pendingText.lastIndexOf("[[", cut);
		if (open !== -1 && pendingText.indexOf("]]", open) >= cut) {
			const close = pendingText.indexOf("]]", open);
			cut = close === -1 ? pendingText.length : close + 2;
		}
		const add = pendingText.slice(0, cut);
		pendingText = pendingText.slice(cut);
		updateMessage(threadId, msgId, (m) => ({ ...m, text: m.text + add }));
		if (pendingText) frame = requestAnimationFrame(() => flush());
		else if (drained) {
			drained();
			drained = null;
		}
	};
	const flushAll = () => {
		if (frame) cancelAnimationFrame(frame);
		flush(true);
	};
	const queueText = (s: string) => {
		pendingText += s;
		if (!frame) frame = requestAnimationFrame(() => flush());
	};
	// Wait for the typewriter to catch up (bounded), then the answer can be marked done.
	const drain = () =>
		new Promise<void>((resolve) => {
			if (!pendingText) return resolve();
			drained = resolve;
			setTimeout(() => {
				flushAll();
				resolve();
			}, 2500);
		});
	// Stop while the typewriter is still revealing a finished answer: keep what is on screen, end now.
	run.discard = () => {
		if (frame) cancelAnimationFrame(frame);
		frame = 0;
		pendingText = "";
		drained?.();
		drained = null;
	};
	const finish = (
		status: AssistantMsg["status"],
		extra: Partial<AssistantMsg> = {},
	) => {
		flushAll();
		updateMessage(threadId, msgId, (m) => {
			// A regenerate stopped before writing anything gives the previous answer back.
			if (status === "stopped" && !m.text.trim() && m.previous?.length) {
				const prev = m.previous[m.previous.length - 1];
				const rest = m.previous.slice(0, -1);
				toast("Regeneration stopped", {
					id: `regen-stopped-${threadId}`,
					description: "The previous answer is kept.",
					action: {
						label: "Regenerate again",
						onClick: () => void regenerate(threadId),
					},
				});
				return { ...prev, id: m.id, previous: rest.length ? rest : undefined };
			}
			return {
				...m,
				...extra,
				status,
				endedAt: Date.now(),
				steps: m.steps.map((s) =>
					s.kind === "note" || s.status !== "running"
						? s
						: { ...s, status: "done", ms: Date.now() - s.startedAt },
				),
			};
		});
	};

	try {
		const owner = bookOwner();
		const res = await fetch("/api/chat", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				// whose logbook rides along: the server refuses it for anyone else
				...(owner ? { [OWNER_HEADER]: ownerHeader(owner) } : {}),
			},
			// the person's own plan and recent logs ride along with each message, as data for the coach
			// and the whole logbook, which the coach's tools read, chart and plan from
			body: JSON.stringify({
				...body,
				// with these the run outlives this request (see /api/chat-run)
				threadId,
				msgId,
				title: getThread(threadId)?.title,
				visible: document.visibilityState === "visible",
				// the context shows the body weight the screens show (the food app's when it comes from there); the
				// logbook sent is the stored one, the server reads the weight's source itself
				context: coachContext(getDisplayBook()),
				book: getBook(),
				today: today(),
				lastPlan: lastPlanOf(threadId),
				choices: choicesOf(threadId),
			}),
			signal: controller.signal,
		});
		if (!res.ok || !res.body) {
			const err = (await res.json().catch(() => ({}))) as Partial<RateLimited>;
			if (res.status === 401) onAuthLost?.();
			if (
				res.status === 429 &&
				err.code === "rate_limited" &&
				typeof err.retryAt === "number"
			) {
				setRetryAt(err.retryAt);
				finish("error", {
					error: err.error ?? "Message limit reached.",
					retryable: true,
					retryAt: err.retryAt,
				});
				return;
			}
			finish("error", {
				error: err.error ?? `The server answered ${res.status}.`,
				retryable: res.status !== 401 && res.status !== 413,
			});
			return;
		}
		const reader = res.body.getReader();
		const dec = new TextDecoder();
		let buf = "";
		let gotDone = false;
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buf += dec.decode(value, { stream: true });
			let nl = buf.indexOf("\n");
			while (nl !== -1) {
				const line = buf.slice(0, nl).trim();
				buf = buf.slice(nl + 1);
				nl = buf.indexOf("\n");
				if (!line) continue;
				let e: ChatEvent;
				try {
					e = JSON.parse(line) as ChatEvent;
				} catch {
					continue;
				}
				switch (e.type) {
					case "text_delta":
						queueText(e.text);
						break;
					case "done":
						gotDone = true;
						updateMessage(threadId, msgId, (m) =>
							applyEvent(m, { ...e, text: undefined }, Date.now()),
						);
						// the coach read the server's copy too: bring the phone in line (plan choice, sets)
						syncNow();
						await drain();
						if (typeof e.text === "string") {
							const text = e.text;
							updateMessage(threadId, msgId, (m) => ({ ...m, text }));
						}
						break;
					case "error":
						finish("error", { error: e.message, retryable: e.retryable });
						return;
					default:
						// Text written before a tool call is a progress note, not the answer (the server holds a short
						// one back until the call, so it lands here without showing in the answer slot first).
						if (e.type === "tool_start") flushAll();
						if (e.type === "session" || e.type === "title" || e.type === "ui")
							updateThread(threadId, (th) => applyToThread(th, e));
						if (e.type !== "session" && e.type !== "title")
							updateMessage(threadId, msgId, (m) =>
								applyEvent(m, e, Date.now()),
							);
				}
			}
		}
		if (controller.signal.aborted) finish("stopped");
		else if (gotDone) finish("done");
		else {
			// the stream was cut (phone locked, signal lost): the answer goes on on the server, fetch it
			finish("interrupted", { error: DROPPED, retryable: true });
			dropped = true;
		}
	} catch {
		if (controller.signal.aborted) finish("stopped");
		else {
			finish("interrupted", { error: DROPPED, retryable: true });
			dropped = true;
		}
	} finally {
		if (frame) cancelAnimationFrame(frame);
		runs.delete(threadId);
		emit();
		if (dropped) void resumeRun(threadId, msgId);
	}
}

// ---- answers that kept going without the app ----
// A run outlives its request (see /api/chat-run): when the stream is cut (phone locked, signal lost) or
// the page reloads mid answer, the answer is fetched from the server and folded as if it had streamed.
// While the server is still writing it, it is polled, and shows as streaming (Stop works).

const DROPPED = "The connection dropped before the answer finished.";
// answers the server does not have (never reached it, or older than this feature): not asked again
const unknown = new Set<string>();
const POLL_MS = 1500;
const POLL_MAX_MS = 10 * 60 * 1000;

const sleep = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		const t = setTimeout(resolve, ms);
		signal.addEventListener(
			"abort",
			() => {
				clearTimeout(t);
				resolve();
			},
			{ once: true },
		);
	});

/** The server has no answer for this message: leave it interrupted (a regenerate gives the previous back). */
function settleMissing(threadId: string, msgId: string) {
	unknown.add(msgId);
	updateMessage(threadId, msgId, (m) => {
		if (!m.text.trim() && m.previous?.length) {
			const prev = m.previous[m.previous.length - 1];
			const rest = m.previous.slice(0, -1);
			return { ...prev, id: m.id, previous: rest.length ? rest : undefined };
		}
		return m.status === "streaming"
			? { ...m, status: "interrupted", endedAt: Date.now() }
			: m;
	});
}

async function resumeRun(threadId: string, msgId: string) {
	if (runs.has(threadId) || unknown.has(msgId)) return;
	const controller = new AbortController();
	runs.set(threadId, { threadId, msgId, controller, stopping: false });
	emit();
	watchPresence();
	const started = Date.now();
	let first = true;
	try {
		for (;;) {
			let res: Response;
			try {
				res = await fetch(
					`/api/chat-run?thread=${encodeURIComponent(threadId)}`,
					{
						cache: "no-store",
						signal: controller.signal,
					},
				);
			} catch {
				if (controller.signal.aborted) break;
				// offline: it stays interrupted, and is fetched again when the signal or the app comes back
				updateMessage(threadId, msgId, (m) =>
					m.status === "streaming"
						? { ...m, status: "interrupted", error: DROPPED, retryable: true }
						: m,
				);
				return;
			}
			if (res.status === 401) {
				onAuthLost?.();
				return;
			}
			if (res.status === 404) return settleMissing(threadId, msgId);
			if (!res.ok) return;
			const snap = (await res.json()) as RunSnapshot;
			if (snap.msgId !== msgId) return settleMissing(threadId, msgId);
			if (controller.signal.aborted) break;
			const over = snap.status !== "running";
			// the server learns that the app follows this answer (no notification if it ends on screen)
			if (!over && first)
				tellPresence(threadId, msgId, document.visibilityState === "visible");
			first = false;
			for (const { e } of snap.events)
				if (
					e.type === "session" ||
					e.type === "title" ||
					(e.type === "ui" && e.block.kind === "plan")
				)
					updateThread(threadId, (th) => applyToThread(th, e));
			updateMessage(threadId, msgId, (m) => {
				const folded = foldRun(m, snap.events, over);
				if (!over)
					return { ...folded, status: "streaming", endedAt: undefined };
				const end = snap.events.at(-1)?.at ?? Date.now();
				if (snap.status === "done")
					return { ...folded, status: "done", endedAt: end };
				if (snap.status === "stopped")
					return { ...folded, status: "stopped", endedAt: end };
				return {
					...folded,
					status: "error",
					endedAt: end,
					error:
						snap.status === "lost"
							? "The server restarted before this answer finished."
							: (folded.error ?? "Something went wrong on our side."),
					retryable: true,
				};
			});
			if (over) {
				if (snap.status === "done") syncNow();
				return;
			}
			if (Date.now() - started > POLL_MAX_MS) {
				updateMessage(threadId, msgId, (m) => ({
					...m,
					status: "interrupted",
					error: DROPPED,
					retryable: true,
				}));
				return;
			}
			await sleep(POLL_MS, controller.signal);
			if (controller.signal.aborted) break;
		}
		// Stop while polling: keep what is on screen
		updateMessage(threadId, msgId, (m) => ({
			...m,
			status: "stopped",
			endedAt: Date.now(),
		}));
	} finally {
		runs.delete(threadId);
		emit();
	}
}

/**
 * Fetch every answer cut before its end (the last message of a conversation, left interrupted by a
 * dropped stream or a reload). Called when the app opens, comes back to the screen or gets its signal
 * back, and when a conversation opens.
 */
export function resumeMissed() {
	if (typeof window === "undefined") return;
	hydrate();
	watchPresence();
	for (const t of threadsToResume()) void resumeRun(t.threadId, t.msgId);
}

function threadsToResume() {
	const out: { threadId: string; msgId: string }[] = [];
	for (const id of threadIds()) {
		const last = getThread(id)?.messages.at(-1);
		if (
			last?.role === "assistant" &&
			last.status === "interrupted" &&
			!runs.has(id) &&
			!unknown.has(last.id)
		)
			out.push({ threadId: id, msgId: last.id });
	}
	return out;
}

function tellPresence(threadId: string, msgId: string, visible: boolean) {
	void fetch("/api/chat-run", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ threadId, msgId, visible }),
		keepalive: true,
	}).catch(() => {});
}

// The app tells the server when it leaves the screen or comes back, for each answer in progress: an
// answer that ends while the app is hidden gets a notification (see /api/chat-run).
let watching = false;
function watchPresence() {
	if (watching || typeof document === "undefined") return;
	watching = true;
	const tell = (visible: boolean) => {
		for (const r of runs.values()) tellPresence(r.threadId, r.msgId, visible);
	};
	document.addEventListener("visibilitychange", () => {
		const visible = document.visibilityState === "visible";
		tell(visible);
		if (visible) resumeMissed();
	});
	window.addEventListener("pagehide", () => tell(false));
	window.addEventListener("online", () => resumeMissed());
}
