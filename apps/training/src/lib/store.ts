// Threads live in the browser (localStorage). The server keeps only the agent session to resume.

import { storageKey } from "@lifewright/app/identity";
import { useSyncExternalStore } from "react";

import { deviceOwner, onDeviceOwner, ownerKey } from "./device-owner";
import type { UiAnswer, UiItem } from "./genui";
import type { SourceMeta, ToolName } from "./protocol";

export type ToolStep = {
	kind: "tool";
	id: string;
	name: ToolName;
	input: Record<string, unknown>;
	status: "running" | "done" | "error";
	summary?: string;
	sources?: SourceMeta[];
	/** exact words read: the moment of the video they were said at */
	place?: string;
	ms?: number;
	startedAt: number;
};
export type ThinkingStep = {
	kind: "thinking";
	id: string;
	text: string;
	status: "running" | "done";
	startedAt: number;
	ms?: number;
	/** the summary rewritten for the reader once the block ended ('' when nothing in it is worth showing) */
	summary?: string;
};
export type NoteStep = { kind: "note"; id: string; text: string };
export type Step = ToolStep | ThinkingStep | NoteStep;

export type UserMsg = { id: string; role: "user"; text: string; at: number };
export type AssistantMsg = {
	id: string;
	role: "assistant";
	text: string;
	steps: Step[];
	sources: Record<string, SourceMeta>;
	citations: Record<string, SourceMeta>;
	// 'interrupted': the page was reloaded or closed while the answer was streaming
	status: "streaming" | "done" | "error" | "stopped" | "interrupted";
	error?: string;
	retryable?: boolean;
	/** a rate-limited request: when the user can send again (epoch ms) */
	retryAt?: number;
	startedAt: number;
	endedAt?: number;
	stats?: { ms: number; costUsd: number; turns: number; tools: number };
	/** written by the scripted test stand-in, not by the model */
	fake?: boolean;
	/** generative UI blocks (charts, questions, plans), in the order the tools made them */
	ui?: UiItem[];
	// earlier attempts at this answer (oldest first), kept by Regenerate so nothing is lost
	previous?: AssistantMsg[];
	/** the version picked with "< 1/2 >" (an index into [...previous, this]); unset shows the newest */
	activeVersion?: number;
};
export type Msg = UserMsg | AssistantMsg;
export type Thread = {
	id: string;
	/** the full title (the first question until a short one is generated); truncated by CSS only */
	title: string;
	/** 'auto': a generated short title; 'user': renamed by hand (never replaced) */
	named?: "auto" | "user";
	createdAt: number;
	updatedAt: number;
	sessionId: string | null;
	messages: Msg[];
};

// One list per owner (the access label signed in, see device-owner.ts): `${KEY}:<label>`.
const KEY = storageKey("threads:v1");
type State = { threads: Thread[]; hydrated: boolean; owner: string | null };
let state: State = { threads: [], hydrated: false, owner: null };
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
// the list waiting to be saved, with its owner: an owner change saves it first, under its own key
let pending: { owner: string | null; threads: Thread[] } | null = null;

function emit() {
	for (const l of listeners) l();
}
const threadsKey = (owner: string | null) =>
	owner ? ownerKey(KEY, owner) : null;
function flushSave() {
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = null;
	const p = pending;
	pending = null;
	const key = p && threadsKey(p.owner);
	if (!p || !key) return;
	try {
		localStorage.setItem(key, JSON.stringify(p.threads.slice(0, 100)));
	} catch {
		// storage full or blocked: keep working in memory
	}
}
function persist() {
	if (typeof window === "undefined") return;
	pending = { owner: state.owner, threads: state.threads };
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(flushSave, 250);
}

function readList(key: string): Thread[] | null {
	try {
		const raw = localStorage.getItem(key);
		if (raw == null) return null;
		const list = JSON.parse(raw) as Thread[];
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}

/** The owner's conversations; none for nobody. */
function loadThreads(owner: string | null): Thread[] {
	let threads: Thread[] = [];
	try {
		threads = owner ? (readList(ownerKey(KEY, owner)) ?? []) : [];
		// a reload interrupts any stream: mark leftovers as interrupted (not stopped: the user did not stop
		// them). The answer may have finished on the server: chat.ts fetches it (resumeMissed), and gives a
		// regenerate the server never got its previous answer back.
		for (const t of threads) {
			for (const m of t.messages)
				if (m.role === "assistant" && m.status === "streaming") {
					m.status = "interrupted";
					m.endedAt =
						m.endedAt ??
						Math.max(
							m.startedAt,
							...m.steps.map((s) =>
								"startedAt" in s ? s.startedAt + (s.ms ?? 0) : 0,
							),
						);
					for (const s of m.steps)
						if (s.kind !== "note" && s.status === "running") s.status = "done";
				}
		}
	} catch {
		threads = [];
	}
	return threads;
}

export function hydrate() {
	if (state.hydrated || typeof window === "undefined") return;
	const owner = deviceOwner();
	state = { threads: loadThreads(owner), hydrated: true, owner };
	onDeviceOwner((next) => {
		if (next === state.owner) return;
		// the list on screen is saved under its owner, then the new owner's own list replaces it
		flushSave();
		deleted.clear();
		drafts = null;
		state = { threads: loadThreads(next), hydrated: true, owner: next };
		emit();
	});
	emit();
}

export function useThreads() {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => state,
		() => state,
	);
}

