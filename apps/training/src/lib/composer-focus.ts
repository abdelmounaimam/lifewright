// The Coach's focus hand-offs, kept free of the DOM so they can be tested.
//
// A tap that opens a chat asks for the composer's focus (on phones, the keyboard). The chat screen that
// owns the composer takes the request when it shows. A request is good for a few seconds only, and is
// dropped when the navigation lands elsewhere: a request nobody took never pops the keyboard later.

/** How long a focus request waits for its chat screen, in ms. */
export const FOCUS_TTL = 3000;

export type FocusRequests = {
	/** A tap asked for the composer. */
	request(): void;
	/** True once, for the chat screen that shows after a live request. */
	take(): boolean;
	/** The navigation went elsewhere, or the request timed out. */
	clear(): void;
	/** A live request is waiting. */
	pending(): boolean;
};

export function focusRequests(
	now: () => number = Date.now,
	ttl = FOCUS_TTL,
): FocusRequests {
	let at: number | null = null;
	const live = () => at !== null && now() - at <= ttl;
	return {
		request() {
			at = now();
		},
		take() {
			const ok = live();
			at = null;
			return ok;
		},
		clear() {
			at = null;
		},
		pending: live,
	};
}

/** A Coach screen (the home, a new chat, a conversation). */
export const isCoachPath = (path: string) =>
	path === "/coach" || path.startsWith("/coach/");

/** A screen that owns a composer: a new chat or a conversation. */
export const isChatPath = (path: string) =>
	path === "/coach/new" || /^\/coach\/c\/[^/]+$/.test(path);

/** The conversation a path shows, if any. */
export function threadOf(path: string): string | null {
	const m = /^\/coach\/c\/([^/]+)$/.exec(path);
	return m ? decodeURIComponent(m[1]) : null;
}

/** Coming back to the Coach home from a conversation: the conversation just left (its row takes focus). */
export function leftThread(prev: string | null, path: string): string | null {
	return path === "/coach" && prev ? threadOf(prev) : null;
}
