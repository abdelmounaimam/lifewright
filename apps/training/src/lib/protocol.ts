// Wire protocol between /api/chat (NDJSON stream) and the client.

import type { UiBlock } from "./genui";
import { youtubeId } from "./youtube";

export type SourceMeta = {
	/** the text, as the knowledge of the app names it */
	id: string;
	/** video: one that can be shown in the app, at the second */
	kind: "video" | "article";
	title: string;
	/** 2024, 2024-05 or 2024-05-31; null when it is not known */
	date: string | null;
	/** empty for a text that has no address (a file of the person) */
	url: string;
	/** video, article, book, document, notes */
	type: string;
	author: string;
};

export type ToolName =
	// what the coach said, when the app holds it
	| "knowledge_overview"
	| "knowledge_search"
	| "knowledge_quote"
	| "knowledge_exercise"
	| "knowledge_text"
	// the app tools: the person's log, charts, questions and plans
	| "get_plan"
	| "query_log"
	| "show_lift_progress"
	| "show_body_weight"
	| "show_weekly_volume"
	| "show_sessions"
	| "show_summary"
	| "ask_questions"
	| "offer_exercises"
	| "propose_plan"
	| "revise_plan";

export type ChatEvent =
	| { type: "session"; sessionId: string; resumed: boolean }
	| { type: "thinking_start"; index: number }
	| { type: "thinking_delta"; index: number; text: string }
	| { type: "thinking_end"; index: number }
	// the n-th reasoning summary of the run (0-based), rewritten for the reader ('' hides it)
	| { type: "thought"; n: number; text: string }
	| { type: "text_delta"; text: string }
	| {
			type: "tool_start";
			id: string;
			name: ToolName;
			input: Record<string, unknown>;
	  }
	| {
			type: "tool_end";
			id: string;
			summary: string;
			sources: SourceMeta[];
			ms: number;
			error?: boolean;
			/** exact words read: the moment of the video they were said at */
			place?: string;
	  }
	| {
			type: "done";
			citations: Record<string, SourceMeta>;
			/** the final answer, when the server cut an unsourced line from what was streamed */
			text?: string;
			stats: { ms: number; costUsd: number; turns: number; tools: number };
			/** the answer came from the scripted test stand-in for the model (FAKE_LLM=1), not from a model */
			fake?: boolean;
	  }
	| { type: "error"; message: string; retryable: boolean }
	// a short title for a new conversation ("Protein on a cut"), sent once, early
	| { type: "title"; title: string }
	// a generative UI block made by an app tool (a chart, questions, a plan), after its tool_end
	| { type: "ui"; id: string; block: UiBlock };

/** The body of a 429 from /api/chat: when the user can send again (epoch ms). */
export type RateLimited = {
	error: string;
	code: "rate_limited";
	retryAt: number;
};

export type ChatRequest = {
	message: string;
	sessionId?: string | null;
	history?: { role: "user" | "assistant"; text: string }[];
	/** the person's plan and recent training log, built in the browser (data, not instructions) */
	context?: string;
	/** the whole logbook on this phone (workouts, weigh-ins, plans), for the app tools */
	book?: unknown;
	/** the person's local date, YYYY-MM-DD */
	today?: string;
	/** the last plan proposed in this conversation, so the coach can see what a new version changes */
	lastPlan?: unknown;
	/** each answered exercise choice card: what was offered and what was picked */
	choices?: unknown;
	/**
	 * the conversation and the answer's message ids: with them the run outlives the request (phone
	 * locked, signal lost), is stored for the app to fetch, and only Stop (/api/chat-run) aborts it
	 */
	threadId?: string;
	msgId?: string;
	/** the conversation's title, for the "Answer ready" notification */
	title?: string;
	/** the app was on screen when it sent the message */
	visible?: boolean;
};

// [[TEXT_ID@12:34]] or [[TEXT_ID]]. The player token, [[watch:TEXT_ID@12:34|caption]], is in watch.ts.
export const CITATION_RE =
	/\[\[([\p{L}\p{M}\p{N}_-]{1,140})(?:@(\d{1,3}:\d{2}(?::\d{2})?))?\]\]/gu;

/** mq: 320x180, for chips and cards. hq: 480x360 with black bars, for the inline player (cropped to 16:9). */
export function youtubeThumb(s: SourceMeta | string, size: "mq" | "hq" = "mq") {
	const id = typeof s === "string" ? s : youtubeId(s.url);
	return `https://i.ytimg.com/vi/${id ?? ""}/${size}default.jpg`;
}

/** Where a text lives, for a person: "example.com"; null for one that has no address. */
export function siteOf(s: SourceMeta) {
	try {
		return new URL(s.url).hostname.replace(/^www\./, "");
	} catch {
		return null;
	}
}

export function toSeconds(t: string) {
	const p = t.split(":").map(Number);
	return p.length === 2 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60 + p[2];
}

export function linkAt(s: SourceMeta, t?: string | null) {
	if (s.kind !== "video" || !t) return s.url;
	const url = new URL(s.url);
	url.searchParams.set("t", `${toSeconds(t)}s`);
	return url.href;
}
