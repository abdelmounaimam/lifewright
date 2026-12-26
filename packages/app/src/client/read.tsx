// A read made inside a screen: what a sheet needs once it is open, the answer to a search. What a whole
// screen needs is read by its route.
//
//   const home = useRead(id, (id) => getHome({ data: id }), version);
//   return home.value ? <Home home={home.value} />
//     : home.error ? <ReadError error={home.error} onRetry={home.retry} />
//     : <SheetSkeleton />;

import { Button } from "@lifewright/ui/button";
import { RotateCcwIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { networkFailure } from "./reads";
import { endSessionIf } from "./states";

/**
 * Reads what `key` names, and again when `version` changes (the screen under the sheet did). `null` reads
 * nothing: what was read stays, so a sheet is not empty while it slides away. The answer for a key that
 * is not asked for any more is dropped.
 */
export function useRead<T, K extends string = string>(
	key: K | null,
	read: (key: K) => Promise<T>,
	version?: unknown,
): {
	value: T | undefined;
	loading: boolean;
	error: unknown;
	retry: () => void;
	/** puts what is known already in its place, until the read answers */
	set: (value: T) => void;
} {
	const [got, setGot] = useState<{
		key: K | null;
		value?: T;
		error?: unknown;
	}>({ key: null });
	const [turn, setTurn] = useState(0);
	const latest = useRef(read);
	latest.current = read;
	useEffect(() => {
		if (key === null) return;
		let asked = true;
		setGot((s) => (s.key === key ? { ...s, error: undefined } : { key }));
		latest.current(key).then(
			(value) => asked && setGot({ key, value }),
			(error: unknown) => {
				endSessionIf(error);
				// what was read before is still worth showing
				if (asked) setGot((s) => ({ ...s, key, error }));
			},
		);
		return () => {
			asked = false;
		};
		// `version` and `turn` ask again for the same key
	}, [key, turn, version]);
	const mine = key === null || got.key === key;
	const value = mine ? got.value : undefined;
	const error = key !== null && mine ? got.error : undefined;
	return {
		value,
		error,
		loading: key !== null && value === undefined && !error,
		retry: useCallback(() => setTurn((t) => t + 1), []),
		set: useCallback((value: T) => setGot({ key, value }), [key]),
	};
}

/** A read that failed: never "nothing was saved", nothing was written. */
export function readErrorText(e: unknown) {
	if (networkFailure(e))
		return "Offline, and this isn’t saved on this device yet. Try again once you’re connected.";
	const m = e instanceof Error ? e.message : "";
	return m && m.length < 160 && !/fetch|network|json|undefined/i.test(m)
		? m
		: "That didn’t load. Try again.";
}

/** In place of what a `useRead` could not bring, with a way to ask again. */
export function ReadError({
	error,
	onRetry,
	message,
}: {
	error: unknown;
	onRetry: () => void;
	/** instead of what the error says */
	message?: string;
}) {
	return (
		<div role="alert" className="flex flex-col items-start gap-3 py-2">
			<p className="text-body text-muted-foreground">
				{message ?? readErrorText(error)}
			</p>
			<Button variant="outline" onClick={onRetry}>
				<RotateCcwIcon data-icon="inline-start" />
				Try again
			</Button>
		</div>
	);
}
