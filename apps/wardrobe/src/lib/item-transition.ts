import type { AnyRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

/*
 * The morph between a tile of the rack and the page of a piece (View Transitions API).
 *
 * Names: the photo and the text blocks carry fixed names (item-photo, item-brand, item-name, item-price,
 * item-colours), set by CSS only inside the element marked `data-morph` and only while <html data-vt="item"> is on.
 * One tile at most is marked (the one in this store), the page always is, and the two never share a DOM state, so
 * every name is unique when a snapshot is taken. A change of section or any other navigation clears data-vt first,
 * so it keeps the plain cross-fade of the page.
 *
 * Outfits (<html data-vt="outfit">) fade between the cards and the page of an outfit. Between two views of an outfit
 * (thumbnails, viewer), data-vt="outfit-view" cross-fades the photo in place.
 */

const isItemPath = (path: string) => path.startsWith("/piece/");
const isOutfitPage = (path: string) => /^\/outfits\/[^/]+$/.test(path);
const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The tile the page grows from and shrinks back into: its item, the colour shown and the photo on screen. */
export interface MorphTarget {
	id: string;
	colour: string | null;
	index: number;
}

let target: MorphTarget | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};

export const morphTarget = () => target;

/** Called on the tap, before navigating (inside flushSync), and by the page when its colour or photo changes. */
export function setMorphTarget(next: MorphTarget | null) {
	if (
		target?.id === next?.id &&
		target?.colour === next?.colour &&
		target?.index === next?.index
	)
		return;
	target = next;
	for (const fn of listeners) fn();
}

/** Whether this tile is the one the page morphs from or back into. */
export function useIsMorphTarget(id: string) {
	return useSyncExternalStore(
		subscribe,
		() => target?.id === id,
		() => false,
	);
}

/** The outfit view the page shows, or was tapped on a card: the card it belongs to carries the photo's name. */
let outfitTarget: string | null = null;
export const outfitMorphTarget = () => outfitTarget;

/** Called on the tap (inside flushSync, before navigating) and by the outfit page when its view changes. */
export function setOutfitMorphTarget(id: string | null) {
	if (outfitTarget === id) return;
	outfitTarget = id;
	for (const fn of listeners) fn();
}

/** The view of this card the outfit page grows from or shrinks back into, if any. */
export function useOutfitMorphView(ids: string[]) {
	return useSyncExternalStore(
		subscribe,
		() =>
			outfitTarget !== null && ids.includes(outfitTarget) ? outfitTarget : null,
		() => null,
	);
}

/** The path the last navigation came from: the fitting room restores its slot and filters when it was an item page. */
let lastFrom: string | null = null;
export const cameFromItem = () => lastFrom !== null && isItemPath(lastFrom);

/** The browser already animated this history step (iOS edge swipe back): a View Transition on top would play it twice. */
let uaAnimated = false;

/**
 * Decides, before each navigation, whether it is a tile ↔ page morph. Push navigations and Back/Forward go through
 * here alike: the router reads `shouldViewTransition` right after this event (Back/Forward never set it themselves).
 */
export function installItemTransitions(router: AnyRouter) {
	if (typeof window === "undefined") return;
	// Capture: runs before the router's own popstate listener on the window.
	window.addEventListener(
		"popstate",
		(e) => {
			uaAnimated = Boolean(
				(e as PopStateEvent & { hasUAVisualTransition?: boolean })
					.hasUAVisualTransition,
			);
		},
		{ capture: true },
	);
	router.subscribe(
		"onBeforeNavigate",
		({ fromLocation, toLocation, pathChanged }) => {
			const from = fromLocation?.pathname ?? null;
			const to = toLocation.pathname;
			lastFrom = from;
			const swiped = uaAnimated;
			uaAnimated = false;
			const item =
				pathChanged &&
				from !== null &&
				(isItemPath(from) || isItemPath(to)) &&
				!(isItemPath(from) && isItemPath(to));
			const outfit =
				pathChanged &&
				from !== null &&
				((from === "/outfits" && isOutfitPage(to)) ||
					(isOutfitPage(from) && to === "/outfits"));
			const view =
				pathChanged && from !== null && isOutfitPage(from) && isOutfitPage(to);
			const kind = item
				? "item"
				: outfit
					? "outfit"
					: view
						? "outfit-view"
						: null;
			const root = document.documentElement;
			if (!kind) {
				delete root.dataset.vt;
				return;
			}
			if (
				reducedMotion() ||
				swiped ||
				typeof document.startViewTransition !== "function"
			) {
				delete root.dataset.vt;
				router.shouldViewTransition = false;
				return;
			}
			root.dataset.vt = kind;
			router.shouldViewTransition = true;
		},
	);
}
