// How the stream's events build an answer, pure: the live stream (chat.ts, with its typewriter on top)
// and an answer fetched after the fact (a run that kept going on the server while the phone was locked)
// fold the same events the same way, so a resumed answer is the one that would have streamed.

import type { UiItem } from "./genui";
import type { ChatEvent } from "./protocol";
import type { AssistantMsg, Step, Thread } from "./store";

/** One event of a run, with when the server saw it (epoch ms): steps keep their real durations. */
export type RunEvent = { at: number; e: ChatEvent };

/** What /api/chat-run answers for a thread: its latest run. */
export type RunSnapshot = {
	msgId: string;
	status: "running" | "done" | "error" | "stopped" | "lost";
	events: RunEvent[];
};

/** Add an event to a stored run, merging runs of text into one event (a stored answer stays small). */
export function appendEvent(list: RunEvent[], at: number, e: ChatEvent) {
	const last = list.at(-1);
	if (last && e.type === "text_delta" && last.e.type === "text_delta") {
		last.e = { type: "text_delta", text: last.e.text + e.text };
		last.at = at;
		return;
	}
	if (
		last &&
		e.type === "thinking_delta" &&
		last.e.type === "thinking_delta" &&
		last.e.index === e.index
	) {
		last.e = { ...last.e, text: last.e.text + e.text };
		last.at = at;
		return;
	}
	list.push({ at, e });
}

function lastIndex<T>(arr: T[], pred: (x: T) => boolean) {
	for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i;
	return -1;
}

/** One event applied to the answer. `now`: when it happened. Status is left to the caller. */
export function applyEvent(
	m: AssistantMsg,
	e: ChatEvent,
	now: number,
): AssistantMsg {
	switch (e.type) {
		case "text_delta":
			return { ...m, text: m.text + e.text };
		case "thinking_start":
			return {
				...m,
				steps: [
					...m.steps,
					{
						kind: "thinking",
						id: `th-${e.index}-${m.steps.length}`,
						text: "",
						status: "running",
						startedAt: now,
					},
				],
			};
		case "thinking_delta": {
			const i = lastIndex(
				m.steps,
				(s) => s.kind === "thinking" && s.status === "running",
			);
			if (i === -1) return m;
			const s = m.steps[i] as Extract<Step, { kind: "thinking" }>;
			const steps = [...m.steps];
			steps[i] = { ...s, text: s.text + e.text };
			return { ...m, steps };
		}
		case "thinking_end":
			return {
				...m,
				steps: m.steps.map((s) =>
					s.kind === "thinking" && s.status === "running"
						? { ...s, status: "done", ms: now - s.startedAt }
						: s,
				),
			};
		case "thought": {
			let k = -1;
			return {
				...m,
				steps: m.steps.map((s) =>
					s.kind === "thinking" && ++k === e.n ? { ...s, summary: e.text } : s,
				),
			};
		}
		case "tool_start": {
			// text written before a tool call is a progress note, not the answer
			const note = m.text.trim();
			const steps: Step[] = note
				? [
						...m.steps,
						{ kind: "note", id: `note-${m.steps.length}`, text: note },
					]
				: [...m.steps];
			steps.push({
				kind: "tool",
				id: e.id,
				name: e.name,
				input: e.input,
				status: "running",
				startedAt: now,
			});
			return { ...m, text: "", steps };
		}
		case "tool_end": {
			const sources = { ...m.sources };
			for (const s of e.sources) sources[s.id] = s;
			return {
				...m,
				sources,
				steps: m.steps.map((s) => {
					if (s.kind !== "tool" || s.id !== e.id) return s;
					// the server re-sends a transcript check at the end with the line the answer cites: a
					// quote the reader may already have read is kept (evidence never changes under them);
					// only a check that showed no line gets one
					const shown = s.status === "done" && /^“/.test(s.summary ?? "");
					return {
						...s,
						status: e.error ? "error" : "done",
						summary: shown ? s.summary : e.summary,
						sources: e.sources,
						...(e.place ? { place: e.place } : {}),
						ms: e.ms,
					};
				}),
			};
		}
		case "ui": {
			const item: UiItem = { id: e.id, block: e.block };
			return { ...m, ui: [...(m.ui ?? []).filter((u) => u.id !== e.id), item] };
		}
		case "done":
			return {
				...m,
				citations: e.citations,
				stats: e.stats,
				fake: e.fake,
				...(typeof e.text === "string" ? { text: e.text } : {}),
			};
		case "error":
			return { ...m, error: e.message, retryable: e.retryable };
		default:
			return m;
	}
}

/** What an event changes on the conversation itself (agent session, title). */
export function applyToThread(t: Thread, e: ChatEvent): Thread {
	if (e.type === "session") return { ...t, sessionId: e.sessionId };
	// a title the user typed is never replaced
	if (t.named === "user") return t;
	if (e.type === "title") return { ...t, title: e.title, named: "auto" };
	// a plan conversation is named after its plan, so two builds can be told apart
	if (e.type === "ui" && e.block.kind === "plan")
		return { ...t, title: e.block.plan.name, named: "auto" };
	return t;
}

/**
 * The answer a stored run makes, rebuilt from scratch on `m` (its id, versions and card answers stay).
 * `final`: the run is over, so a step still marked running ends with it.
 */
export function foldRun(
	m: AssistantMsg,
	events: RunEvent[],
	final: boolean,
): AssistantMsg {
	let out: AssistantMsg = {
		...m,
		text: "",
		steps: [],
		sources: {},
		citations: {},
		ui: undefined,
		stats: undefined,
		error: undefined,
		retryable: undefined,
	};
	for (const { at, e } of events) out = applyEvent(out, e, at);
	// what the person already did with a card shown before the cut (answers sent, plan applied)
	if (out.ui && m.ui?.length)
		out = {
			...out,
			ui: out.ui.map((u) => {
				const answer = m.ui?.find((x) => x.id === u.id)?.answer;
				return answer ? { ...u, answer } : u;
			}),
		};
	const end = events.at(-1)?.at;
	if (!final || end === undefined) return out;
	return {
		...out,
		// steps still running when the run ended are over
		steps: out.steps.map((s) =>
			s.kind === "note" || s.status !== "running"
				? s
				: { ...s, status: "done", ms: end - s.startedAt },
		),
	};
}
