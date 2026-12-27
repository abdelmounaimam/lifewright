import { cn } from "@lifewright/ui/utils";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { Gender, Proportions } from "#/lib/contract";
import {
	FIGURE_BOX,
	curve,
	figureParams,
	figureParts,
	headOutline,
	lerpFigure,
	type FigureFrame,
	type FigureParams,
	type Pt,
} from "#/profile/figure";

/*
 * Line drawings of onboarding and the profile: the body figure of the proportions step (front view, gender aware,
 * drawn from numbers in profile/figure.ts, so it morphs between shapes and steps) and the example in
 * each empty photo slot, with guides for what to fit in the frame. Lines of 1.5 px whatever the size (non-scaling
 * stroke), square caps, filled like a card, no face drawn. No photo of anyone.
 */

const LINE = {
	stroke: "currentColor",
	strokeWidth: 1.5,
	vectorEffect: "non-scaling-stroke",
	strokeLinejoin: "round",
	strokeLinecap: "square",
} as const;
const SHAPE = { ...LINE, fill: "var(--card)" } as const;
const OPEN = { ...LINE, fill: "none" } as const;
/** Guides: thinner, grey, dashed, so the drawing stays the subject. */
const GUIDE = {
	fill: "none",
	stroke: "currentColor",
	strokeWidth: 1,
	vectorEffect: "non-scaling-stroke",
	opacity: 0.4,
	strokeLinecap: "square",
} as const;

const reducedMotion = () =>
	typeof window !== "undefined" &&
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** easeInOutCubic */
const ease = (t: number) =>
	t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/**
 * The figure's numbers, moving to the target in 420 ms from wherever they are (a change mid-way starts from the
 * current shape, not from the old target). At once with "reduce motion".
 */
