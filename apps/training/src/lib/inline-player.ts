// One video plays at a time. The inline players of the answers (watch-embed.tsx) share this store: the
// key of the one that is playing, or null. Starting one stops the others; the docked player stops them
// all when it opens a video, and closes when an inline one starts (chat-app.tsx).

import { useSyncExternalStore } from "react";

let active: string | null = null;
const listeners = new Set<() => void>();

function set(key: string | null) {
	if (active === key) return;
	active = key;
	for (const l of listeners) l();
}

export const playInline = (key: string) => set(key);
/** Stops the inline player `key`, or whichever one is playing. */
export const stopInline = (key?: string) => {
	if (!key || active === key) set(null);
};

/** The key of the inline player that is playing, or null. */
export function useInlinePlaying() {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => active,
		() => null,
	);
}
