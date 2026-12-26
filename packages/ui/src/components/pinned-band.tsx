// The band a screen's tabs are pinned in (screen-tabs.tsx, nav-tabs.tsx): full width, right under the
// sticky page header. Once pinned it takes the header's veil, so what scrolls under disappears into the
// page colour instead of showing through the tabs' translucent track. The header then ends flat
// (shell.css, [data-tabs-pinned]), so the two read as one. At rest nothing is drawn.

import * as React from "react";

import { cn } from "../lib/utils";

/** True while the sticky band is held at its `top`, with content scrolled under it. */
function usePinned(band: React.RefObject<HTMLDivElement | null>) {
	const [pinned, setPinned] = React.useState(false);
	React.useEffect(() => {
		const el = band.current;
		if (!el) return;
		let frame = 0;
		const measure = () => {
			frame = 0;
			// the shell's scrolling box (app-shell.tsx), or the document outside the shell
			const box = el.closest("#page-scroll");
			const edge = box?.getBoundingClientRect().top ?? 0;
			const scrolled = (box ?? document.documentElement).scrollTop;
			const { top, height } = el.getBoundingClientRect();
			setPinned(
				// no height: hidden (tabs that give way to a grid on a desktop)
				height > 0 &&
					scrolled > 0 &&
					top - edge <= Number.parseFloat(getComputedStyle(el).top) + 0.5,
			);
		};
		const queue = () => {
			frame ||= requestAnimationFrame(measure);
		};
		measure();
		// captured: the box that scrolls is an ancestor, and scroll events do not bubble
		document.addEventListener("scroll", queue, {
			capture: true,
			passive: true,
		});
		window.addEventListener("resize", queue);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("scroll", queue, { capture: true });
			window.removeEventListener("resize", queue);
		};
	}, [band]);
	return pinned;
}

export function PinnedBand({
	className,
	children,
}: {
	className?: string;
	children: React.ReactNode;
}) {
	const band = React.useRef<HTMLDivElement>(null);
	const pinned = usePinned(band);
	return (
		<div
			ref={band}
			data-tabs-pinned={pinned || undefined}
			data-under={pinned || undefined}
			// top: the header's height (the safe area, 4 rem and its hairline; 5 rem from 1024 px).
			// pb-1 and -mb-1: 4px of page colour under the tabs without moving anything
			className={cn(
				"veil sticky top-[calc(env(safe-area-inset-top)+4rem+1px)] z-30 -mx-[var(--gutter)] -mb-1 px-[var(--gutter)] pb-1 lg:top-[calc(5rem+1px)]",
				className,
			)}
			// inline: .veil sets its own fade after the utilities. Short, to spare what is pinned below
			style={{ "--veil-fade": "14px" } as React.CSSProperties}
		>
			{children}
		</div>
	);
}
