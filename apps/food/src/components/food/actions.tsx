// What the food screens can do (useFood: the FoodService of the contract, src/lib/food-live.ts), and the
// reads made inside a sheet (useLoad). The writes go through the frame's useWrite: busy while it runs, a
// toast with Undo, the screens read again.

import { endSessionIf, networkFailure } from "@lifewright/app/screen";
import { useEffect, useRef, useState } from "react";

import type { FoodService } from "#/food/contract";
import { liveFood } from "#/lib/food-live";

export { errorText, useOffline, useWrite } from "@lifewright/app/screen";

export const useFood = (): FoodService => liveFood;

/** A message for a failed read (a list, a product): never "nothing was saved", nothing was written. */
export function readErrorText(e: unknown) {
	if (networkFailure(e))
		return "Offline, and this isn’t saved on this device yet. Try again once you’re connected.";
	const m = e instanceof Error ? e.message : "";
	return m && m.length < 160 && !/fetch|network|json|undefined/i.test(m)
		? m
		: "That didn’t load. Try again.";
}

/**
 * A read inside a sheet: the value, a loading flag, the error, and a retry. `key` null skips the
 * call (nothing to load yet). A newer key wins over an older answer still on its way.
 */
export function useLoad<T>(
	key: string | null,
	load: () => Promise<T>,
): {
	data: T | undefined;
	loading: boolean;
	error: unknown;
	retry: () => void;
	set: (v: T) => void;
} {
	const [state, setState] = useState<{
		key: string | null;
		data?: T;
		error?: unknown;
	}>({ key: null });
	const [tick, setTick] = useState(0);
	const loadRef = useRef(load);
	loadRef.current = load;
	// tick is the retry trigger
	useEffect(() => {
		if (key === null) return;
		let live = true;
		setState((s) => (s.key === key ? { ...s, error: undefined } : { key }));
		loadRef.current().then(
			(data) => live && setState({ key, data }),
			(error) => {
				endSessionIf(error);
				if (live) setState({ key, error });
			},
		);
		return () => {
			live = false;
		};
	}, [key, tick]);
	const mine = state.key === key;
	return {
		data: mine ? state.data : undefined,
		loading:
			key !== null && (!mine || (state.data === undefined && !state.error)),
		error: mine ? state.error : undefined,
		retry: () => setTick((t) => t + 1),
		set: (data: T) => setState({ key, data }),
	};
}
