// Small hooks that a component and a screen both need.
//
//   useMedia("(min-width: 80rem)")   a media query as state; `useDesktop()` is the shell's `lg:`
//   useIsApple()                     which signs a keyboard hint shows
//   useLast(open)                    what was shown, while its sheet slides away
//   useContentHeight()               a box that grows and shrinks smoothly with its content

import { useCallback, useState, useSyncExternalStore } from "react";

/** A media query as state. False on the server and while hydrating, then the real answer. */
export function useMedia(query: string): boolean {
	const subscribe = useCallback(
		(change: () => void) => {
			const m = window.matchMedia(query);
			m.addEventListener("change", change);
			return () => m.removeEventListener("change", change);
		},
		[query],
	);
	return useSyncExternalStore(
		subscribe,
		() => window.matchMedia(query).matches,
		() => false,
	);
}

/** The desktop layout, from 1024 px (Tailwind's `lg`). */
export const useDesktop = () => useMedia("(min-width: 64rem)");

/** Apple keyboards show ⌘ and ⇧. False on the server and while hydrating, then the real answer. */
export const useIsApple = () =>
	useSyncExternalStore(
		noChange,
		() =>
			/Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent),
		() => false,
	);
const noChange = () => () => {};

/** The value, or the last one there was once it is null: a sheet keeps its content while it slides
 * away. */
export function useLast<T>(value: T | null): T | null {
	const [last, setLast] = useState(value);
	// kept during the render, so a sheet that closes is never empty for a frame
	if (value !== null && value !== last) setLast(value);
	return value ?? last;
}

/**
 * The height of a content, measured, so the box around it grows or shrinks smoothly whenever the
 * content does (`height: auto` cannot transition): `ref` goes on the content, `height` on the box, with
 * a height transition while `animate`. The first measure does not animate. While the height moves
 * (`resizing`) the box hides what overflows, so no scrollbar flashes on a desktop.
 */
export function useContentHeight() {
	const [height, setHeight] = useState<number | null>(null);
	const [animate, setAnimate] = useState(false);
	const [resizing, setResizing] = useState(false);
	const ref = useCallback((el: HTMLElement | null) => {
		if (!el) return;
		let last = -1;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let frame = 0;
		const ro = new ResizeObserver(() => {
			const h = el.offsetHeight;
			// a sub pixel change (a font settling) is not a resize worth freezing the scroll for
			if (Math.abs(h - last) < 1) return;
			const first = last < 0;
			last = h;
			setHeight(h);
			if (first) {
				frame = requestAnimationFrame(() => setAnimate(true));
				return;
			}
			setResizing(true);
			clearTimeout(timer);
			timer = setTimeout(() => setResizing(false), 320);
		});
		ro.observe(el);
		return () => {
			ro.disconnect();
			cancelAnimationFrame(frame);
			clearTimeout(timer);
			setHeight(null);
			setAnimate(false);
			setResizing(false);
		};
	}, []);
	return { ref, height, animate, resizing };
}
