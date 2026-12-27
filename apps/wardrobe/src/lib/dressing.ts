import { storageKey } from "@lifewright/app/screen";
import { useSyncExternalStore } from "react";

/*
 * Someone can dress another person of the same copy: the fitting room then shows that person's rack, and the outfit is
 * theirs. Only the person's id is kept, on this device, so a reload stays with them; whether they still say yes comes
 * from the server (useDressingFor in ./data.tsx).
 */

const KEY = storageKey("dressing-for");

function read(): string | null {
	try {
		return typeof window === "undefined" ? null : localStorage.getItem(KEY);
	} catch {
		return null;
	}
}

let current: string | null = read();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};

/** The person dressed now, for code outside components; null for oneself. */
export const dressingForNow = () => current;

export function setDressingFor(id: string | null) {
	if (id === current) return;
	current = id;
	try {
		if (id) localStorage.setItem(KEY, id);
		else localStorage.removeItem(KEY);
	} catch {
		// private mode: it lasts for this page
	}
	for (const fn of listeners) fn();
}

/** The stored id, unchecked. */
export const useStoredDressingFor = () =>
	useSyncExternalStore(subscribe, dressingForNow, () => null);

/** A key suffix per person: "" for oneself. Drafts and chips are kept apart with it. */
export const personKey = (id: string | null) => (id ? `:for:${id}` : "");