export const threadIds = () => state.threads.map((t) => t.id);

export function getThread(id: string) {
	return state.threads.find((t) => t.id === id);
}

export function uid() {
	return typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

export function createThread(firstMessage: string): Thread {
	const t: Thread = {
		id: uid().slice(0, 12),
		title: titleFrom(firstMessage),
		createdAt: Date.now(),
		updatedAt: Date.now(),
		sessionId: null,
		messages: [],
	};
	state = { ...state, threads: [t, ...state.threads] };
	emit();
	persist();
	return t;
}

function titleFrom(text: string) {
	return text.replace(/\s+/g, " ").trim().slice(0, 200);
}

export function updateThread(id: string, fn: (t: Thread) => Thread) {
	state = {
		...state,
		threads: state.threads.map((t) => (t.id === id ? fn(t) : t)),
	};
	emit();
	persist();
}

export function updateMessage(
	threadId: string,
	msgId: string,
	fn: (m: AssistantMsg) => AssistantMsg,
) {
	updateThread(threadId, (t) => ({
		...t,
		updatedAt: Date.now(),
		messages: t.messages.map((m) =>
			m.id === msgId && m.role === "assistant" ? fn(m) : m,
		),
	}));
}

// Ids deleted in this session: their URL then leads to a new chat without the "not saved here" notice.
const deleted = new Set<string>();
export const wasDeleted = (id: string) => deleted.has(id);

export function deleteThread(id: string) {
	const index = state.threads.findIndex((t) => t.id === id);
	if (index === -1) return null;
	deleted.add(id);
	const thread = state.threads[index];
	state = { ...state, threads: state.threads.filter((t) => t.id !== id) };
	emit();
	persist();
	return { thread, index };
}

export function restoreThread(thread: Thread, index: number) {
	if (state.threads.some((t) => t.id === thread.id)) return;
	deleted.delete(thread.id);
	const threads = [...state.threads];
	threads.splice(Math.min(index, threads.length), 0, thread);
	state = { ...state, threads };
	emit();
	persist();
}

// Unsent drafts, per conversation ('new' for the welcome screen). Kept in this browser, like threads,
// so a reload does not lose a half-written question.
// One map per owner, like threads: `${DRAFTS_KEY}:<label>`.
const DRAFTS_KEY = storageKey("drafts:v1");
let drafts: Map<string, string> | null = null;
let draftsOwner: string | null = null;
let draftTimer: ReturnType<typeof setTimeout> | null = null;
function loadDrafts() {
	if (drafts) return drafts;
	drafts = new Map();
	if (typeof window === "undefined") return drafts;
	draftsOwner = deviceOwner();
	try {
		const own = draftsOwner
			? localStorage.getItem(ownerKey(DRAFTS_KEY, draftsOwner))
			: null;
		const parsed = JSON.parse(own ?? "{}") as Record<string, string>;
		for (const [k, v] of Object.entries(parsed))
			if (typeof v === "string" && v) drafts.set(k, v);
	} catch {
		// blocked storage: drafts stay in memory
	}
	return drafts;
}
export const getDraft = (key: string) => loadDrafts().get(key) ?? "";
export function setDraft(key: string, text: string) {
	const d = loadDrafts();
	if ((d.get(key) ?? "") === text) return;
	if (text) d.set(key, text);
	else d.delete(key);
	if (typeof window === "undefined") return;
	if (draftTimer) clearTimeout(draftTimer);
	const owner = draftsOwner;
	draftTimer = setTimeout(() => {
		// written for the owner they were typed by, and only while that owner is still here
		if (!owner || drafts !== d) return;
		try {
			localStorage.setItem(
				ownerKey(DRAFTS_KEY, owner),
				JSON.stringify(Object.fromEntries([...d].slice(-50))),
			);
		} catch {
			// storage full or blocked
		}
	}, 400);
}

export function renameThread(id: string, title: string) {
	updateThread(id, (t) =>
		title.trim() ? { ...t, title: title.trim(), named: "user" } : t,
	);
}

/** Record what the person did with an interactive block (answers sent, plan applied). */
export function answerUi(
	threadId: string,
	msgId: string,
	itemId: string,
	answer: UiAnswer,
) {
	updateMessage(threadId, msgId, (m) => ({
		...m,
		ui: m.ui?.map((u) => (u.id === itemId ? { ...u, answer } : u)),
	}));
}
