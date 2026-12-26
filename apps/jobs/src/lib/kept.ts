// What was typed and not saved yet, kept while the page is open: going to the next text and back loses
// nothing.

import { useState } from "react";

const typed = new Map<string, unknown>();

export function useKept<T>(key: string, start: T) {
	const [value, set] = useState<T>(() =>
		typed.has(key) ? (typed.get(key) as T) : start,
	);
	const change = (next: T) => {
		typed.set(key, next);
		set(next);
	};
	const forget = (next: T = start) => {
		typed.delete(key);
		set(next);
	};
	return [value, change, forget] as const;
}
