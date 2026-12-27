import { useHydrated } from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";

/**
 * A state that starts from what this device kept. The server knows nothing of it, so a page that it rendered starts on
 * `none` like the server did, and takes the kept one before the first paint of the browser's own render.
 */
export function useKept<T>(read: () => T, none: T) {
	const hydrated = useHydrated();
	const state = useState<T>(() => (hydrated ? read() : none));
	const [, set] = state;
	useLayoutEffect(() => {
		if (!hydrated) set(read());
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- once, on the first render
	}, []);
	return state;
}
