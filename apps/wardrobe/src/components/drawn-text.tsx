import { cn } from "@lifewright/ui/utils";
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type ElementType,
} from "react";

/*
 * Text that draws itself as if by a pen: each letter's outline is traced, letter after letter, then fills in, and the
 * real text takes its place. Set in Bodoni Moda (the display face, `wordmark` class), any size, any line breaks.
 *
 * The browser lays the text out as usual (transparent while it draws, so the size is reserved from the start and
 * screen readers read it); each letter's position is read from that layout, and its shape comes from
 * drawn-glyphs.json, the outlines of the letters of Bodoni Moda (the OFL font of the package), loaded only when a DrawnText
 * mounts. Reduced motion shows the text at once; a font or a character the table lacks falls back to a fade.
 */

type Table = { upm: number; weight: number; glyphs: Record<string, string> };
type Glyph = { x: number; y: number; d: string; contours: string[] };
type Layout = { text: string; scale: number; glyphs: Glyph[] };
type Phase = "pending" | "drawing" | "fade" | "done";

let table: Promise<Table> | null = null;
/** Starts loading the outlines, for a screen that will show a DrawnText next. */
export function preloadDrawnText() {
	table ??= import("./drawn-glyphs.json").then(
		(m) => m.default as Table,
		(error: unknown) => {
			table = null; // a later screen tries again
			throw error;
		},
	);
	return table;
}

const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Past this, the page shows the text with a plain fade rather than keep it blank.
const LOAD_BUDGET = 1500;

export function DrawnText({
	text,
	as: Tag = "span",
	className,
	delay = 0,
	stroke = 1.2,
	duration,
	onDrawn,
}: {
	text: string;
	as?: ElementType;
	className?: string;
	/** Before the first stroke, in ms (to let the screen settle). */
	delay?: number;
	/** Pen width at screen scale, in px. */
	stroke?: number;
	/** The whole drawing in ms, when it must be quicker than the usual 1.6 to 2.4 s. */
	duration?: number;
	/** Called once when the drawing is over (at once with reduced motion or the fallback), to bring in what follows. */
	onDrawn?: () => void;
}) {
	const content = text.normalize("NFC");
	const root = useRef<HTMLElement>(null);
	const textRef = useRef<HTMLSpanElement>(null);
	const probe = useRef<HTMLSpanElement>(null);
	const svg = useRef<SVGSVGElement>(null);
	const [phase, setPhase] = useState<Phase>(() =>
		reducedMotion() ? "done" : "pending",
	);
	const [layout, setLayout] = useState<Layout | null>(null);
	const callback = useRef(onDrawn);
	const fired = useRef(false);
	useEffect(() => {
		callback.current = onDrawn;
	});
	const drawn = useRef(() => {
		if (fired.current) return;
		fired.current = true;
		callback.current?.();
	});

	// Outlines and font in, the letters are measured where the browser put them.
	useEffect(() => {
		if (phase !== "pending") return;
		let settled = false;
		const settle = (next: Layout | null) => {
			if (settled) return;
			settled = true;
			if (next) {
				setLayout(next);
				setPhase("drawing");
			} else setPhase("fade");
		};
		const budget = window.setTimeout(() => settle(null), LOAD_BUDGET);
		Promise.all([preloadDrawnText(), fontLoaded(root.current!, content)])
			.then(([t, ok]) =>
				settle(
					ok
						? measure(root.current!, textRef.current!, probe.current!, t)
						: null,
				),
			)
			.catch(() => settle(null));
		return () => {
			settled = true;
			window.clearTimeout(budget);
		};
	}, [phase, content]);

	useEffect(() => {
		if (phase === "done" || phase === "fade") drawn.current();
	}, [phase]);

	// New text while it draws: the outlines no longer match, the text simply shows.
	useEffect(() => {
		if (layout && layout.text !== content) setPhase("done");
	}, [layout, content]);

	// The pen: each contour's stroke runs out along its length, then the letter fills and the stroke fades.
	useLayoutEffect(() => {
		if (phase !== "drawing" || !layout || !svg.current) return;
		const letters = [
			...svg.current.querySelectorAll<SVGGElement>("g[data-glyph]"),
		];
		const lengths = letters.map((g) =>
			[...g.querySelectorAll<SVGPathElement>("path[data-pen]")].map((p) =>
				p.getTotalLength(),
			),
		);
		const plan = schedule(
			lengths.map((ls) => ls.reduce((a, b) => a + b, 0)),
			delay,
			duration,
		);
		const animations: Animation[] = [];
		letters.forEach((g, i) => {
			const { start, draw, fill } = plan.letters[i];
			g.querySelectorAll<SVGPathElement>("path[data-pen]").forEach((p, j) => {
				const len = lengths[i][j];
				p.style.strokeDasharray = `${len} ${len}`;
				const lag = Math.min(j, 2) * draw * 0.12;
				animations.push(
					p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], {
						duration: draw - lag,
						delay: start + lag,
						easing: "cubic-bezier(0.45, 0.05, 0.3, 1)",
						fill: "both",
					}),
				);
			});
			animations.push(
				g.animate(
					[
						{ fillOpacity: 0, strokeOpacity: 1 },
						{ fillOpacity: 0.6, strokeOpacity: 1, offset: 0.4 },
						{ fillOpacity: 1, strokeOpacity: 0 },
					],
					{
						duration: fill.duration,
						delay: fill.start,
						easing: "ease-out",
						fill: "both",
					},
				),
			);
		});
		const after = window.setTimeout(() => drawn.current(), plan.strokesEnd);
		const end = window.setTimeout(() => setPhase("done"), plan.total);
		// A new width moves the letters: the text simply shows as it is.
		let width = root.current!.offsetWidth;
		const resize = new ResizeObserver(() => {
			if (root.current && root.current.offsetWidth !== width) setPhase("done");
			width = root.current?.offsetWidth ?? width;
		});
		resize.observe(root.current!);
		return () => {
			window.clearTimeout(after);
			window.clearTimeout(end);
			resize.disconnect();
			animations.forEach((a) => a.cancel());
		};
	}, [phase, layout, delay, duration]);

	return (
		<Tag ref={root} className={cn("relative", className)}>
			<span ref={probe} aria-hidden className="inline-block align-baseline" />
			<span
				ref={textRef}
				className={cn(phase === "fade" && "drawn-text-fade")}
				style={
					phase === "done" || phase === "fade" ? undefined : { opacity: 0 }
				}
			>
				{content}
			</span>
			{phase === "drawing" && layout && (
				<svg
					ref={svg}
					aria-hidden
					className="pointer-events-none absolute inset-0 size-full overflow-visible"
				>
					{layout.glyphs.map((g, i) => (
						<g
							key={i}
							data-glyph
							transform={`translate(${g.x} ${g.y}) scale(${layout.scale})`}
							fill="currentColor"
							fillOpacity={0}
							stroke="currentColor"
							strokeWidth={stroke / layout.scale}
							strokeLinejoin="round"
							strokeLinecap="round"
						>
							{/* The ink: one path, so the counters stay open. The pen: one stroke per contour. */}
							<path d={g.d} stroke="none" />
							{g.contours.map((d, j) => (
								<path key={j} data-pen d={d} fill="none" />
							))}
						</g>
					))}
				</svg>
			)}
		</Tag>
	);
}

