import { useSyncExternalStore } from "react";

// ui-sdk renders popups in place unless given a container: a hover card inside a long text would inherit
// that text's typography. <body> as the container gives every popup the body's styles, and a place after
// the page in the accessibility tree. Null on the server and while hydrating, so the server HTML and the first client render agree.
const noSubscribe = () => () => {};

export function useBodyContainer(): HTMLElement | undefined {
	return (
		useSyncExternalStore(
			noSubscribe,
			() => document.body,
			() => null,
		) ?? undefined
	);
}

// the gap popups keep from the viewport edges, in px (ui-sdk's own default is 8)
export const COLLISION_PADDING = 5;
