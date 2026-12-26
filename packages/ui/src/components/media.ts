import { useSyncExternalStore } from "react";

/** From 1024 px (Tailwind's `lg`): the desktop layout. False on the server and while hydrating. */
const DESKTOP = "(min-width: 64rem)";

export function useDesktop() {
	return useSyncExternalStore(
		(change) => {
			const m = window.matchMedia(DESKTOP);
			m.addEventListener("change", change);
			return () => m.removeEventListener("change", change);
		},
		() => window.matchMedia(DESKTOP).matches,
		() => false,
	);
}
