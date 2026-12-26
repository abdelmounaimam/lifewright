// Web Push, the parts the browser and the server share: what a notification says and where it leads.
// Pure, no imports: the service worker (public/sw.js) reads the same payload shape.

/** The JSON a push carries: the service worker shows it as is. */
export type PushPayload = {
	title: string;
	body: string;
	/** the page a tap opens (same origin, a path) */
	url: string;
	/** a new notification with the same tag replaces the old one */
	tag: string;
	/** alert again when it replaces one still on screen */
	renotify?: boolean;
	/** the open app says it itself (rest card and beep, answer on screen): the frame's service worker keeps
	 * the notification silent then */
	inApp?: boolean;
};

/**
 * The rest timer's label is either "Squat · set 2 of 3" (the same exercise next) or "Next: Bench
 * press" (the next exercise): both read as "Next: …" in a notification.
 */
export function restBody(label: string) {
	const l = label.trim().replace(/\s*·\s*/g, ", ");
	if (!l) return "Time for the next set.";
	return /^next:/i.test(l) ? l : `Next: ${l}`;
}

/** The tag of every "Rest over": a new one replaces the last, and the app closes them on return. */
export const REST_TAG = "rest";

export function restPayload(label: string, workoutId?: string): PushPayload {
	return {
		title: "Rest over",
		body: restBody(label),
		url: workoutId ? `/workout/${encodeURIComponent(workoutId)}` : "/",
		tag: REST_TAG,
		renotify: true,
		inApp: true,
	};
}

export function coachPayload(threadId: string, title: string): PushPayload {
	const t = title.replace(/\s+/g, " ").trim();
	return {
		title: "Answer ready",
		body: t
			? t.length > 90
				? `${t.slice(0, 89).trimEnd()}…`
				: t
			: "The coach answered.",
		url: `/coach/c/${encodeURIComponent(threadId)}`,
		tag: `coach-${threadId}`,
		renotify: true,
		inApp: true,
	};
}

/**
 * An answer finished: push only when nobody watched it end. The app said it went to the background
 * (visible false), or its stream was cut (phone locked, signal lost, page closed) and it never came back
 * on screen to follow the run (followed: it said it was visible again, and fetches the answer).
 */
export function shouldPushAnswer(run: {
	attached: boolean;
	visible: boolean;
	followed?: boolean;
}) {
	return !run.visible || (!run.attached && !run.followed);
}

/** The rest this phone wants notified (null: none), numbered in the order the phone changed it. */
export type RestWant = {
	seq: number;
	rest: { endsAt: number; label: string; workoutId?: string } | null;
};

/**
 * The request that tells the server about `want`, made at `now` (a retry is rebuilt each time: the time
 * left is counted then, so a rest that ended while offline is cancelled, never scheduled late).
 */
export function restRequest(want: RestWant, endpoint: string, now: number) {
	const r = want.rest;
	if (!r || r.endsAt - now < 1000)
		return { method: "DELETE" as const, body: { endpoint, seq: want.seq } };
	return {
		method: "PUT" as const,
		body: {
			endpoint,
			seq: want.seq,
			inMs: r.endsAt - now,
			label: r.label,
			workoutId: r.workoutId,
		},
	};
}

/** A thread or message id from the browser: short, plain characters only (it names a file). */
export const validId = (x: unknown): x is string =>
	typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