function useMorph(target: FigureParams, duration = 420) {
	const [shown, setShown] = useState(target);
	const current = useRef(target);
	const key = JSON.stringify(target);
	useEffect(() => {
		if (reducedMotion()) {
			current.current = target;
			setShown(target);
			return;
		}
		const from = current.current;
		const start = performance.now();
		let frame = 0;
		const tick = (now: number) => {
			const t = Math.min(1, (now - start) / duration);
			const next = lerpFigure(from, target, ease(t));
			current.current = next;
			setShown(next);
			if (t < 1) frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- key stands for target: a new object with the same numbers is no change
	}, [key]);
	return shown;
}

/** The paths of a front figure, in drawing order: hair behind, the body contour, the head, the inner lines. */
function FigurePaths({
	params,
	frame,
}: {
	params: FigureParams;
	frame?: FigureFrame;
}) {
	const parts = figureParts(params, frame);
	return (
		<>
			{parts.hair && <path {...SHAPE} d={parts.hair} opacity={params.hair} />}
			<path {...SHAPE} d={parts.body} />
			<path {...SHAPE} d={parts.head} />
			{parts.lines.map((l, i) => (
				<path key={i} {...OPEN} d={l.d} opacity={l.opacity} />
			))}
		</>
	);
}

/**
 * The standing figure of a shape and its proportions, front view, on a ground line. `live` morphs it when they change
 * (the large figure of the proportions step); the shape cards stay still.
 */
export function BodyFigure({
	gender,
	proportions,
	heightCm,
	live = false,
	className,
}: {
	gender: Gender | null;
	proportions: Proportions;
	heightCm?: number | null;
	live?: boolean;
	className?: string;
}) {
	const target = figureParams(gender, proportions, { heightCm });
	return (
		<svg
			viewBox={`0 0 ${FIGURE_BOX.width} ${FIGURE_BOX.height}`}
			aria-hidden
			className={cn("block", className)}
		>
			<path
				{...GUIDE}
				opacity={0.3}
				d={`M6 ${FIGURE_BOX.frame.ground}H${FIGURE_BOX.width - 6}`}
			/>
			{live ? <LiveFigure target={target} /> : <FigurePaths params={target} />}
		</svg>
	);
}

function LiveFigure({ target }: { target: FigureParams }) {
	return <FigurePaths params={useMorph(target)} />;
}

// ---------- The photo slot examples ----------

/** The tile of a photo slot is 3:4: the examples are drawn in a 120 x 160 box. */
const W = 120;
const H = 160;

/** Corner marks: the edges of the photo. */
function Corners({ inset = 9, size = 9 }: { inset?: number; size?: number }) {
	const a = inset;
	const r = W - inset;
	const b = H - inset;
	const l = size;
	return (
		<path
			{...GUIDE}
			opacity={0.55}
			d={`M${a} ${a + l}V${a}H${a + l} M${r - l} ${a}H${r}V${a + l} M${r} ${b - l}V${b}H${r - l} M${a + l} ${b}H${a}V${b - l}`}
		/>
	);
}

/** A measure line with end ticks, along x = `x` from y0 to y1: "fit this between these two lines". */
function Measure({ x, y0, y1 }: { x: number; y0: number; y1: number }) {
	return (
		<path
			{...GUIDE}
			d={`M${x - 3} ${y0}H${x + 3} M${x} ${y0}V${y1} M${x - 3} ${y1}H${x + 3}`}
		/>
	);
}

/** Short dashed lines at both sides, at height y: where the top of the head or the floor goes. */
function Level({
	y,
	from = 14,
	to = W - 14,
	gap,
}: {
	y: number;
	from?: number;
	to?: number;
	gap?: [number, number];
}) {
	const d = gap
		? `M${from} ${y}H${gap[0]} M${gap[1]} ${y}H${to}`
		: `M${from} ${y}H${to}`;
	return <path {...GUIDE} strokeDasharray="2 3" d={d} />;
}

/** Head and shoulders, facing the camera. The face fills the band between the two levels. */
function FaceFront({ woman }: { woman: boolean }) {
	const cx = 60;
	const top = 34;
	const u = 62;
	const { head, hair } = headOutline(cx, top, u, woman ? 1 : 0);
	const neck = woman ? 9 : 11;
	const shoulder = woman ? 40 : 46;
	const yNeck = top + u * 1.2;
	const torso = curve(
		[
			[cx - neck, top + u * 0.75, true],
			[cx - neck, yNeck, true],
			[cx - shoulder * 0.55, yNeck + 9],
			[cx - shoulder, yNeck + 22],
			[cx - shoulder - 6, H + 2, true],
			[cx + shoulder + 6, H + 2, true],
			[cx + shoulder, yNeck + 22],
			[cx + shoulder * 0.55, yNeck + 9],
			[cx + neck, yNeck, true],
			[cx + neck, top + u * 0.75, true],
		] as Pt[],
		true,
	);
	return (
		<>
			<Level y={top} gap={[cx - 30, cx + 30]} />
			<Level y={top + u} gap={[cx - 30, cx + 30]} />
			<Measure x={16} y0={top} y1={top + u} />
			{hair && <path {...SHAPE} d={hair} />}
			<path {...SHAPE} d={torso} />
			<path {...SHAPE} d={head} />
		</>
	);
}

/** The head turned about 45 degrees: the far side breaks into brow, nose and chin; the ear shows on the near side. */
function FaceThreeQuarter({ woman }: { woman: boolean }) {
	// One break on the far side: brow, nose tip, then a straight fall to the chin. No eye, no mouth.
	const head = curve(
		[
			[57, 34],
			[72, 37],
			[80.5, 48],
			[82.5, 61],
			[86, 75, true],
			[83, 78.5, true],
			[82.5, 87],
			[79.5, 94],
			[72, 99],
			[62, 98.5],
			[51, 89],
			[44.5, 72],
			[43.5, 53],
			[48, 40],
		],
		true,
	);
	const hair = curve(
		[
			[58, 28],
			[74, 31],
			[80, 40],
			[78, 50],
			[62, 64],
			[56, 98],
			[57, 114, true],
			[34, 117, true],
			[36, 92],
			[37, 64],
			[44, 38],
		] as Pt[],
		true,
	);
	const torso = curve(
		[
			[52, 86, true],
			[49, 112, true],
			[32, 120],
			[16, 132],
			[10, H + 2, true],
			[108, H + 2, true],
			[102, 134],
			[92, 124],
			[76, 114, true],
			[74, 90, true],
		] as Pt[],
		true,
	);
	return (
		<>
			{/* The turn: an arc over the head, from facing the camera to 45 degrees. */}
			<path {...GUIDE} strokeDasharray="2 3" d="M40 22 Q60 10 80 20" />
			<path {...GUIDE} d="M76 15.5 L80.5 20.5 L74.5 22" />
			{woman && <path {...SHAPE} d={hair} />}
			<path {...SHAPE} d={torso} />
			<path {...SHAPE} d={head} />
			{/* The near ear, a third of the way from the back of the head. */}
			{!woman && <path {...OPEN} d="M56 64 C50 63.5 49.5 74 53.5 79" />}
		</>
	);
}

/** The figure of the body examples: 102 high on a floor at 126 (room under it for "+ Add"), the head at 24. */
const BODY_FRAME: FigureFrame = { cx: 60, ground: 126, height: 102 };

function BodyFront({ gender }: { gender: Gender | null }) {
	const params = figureParams(gender, {
		shape: gender === "woman" ? "hourglass" : "average",
		height: "average",
		shoulders: "average",
		waist: "slight",
		hips: "average",
		legs: "average",
		arms: "average",
	});
	const top = BODY_FRAME.ground - BODY_FRAME.height;
	return (
		<>
			<Level y={top} gap={[44, 76]} />
			<Level y={BODY_FRAME.ground} />
			<Measure x={106} y0={top} y1={BODY_FRAME.ground} />
			<FigurePaths params={params} frame={BODY_FRAME} />
		</>
	);
}

/** Side view, facing right: points in head heights (8.5 to the figure), x forward from the body's line. */
const SIDE_BODY: Pt[] = [
	[0.12, 0.8, true],
	[0.15, 1.25],
	[0.3, 1.55],
	[0.42, 1.95],
	[0.4, 2.4],
	[0.32, 2.85],
	[0.35, 3.3],
	[0.33, 3.75],
	[0.3, 4.2],
	[0.28, 4.9],
	[0.2, 5.7],
	[0.19, 6.1],
	[0.14, 6.6],
	[0.1, 7.6],
	[0.09, 7.95],
	[0.24, 8.22],
	[0.62, 8.42],
	[0.64, 8.5, true],
	[-0.17, 8.5, true],
	[-0.2, 8.24],
	[-0.12, 7.95],
	[-0.16, 7.3],
	[-0.27, 6.7],
	[-0.15, 6.05],
	[-0.21, 5.4],
	[-0.27, 4.75],
	[-0.41, 4.3],
	[-0.38, 3.85],
	[-0.25, 3.35],
	[-0.29, 2.7],
	[-0.36, 2.0],
	[-0.3, 1.5],
	[-0.19, 1.15],
	[-0.17, 0.8, true],
];
const SIDE_HEAD: Pt[] = [
	[0.02, 0],
	[0.28, 0.06],
	[0.41, 0.25],
	[0.45, 0.4],
	[0.44, 0.48],
	[0.54, 0.6, true],
	[0.45, 0.65],
	[0.46, 0.72],
	[0.42, 0.8],
	[0.4, 0.9],
	[0.28, 0.97],
	[0.1, 0.93],
	[-0.08, 0.88],
	[-0.3, 0.82],
	[-0.44, 0.6],
	[-0.46, 0.36],
	[-0.36, 0.14],
	[-0.18, 0.02],
];
const SIDE_ARM: Pt[] = [
	[-0.18, 1.5],
	[0.04, 1.4],
	[0.2, 1.62],
	[0.17, 2.4],
	[0.13, 3.05],
	[0.19, 3.7],
	[0.16, 4.25],
	[0.21, 4.6],
	[0.1, 4.95, true],
	[-0.04, 4.7],
	[-0.05, 4.25],
	[-0.08, 3.7],
	[-0.1, 3.05],
	[-0.15, 2.4],
	[-0.24, 1.8],
];
const SIDE_HAIR: Pt[] = [
	[-0.05, -0.08],
	[0.3, 0.0],
	[0.42, 0.2],
	[0.1, 0.3],
	[-0.12, 0.9],
	[-0.12, 1.3, true],
	[-0.58, 1.32, true],
	[-0.56, 0.7],
	[-0.5, 0.2],
];

function BodySide({ woman }: { woman: boolean }) {
	const { cx, ground, height } = BODY_FRAME;
	const top = ground - height;
	const u = height / 8.5;
	const at = (pts: Pt[]) =>
		curve(
			pts.map(([x, y, c]): Pt => [cx + x * u, top + y * u, c]),
			true,
		);
	return (
		<>
			<Level y={top} gap={[44, 76]} />
			<Level y={ground} />
			<Measure x={106} y0={top} y1={ground} />
			{woman && <path {...SHAPE} d={at(SIDE_HAIR)} />}
			<path {...SHAPE} d={at(SIDE_BODY)} />
			<path {...SHAPE} d={at(SIDE_HEAD)} />
			<path {...SHAPE} d={at(SIDE_ARM)} />
		</>
	);
}

/** The example drawn in an empty photo slot: what the photo shows, and the guides for what to fit in it. */
export function ReferenceExample({
	slot,
	gender,
	className,
}: {
	slot: number;
	gender: Gender | null;
	className?: string;
}) {
	const woman = gender === "woman";
	const drawing: Record<number, ReactNode> = {
		1: <FaceFront woman={woman} />,
		2: <FaceThreeQuarter woman={woman} />,
		3: <BodyFront gender={gender} />,
		4: <BodySide woman={woman} />,
	};
	return (
		<svg
			viewBox={`0 0 ${W} ${H}`}
			aria-hidden
			className={cn("block", className)}
			overflow="hidden"
		>
			{drawing[slot]}
			<Corners />
		</svg>
	);
}
