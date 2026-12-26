// Line charts in SVG, one series each: a thin line placed by date (not by index), a recessive grid, a
// crosshair and tooltip on hover or touch. A single series needs no legend: the title names it. The
// drawing is laid out at the figure's real width, so text and strokes keep their pixel size on any screen.

import { cn } from "@lifewright/ui/utils";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { fmtFixed } from "#/gym/measure";

import { short, withDay } from "./dates";

export type Point = { x: string; y: number; label?: string };

const H0 = 168;
const PAD = { t: 12, r: 20, b: 22, l: 36 };
const DAY = 86400000;
/** The width before the figure is measured (a phone's card). */
const W0 = 340;

/** The figure's width in CSS pixels, followed as it resizes. */
function useWidth(ref: React.RefObject<HTMLElement | null>) {
	const [w, setW] = useState(W0);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => {
			const next = Math.round(el.getBoundingClientRect().width);
			if (next > 0) setW(next);
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [ref]);
	return w;
}

function niceTicks(min: number, max: number, n = 4) {
	let lo0 = min;
	let hi0 = max;
	if (lo0 === hi0) {
		lo0 -= 1;
		hi0 += 1;
	}
	const step0 = (hi0 - lo0) / n;
	const mag = 10 ** Math.floor(Math.log10(step0));
	const step =
		[1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
	const lo = Math.floor(lo0 / step) * step;
	const hi = Math.ceil(hi0 / step) * step;
	const ticks: number[] = [];
	for (let v = lo; v <= hi + step / 2; v += step)
		ticks.push(Number(v.toFixed(4)));
	return { lo, hi, ticks };
}

const time = (d: string) => new Date(`${d}T12:00`).getTime();

const LINE_TONE = {
	up: { line: "stroke-success", dot: "fill-success" },
	down: { line: "stroke-destructive", dot: "fill-destructive" },
	flat: { line: "stroke-muted-foreground", dot: "fill-muted-foreground" },
};
const ACCENT = { line: "stroke-primary", dot: "fill-primary" };

export function LineChart({
	points,
	raw,
	unit,
	title,
	format = (v) => fmtFixed(v),
	dots = true,
	height,
	tone,
	className,
}: {
	points: Point[];
	/** faint dots behind the line (each weigh-in behind the 7-day average) */
	raw?: Point[];
	unit: string;
	title: string;
	format?: (v: number) => string;
	dots?: boolean;
	/** a smaller chart when several sit together */
	height?: number;
	/** colours the line by what it says (green up, red down, grey flat); left out: the app's accent */
	tone?: keyof typeof LINE_TONE;
	className?: string;
}) {
	const H = height ?? H0;
	const colour = tone ? LINE_TONE[tone] : ACCENT;
	const ref = useRef<SVGSVGElement>(null);
	const box = useRef<HTMLElement>(null);
	const [hover, setHover] = useState<number | null>(null);
	const id = useId();
	const W = useWidth(box);
	const all = useMemo(() => [...points, ...(raw ?? [])], [points, raw]);
	const { lo, hi, ticks } = useMemo(
		() =>
			(() => {
				// a nearly flat series keeps a sensible scale: a small wobble never fills the whole height
				const lo = Math.min(...all.map((p) => p.y));
				const hi = Math.max(...all.map((p) => p.y));
				const span = Math.max(hi - lo, Math.abs(hi) * 0.08, 1);
				const mid = (hi + lo) / 2;
				return niceTicks(
					Math.min(lo, mid - span / 2),
					Math.max(hi, mid + span / 2),
				);
			})(),
		[all],
	);
	if (points.length === 0) return null;
	const t0 = Math.min(...all.map((p) => time(p.x)));
	const t1 = Math.max(...all.map((p) => time(p.x)));
	const xt = (d: string) =>
		PAD.l +
		(t1 === t0
			? (W - PAD.l - PAD.r) / 2
			: ((time(d) - t0) / (t1 - t0)) * (W - PAD.l - PAD.r));
	const y = (v: number) =>
		PAD.t + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
	const path = points
		.map((p, i) => `${i ? "L" : "M"}${xt(p.x).toFixed(1)},${y(p.y).toFixed(1)}`)
		.join("");
	const pick = (clientX: number) => {
		const r = ref.current?.getBoundingClientRect();
		if (!r) return;
		const vx = ((clientX - r.left) / r.width) * W;
		let best = 0;
		for (let i = 1; i < points.length; i++)
			if (Math.abs(xt(points[i].x) - vx) < Math.abs(xt(points[best].x) - vx))
				best = i;
		setHover(best);
	};
	const h = hover != null ? points[hover] : null;
	// date labels: 4, evenly spread in time
	const spanDays = Math.max(1, Math.round((t1 - t0) / DAY));
	// few sessions: the ticks are the sessions themselves, so a label never sits between two points
	const few = [...new Set(points.map((p) => p.x))];
	const evenDates = [0, 1, 2, 3].map((k) => {
		const d = new Date(t0 + Math.round((k / 3) * spanDays) * DAY);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
	});
	const labelDates = few.length <= 5 ? few : evenDates;
	return (
		<figure ref={box} className={cn("relative", className)}>
			<svg
				ref={ref}
				viewBox={`0 0 ${W} ${H}`}
				width={W}
				height={H}
				className="block w-full touch-pan-y select-none"
				role="img"
				aria-labelledby={`${id}-desc`}
				onPointerMove={(e) => pick(e.clientX)}
				onPointerDown={(e) => pick(e.clientX)}
				onPointerLeave={() => setHover(null)}
			>
				<title>{title}</title>
				<desc id={`${id}-desc`}>
					{title}:{" "}
					{points.map((p) => `${short(p.x)} ${format(p.y)} ${unit}`).join(", ")}
				</desc>
				{ticks.map((t) => (
					<g key={t}>
						<line
							x1={PAD.l}
							x2={W - PAD.r}
							y1={y(t)}
							y2={y(t)}
							className="stroke-border"
							strokeWidth={1}
						/>
						<text
							x={PAD.l - 6}
							y={y(t)}
							dy="0.32em"
							textAnchor="end"
							className="fill-muted-foreground text-[11px] tabular-nums"
						>
							{Number.isInteger(t) ? t : fmtFixed(t)}
						</text>
					</g>
				))}
				{(t1 === t0 ? [points[0].x] : labelDates).map((d, k) => (
					<text
						key={d}
						x={xt(d)}
						y={H - 6}
						textAnchor={
							t1 === t0
								? "middle"
								: k === 0
									? "start"
									: k === labelDates.length - 1
										? "end"
										: "middle"
						}
						className="fill-muted-foreground text-[11px] tabular-nums"
					>
						{short(d)}
					</text>
				))}
				{raw?.map((p) => (
					<circle
						key={`r${p.x}:${p.y}`}
						cx={xt(p.x)}
						cy={y(p.y)}
						r={2.5}
						className="fill-muted-foreground/40"
					/>
				))}
				<path
					d={path}
					fill="none"
					className={colour.line}
					strokeWidth={2}
					strokeLinejoin="round"
					strokeLinecap="round"
				/>
				{points.map((p, i) =>
					dots || hover === i || i === points.length - 1 ? (
						<circle
							key={`${p.x}:${p.y}`}
							cx={xt(p.x)}
							cy={y(p.y)}
							r={hover === i ? 5 : 3.5}
							className={cn(colour.dot, "stroke-background")}
							strokeWidth={2}
						/>
					) : null,
				)}
				{h ? (
					<line
						x1={xt(h.x)}
						x2={xt(h.x)}
						y1={PAD.t}
						y2={H - PAD.b}
						className="stroke-muted-foreground"
						strokeDasharray="3 3"
						strokeWidth={1}
					/>
				) : null}
			</svg>
			{h ? (
				<div
					className="pointer-events-none absolute top-0 rounded-2xl bg-popover px-2.5 py-1.5 text-xs shadow-[var(--shadow-pop)] ring-1 ring-border"
					style={{
						left: `${(xt(h.x) / W) * 100}%`,
						transform: `translateX(${xt(h.x) > W / 2 ? "-105%" : "5%"})`,
					}}
				>
					<div className="text-muted-foreground">{withDay(h.x)}</div>
					<div className="font-semibold tabular-nums">
						{format(h.y)} {unit}
					</div>
					{h.label ? (
						<div className="text-muted-foreground">{h.label}</div>
					) : null}
				</div>
			) : null}
		</figure>
	);
}

/**
 * A lift's trend, placed by date, on its own scale (lowest point at the bottom), coloured like the %
 * next to it. The % is what compares between rows.
 */
export function Sparkline({
	points,
	tone,
	className,
}: {
	points: { date: string; v: number }[];
	tone: "up" | "down" | "flat" | "stalled";
	className?: string;
}) {
	if (points.length < 2)
		return (
			<span
				className={cn("inline-block h-6 w-16", className)}
				aria-hidden="true"
			/>
		);
	const W = 64;
	const Hs = 24;
	const vs = points.map((p) => p.v);
	const min = Math.min(...vs);
	const max = Math.max(...vs);
	const ts = points.map((p) => time(p.date));
	const t0 = Math.min(...ts);
	const t1 = Math.max(...ts);
	const pts = points.map((p, i) => {
		const x =
			t1 === t0
				? (i * W) / (points.length - 1)
				: ((ts[i] - t0) / (t1 - t0)) * W;
		const y =
			max === min ? Hs / 2 : Hs - 3 - ((p.v - min) / (max - min)) * (Hs - 6);
		return [x, y] as const;
	});
	const d = pts
		.map(([x, yv], i) => `${i ? "L" : "M"}${x.toFixed(1)},${yv.toFixed(1)}`)
		.join("");
	const end = pts[pts.length - 1];
	const stroke =
		tone === "up"
			? "stroke-success"
			: tone === "down"
				? "stroke-destructive"
				: tone === "stalled"
					? "stroke-warning"
					: "stroke-muted-foreground";
	const fill =
		tone === "up"
			? "fill-success"
			: tone === "down"
				? "fill-destructive"
				: tone === "stalled"
					? "fill-warning"
					: "fill-muted-foreground";
	return (
		<svg
			viewBox={`0 0 ${W} ${Hs}`}
			className={cn("h-6 w-16 overflow-visible", className)}
			aria-hidden="true"
		>
			<path
				d={d}
				fill="none"
				className={stroke}
				strokeWidth={1.75}
				strokeLinejoin="round"
				strokeLinecap="round"
			/>
			<circle cx={end[0]} cy={end[1]} r={2.25} className={fill} />
		</svg>
	);
}