/** True once the element's own font is in, and it is the face and weight the outlines were taken from. */
async function fontLoaded(el: HTMLElement, text: string) {
	const cs = getComputedStyle(el);
	const faces = await document.fonts.load(
		`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
		text,
	);
	return (
		faces.some((f) =>
			f.family.replace(/["']/g, "").startsWith("Bodoni Moda"),
		) && cs.fontStyle === "normal"
	);
}

/**
 * Where the browser drew each letter: its pen position from a one-character range, its baseline from the probe (an
 * empty inline block sits on the first line's baseline). Null when a letter has no outline in the table.
 */
function measure(
	el: HTMLElement,
	textEl: HTMLSpanElement,
	probeEl: HTMLSpanElement,
	t: Table,
): Layout | null {
	const cs = getComputedStyle(el);
	if (Number(cs.fontWeight) !== t.weight || cs.direction !== "ltr") return null;
	const node = textEl.firstChild;
	if (!(node instanceof Text)) return null;
	const upper = cs.textTransform === "uppercase";
	const box = el.getBoundingClientRect();
	const range = document.createRange();
	const glyphs: Glyph[] = [];
	let at = 0;
	let baseline: number | null = null;
	for (const ch of node.data) {
		range.setStart(node, at);
		range.setEnd(node, (at += ch.length));
		if (/\s/.test(ch)) continue;
		const shape = upper ? ch.toLocaleUpperCase() : ch;
		const d = t.glyphs[shape];
		const rect = range.getClientRects()[0];
		if (!d || !rect) return null;
		// Every line has the same font, so the baseline sits at the same depth under each line's top.
		baseline ??= probeEl.getBoundingClientRect().bottom - rect.top;
		glyphs.push({
			x: rect.left - box.left,
			y: rect.top - box.top + baseline,
			d,
			contours: d.split(/(?=M)/),
		});
	}
	return glyphs.length
		? { text: node.data, scale: parseFloat(cs.fontSize) / t.upm, glyphs }
		: null;
}

/**
 * The timing: 1.6 s to 2.4 s in all depending on the number of letters. Each letter gets a slot in proportion to the
 * square root of its outline length (an M takes longer than a comma), its stroke runs over one and a half slots so it
 * overlaps the next letter a little, and its fill comes in as the stroke ends.
 */
function schedule(lengths: number[], delay: number, duration?: number) {
	const n = lengths.length;
	const total = duration ?? Math.min(2400, Math.max(1600, 1400 + n * 50));
	const FILL = Math.min(420, total * 0.35);
	const DRAW = 1.5;
	const FILL_AT = 0.8;
	const weights = lengths.map((l) => Math.sqrt(l));
	const span =
		weights.slice(0, -1).reduce((a, b) => a + b, 0) +
		weights[n - 1] * DRAW * FILL_AT;
	const k = (total - FILL) / span;
	let cursor = delay;
	const letters = weights.map((w) => {
		const start = cursor;
		const draw = w * k * DRAW;
		cursor += w * k;
		return {
			start,
			draw,
			fill: { start: start + draw * FILL_AT, duration: FILL },
		};
	});
	const last = letters[n - 1];
	return {
		letters,
		strokesEnd: last.start + last.draw,
		total: delay + total + 40,
	};
}
