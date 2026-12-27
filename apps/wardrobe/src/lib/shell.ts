import { pageScroller } from "@lifewright/ui/app-shell";
import { useMedia } from "@lifewright/ui/hooks";
import { createContext, useContext } from "react";

/** The page's scroll box, or null outside the frame and on a screen that scrolls its own boxes (a conversation). */
export const appScroller = (): HTMLElement | null => pageScroller();

/** Back to the top of the page, smoothly unless reduced motion is asked. */
export function scrollAppToTop() {
	const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	(appScroller() ?? window).scrollTo({
		top: 0,
		behavior: reduced ? "auto" : "smooth",
	});
}

/** Where the app's own overlays mount (the album, the envelope): over everything, the frame included. */
export const portalRoot = (): HTMLElement => document.body;

/** The frame's dock, where a page draws its bottom bar (components/dock.tsx). */
export const DockContext = createContext<HTMLElement | null>(null);
export const useDockSlot = () => useContext(DockContext);

/** The two-column layout. */
export const useIsDesktop = () => useMedia("(min-width: 1024px)");
/** A phone: the filters open as a drawer from the bottom. */
export const useIsPhone = () => useMedia("(max-width: 639.98px)");
