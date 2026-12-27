import { useRef } from "react";

/*
 * Confetti for the gold step: a canvas over the podium, square pieces (the brand has no round corners) in black, gold
 * and grey, thrown up from a point, falling with drag and a flip. About 1.6 s, then the canvas is cleared and nothing
 * runs. No library. Nothing at all with "reduce motion".
 */

const COLOURS = [
	"#000000",
	"#c9a227",
	"#e8c860",
	"#9a9a9a",
	"#000000",
	"#c9a227",
];

interface Piece {
	x: number;
	y: number;
	vx: number;
	vy: number;
	size: number;
	rot: number;
	vr: number;
	flip: number;
	vflip: number;
	colour: string;
}

export function useConfetti() {
	const canvas = useRef<HTMLCanvasElement | null>(null);
	const frame = useRef(0);

	/** Throws a burst from (x, y), in px relative to the canvas. */
	const burst = (x: number, y: number, count = 90) => {
		const el = canvas.current;
		if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
			return;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const w = el.clientWidth;
		const h = el.clientHeight;
		el.width = Math.round(w * dpr);
		el.height = Math.round(h * dpr);
		const ctx = el.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const pieces: Piece[] = Array.from({ length: count }, () => {
			const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
			const speed = 6 + Math.random() * 9;
			return {
				x,
				y,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				size: 5 + Math.random() * 6,
				rot: Math.random() * Math.PI,
				vr: (Math.random() - 0.5) * 0.4,
				flip: Math.random() * Math.PI,
				vflip: 0.1 + Math.random() * 0.2,
				colour: COLOURS[Math.floor(Math.random() * COLOURS.length)],
			};
		});
		cancelAnimationFrame(frame.current);
		const start = performance.now();
		let last = start;
		const tick = (t: number) => {
			const dt = Math.min(2, (t - last) / 16.67);
			last = t;
			ctx.clearRect(0, 0, w, h);
			const age = t - start;
			for (const p of pieces) {
				p.vx *= 0.985 ** dt;
				p.vy = p.vy * 0.985 ** dt + 0.32 * dt;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				p.rot += p.vr * dt;
				p.flip += p.vflip * dt;
				ctx.save();
				ctx.globalAlpha = Math.max(0, Math.min(1, (1700 - age) / 400));
				ctx.translate(p.x, p.y);
				ctx.rotate(p.rot);
				ctx.scale(1, Math.cos(p.flip));
				ctx.fillStyle = p.colour;
				ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
				ctx.restore();
			}
			if (age < 1700) frame.current = requestAnimationFrame(tick);
			else ctx.clearRect(0, 0, w, h);
		};
		frame.current = requestAnimationFrame(tick);
	};

	return { canvas, burst };
}
