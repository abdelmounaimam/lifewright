import { useEffect, useRef } from "react";

import { isBeingMade, type Outfit } from "#/lib/contract";

const SIZE = 64;
/** The hanger of mark.svg, on its 32 by 32 grid. */
const HANGER =
	"M13 9a3 3 0 1 1 4.5 2.6c-.9.5-1.5 1.2-1.5 2.2v1L27 22.2a1 1 0 0 1-.6 1.8H5.6a1 1 0 0 1-.6-1.8L16 14.8";

/**
 * One frame of the tab icon: the hanger drawn up to `t` (0 to 1), then rubbed out from its start. `dot`: a picture is
 * ready. With `t` null the hanger is whole.
 */
function draw(ctx: CanvasRenderingContext2D, t: number | null, dot: boolean) {
	const hanger = new Path2D(HANGER);
	const dark = matchMedia("(prefers-color-scheme: dark)").matches;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, SIZE, SIZE);
	ctx.scale(SIZE / 32, SIZE / 32);
	ctx.strokeStyle = dark ? "#fff" : "#000";
	ctx.lineWidth = 2;
	ctx.setLineDash([]);
	if (t !== null) {
		// longer than the line itself, whatever its exact length
		const length = 80;
		ctx.setLineDash([length, length]);
		ctx.lineDashOffset = length * (1 - 2 * t);
	}
	ctx.stroke(hanger);
	ctx.setLineDash([]);
	if (dot) {
		ctx.fillStyle = "#000";
		ctx.fillRect(22, 0, 10, 10);
		ctx.fillStyle = "#fff";
		ctx.fillRect(23, 1, 8, 8);
	}
}

/**
 * Moves the icon of the browser's tab while a picture is being made: the hanger draws itself again and again, and a
 * mark shows once it is done if the tab is in the background. The rest of the time the icon is the app's own.
 */
export function useGeneratingFavicon(...lists: Outfit[][]) {
	const making = lists.some((list) => list.some(isBeingMade));
	const wasMaking = useRef(false);

	useEffect(() => {
		if (!making && !wasMaking.current) return;
		const canvas = document.createElement("canvas");
		canvas.width = SIZE;
		canvas.height = SIZE;
		// kept on the CPU: reading a GPU canvas back holds the page for several hundred ms in Chrome
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		const links = [
			...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]'),
		];
		if (!ctx || links.length === 0) return;
		const own = links.map((l) => ({ l, href: l.href, type: l.type }));
		const show = () => {
			const href = canvas.toDataURL("image/png");
			for (const l of links) {
				l.type = "image/png";
				l.href = href;
			}
		};
		const back = () => {
			for (const { l, href, type } of own) {
				l.type = type;
				l.href = href;
			}
		};

		if (making) {
			wasMaking.current = true;
			const start = performance.now();
			const frame = () => {
				draw(ctx, ((performance.now() - start) % 2400) / 2400, false);
				show();
			};
			frame();
			const timer = window.setInterval(frame, 150);
			return () => {
				window.clearInterval(timer);
				back();
			};
		}
		wasMaking.current = false;
		if (!document.hidden) return;
		draw(ctx, null, true);
		show();
		const seen = () => {
			if (!document.hidden) back();
		};
		document.addEventListener("visibilitychange", seen);
		return () => {
			document.removeEventListener("visibilitychange", seen);
			back();
		};
	}, [making]);
}
