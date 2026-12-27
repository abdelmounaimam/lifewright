import {
	PROPORTION_STEPS,
	type BodyShape,
	type Gender,
	type ProportionKey,
	type Proportions,
} from "./contract";

/*
 * The body figure of the proportions step, front view, drawn from numbers: the app draws it (and morphs it by
 * interpolating these numbers), and the API can rasterise the same SVG (figureSvg). Nothing here is a person: a
 * fashion croquis outline, head without features, built from half widths measured in head heights.
 */

export interface FigureParams {
	/** Overall height, 1 for an average person of that gender. */
	scale: number;
	/** Height in head heights: 8.5 for the elegant croquis of the app, about 7.6 for a realistic body. */
	heads: number;
	/** Crotch height from the top, as a fraction of the height: lower means shorter legs. */
	crotch: number;
	// Half widths from the middle line, in head heights.
	neck: number;
	shoulder: number;
	chest: number;
	waist: number;
	hip: number;
	thigh: number;
	knee: number;
	calf: number;
	ankle: number;
	upperArm: number;
	forearm: number;
	wrist: number;
	/** Inner lines, 0 (none) to 1: the bust, the chest muscles, the belly. */
	bust: number;
	muscle: number;
	belly: number;
	/** Shoulder length hair, 0 or 1 (faded in between). */
	hair: number;
}

type Widths = Omit<FigureParams, "scale" | "heads" | "crotch">;

const MAN: Widths = {
	neck: 0.24,
	shoulder: 1.0,
	chest: 0.84,
	waist: 0.63,
	hip: 0.7,
	thigh: 0.38,
	knee: 0.2,
	calf: 0.24,
	ankle: 0.115,
	upperArm: 0.19,
	forearm: 0.152,
	wrist: 0.082,
	bust: 0,
	muscle: 0.2,
	belly: 0,
	hair: 0,
};

const WOMAN: Widths = {
	neck: 0.19,
	shoulder: 0.84,
	chest: 0.74,
	waist: 0.5,
	hip: 0.8,
	thigh: 0.395,
	knee: 0.19,
	calf: 0.225,
	ankle: 0.1,
	upperArm: 0.152,
	forearm: 0.124,
	wrist: 0.068,
	bust: 0.7,
	muscle: 0,
	belly: 0,
	hair: 1,
};

const NEUTRAL: Widths = Object.fromEntries(
	(Object.keys(MAN) as (keyof Widths)[]).map((k) => [
		k,
		(MAN[k] + WOMAN[k]) / 2,
	]),
) as unknown as Widths;
NEUTRAL.bust = 0.25;
NEUTRAL.hair = 0;

/** What a shape changes on top of its preset proportions: fullness of the limbs, waist definition, inner lines. */
const SHAPE_EXTRA: Record<
	BodyShape,
	{
		full?: number;
		waistDef?: number;
		bust?: number;
		muscle?: number;
		chest?: number;
		thigh?: number;
	}
> = {
	slim: { full: 0.88, muscle: 0, chest: -0.03 },
	average: {},
	athletic: { muscle: 1, chest: 0.05, waistDef: 0.96 },
	broad: { muscle: 0.75, chest: 0.08, full: 1.05 },
	heavier: { full: 1.15, chest: 0.07 },
	rounder: { full: 1.04 },
	rectangle: { waistDef: 1.14, bust: 0.5 },
	pear: { thigh: 0.05, bust: 0.5, waistDef: 0.95 },
	inverted_triangle: { chest: 0.04, bust: 0.6 },
	hourglass: { waistDef: 0.86, bust: 0.95 },
	round: { full: 1.1, bust: 0.8 },
};

/** Position of a step on its scale, centred: shoulders and hips -2 to 2, legs -1 to 1, the others from 0. */
const step = <K extends ProportionKey>(key: K, value: Proportions[K]) =>
	(PROPORTION_STEPS[key] as readonly string[]).indexOf(value);
const centred = <K extends ProportionKey>(key: K, value: Proportions[K]) =>
	step(key, value) - (PROPORTION_STEPS[key].length - 1) / 2;

/** Average heights the height in cm is compared to. */
const AVERAGE_CM = { man: 176, woman: 164, unspecified: 170 };

export function figureParams(
	gender: Gender | null,
	p: Proportions,
	opts: { heightCm?: number | null; heads?: number } = {},
): FigureParams {
	const base = gender === "man" ? MAN : gender === "woman" ? WOMAN : NEUTRAL;
	const x = SHAPE_EXTRA[p.shape];
	const w: Widths = { ...base };
	const full = x.full ?? 1;
	for (const k of [
		"neck",
		"thigh",
		"knee",
		"calf",
		"ankle",
		"upperArm",
		"forearm",
		"wrist",
	] as const)
		w[k] *= full;
	w.waist *= 1 + (full - 1) * 0.6;
	w.hip *= 1 + (full - 1) * 0.5;
	w.chest += x.chest ?? 0;
	w.thigh += x.thigh ?? 0;
	w.bust =
		x.bust !== undefined && base.bust > 0
			? x.bust * (base === WOMAN ? 1 : 0.4)
			: w.bust;
	w.muscle =
		x.muscle !== undefined ? x.muscle * (base === WOMAN ? 0 : 1) : w.muscle;

	const s = centred("shoulders", p.shoulders);
	w.shoulder += s * 0.08;
	w.chest += s * 0.035;
	const belly = step("waist", p.waist);
	w.waist += (belly - 1) * 0.085;
	w.belly = Math.max(0, belly - 1) / 3;
	w.chest += Math.max(0, belly - 2) * 0.02;
	w.hip += Math.max(0, belly - 2) * 0.025;
	w.waist *= x.waistDef ?? 1;
	const h = centred("hips", p.hips);
	w.hip += h * 0.065;
	w.thigh += h * 0.03;
	const arms = step("arms", p.arms);
	w.upperArm *= 0.82 + arms * 0.16;
	w.forearm *= 0.88 + arms * 0.09;
	w.wrist *= 0.95 + arms * 0.03;

	const fromCm = opts.heightCm
		? opts.heightCm / AVERAGE_CM[gender ?? "unspecified"]
		: null;
	const scale = fromCm
		? Math.min(1.1, Math.max(0.88, fromCm))
		: [0.93, 1, 1.06][step("height", p.height)];
	return {
		...w,
		scale,
		heads: opts.heads ?? 8.5,
		crotch: 0.505 - centred("legs", p.legs) * 0.022,
	};
}

export function lerpFigure(
	a: FigureParams,
	b: FigureParams,
	t: number,
): FigureParams {
	const out = {} as FigureParams;
	for (const k of Object.keys(a) as (keyof FigureParams)[])
		out[k] = a[k] + (b[k] - a[k]) * t;
	return out;
}

// ---------- Drawing ----------

/** A point; a third value true makes it a corner (no rounding through it). */
export type Pt = [number, number, boolean?];

/** A smooth curve through the points (Catmull-Rom as cubic Béziers), sharp at the corner points. */
export function curve(points: Pt[], closed = false) {
	const n = points.length;
	const at = (i: number) =>
		points[closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i))];
	const tangent = (i: number): [number, number] => {
		const p = at(i);
		if (p[2] || (!closed && (i === 0 || i === n - 1))) return [0, 0];
		const a = at(i - 1);
		const b = at(i + 1);
		return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6];
	};
	const f = (v: number) => (Math.round(v * 100) / 100).toString();
	let d = `M${f(points[0][0])} ${f(points[0][1])}`;
	const segments = closed ? n : n - 1;
	for (let i = 0; i < segments; i++) {
		const p1 = at(i);
		const p2 = at(i + 1);
		const t1 = tangent(i);
		const t2 = tangent(i + 1);
		d += ` C${f(p1[0] + t1[0])} ${f(p1[1] + t1[1])} ${f(p2[0] - t2[0])} ${f(p2[1] - t2[1])} ${f(p2[0])} ${f(p2[1])}`;
	}
	return closed ? `${d}Z` : d;
}

export interface FigureFrame {
	/** Middle line. */
	cx: number;
	/** Where the feet stand. */
	ground: number;
	/** Height of a figure of scale 1. */
	height: number;
}

/** The 120 x 280 box of the proportions step: room for the tallest and widest figure. */
export const FIGURE_BOX = {
	width: 120,
	height: 280,
	frame: { cx: 60, ground: 270, height: 236 } as FigureFrame,
};

export interface FigureParts {
	body: string;
	head: string;
	/** Hair, drawn behind the head (women only, faded by `hair`). */
	hair: string | null;
	/** Inner lines with their strength (0 to 1): bust, chest, belly. */
	lines: { d: string; opacity: number }[];
}

/**
 * A head seen from the front, `u` high from `top`: an egg narrower at the jaw, no features. With `hair` (0 to 1),
 * shoulder length hair cut square, to draw behind the head. Shared by the figure and the face photo example.
 */
export function headOutline(cx: number, top: number, u: number, hair = 0) {
	const hw = (hair > 0.5 ? 0.35 : 0.37) * u;
	const at = (pts: Pt[]) =>
		pts.map(([x, y, c]): Pt => [cx + x, top + y * u, c]);
	const head = curve(
		at([
			[0, 0],
			[hw * 0.8, 0.08],
			[hw, 0.38],
			[hw * 0.92, 0.62],
			[hw * 0.6, 0.87],
			[0, 1],
			[-hw * 0.6, 0.87],
			[-hw * 0.92, 0.62],
			[-hw, 0.38],
			[-hw * 0.8, 0.08],
		]),
		true,
	);
	const back = curve(
		at([
			[0, -0.1],
			[hw * 1.12, 0.02],
			[hw * 1.36, 0.45],
			[hw * 1.4, 0.95],
			[hw * 1.46, 1.36, true],
			[hw * 0.5, 1.28, true],
			[hw * 0.55, 0.9],
			[-hw * 0.55, 0.9],
			[-hw * 0.5, 1.28, true],
			[-hw * 1.46, 1.36, true],
			[-hw * 1.4, 0.95],
			[-hw * 1.36, 0.45],
			[-hw * 1.12, 0.02],
		]),
		true,
	);
	return { head, hair: hair > 0.01 ? back : null };
}

/** The front figure as SVG paths, from its numbers. */
export function figureParts(
	p: FigureParams,
	frame: FigureFrame = FIGURE_BOX.frame,
): FigureParts {
	const H = frame.height * p.scale;
	const u = H / p.heads;
	const top = frame.ground - H;
	const cx = frame.cx;
	const chin = 1 / p.heads;
	/** A point of the torso, t from the chin (0) to the crotch (1). */
	const ty = (t: number) => top + H * (chin + t * (p.crotch - chin));
	const yc = top + H * p.crotch;
	const L = frame.ground - yc;
	/** A point of the legs, t from the crotch (0) to the floor (1). */
	const ly = (t: number) => yc + L * t;

	const W = (k: keyof Widths) => p[k] * u;
	const neck = W("neck");
	const shoulder = W("shoulder");
	const chest = W("chest");
	const waist = W("waist");
	const hip = W("hip");
	const thigh = W("thigh");
	const knee = W("knee");
	const calf = W("calf");
	const ankle = W("ankle");

	// Leg centres: the thigh meets the hip line, the feet stand a little apart.
	const legTop = hip - thigh;
	const legFoot = Math.max(0.3 * u, ankle * 1.6);
	const legAt = (t: number) => legTop + (legFoot - legTop) * t;
	const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

	// Arms hang from the shoulder, just clear of the waist and the hips. One contour runs from the neck over the
	// shoulder, down the outer arm, round the hand, up the inner arm to the armpit, then down the torso and the legs.
	const upper = W("upperArm");
	const fore = W("forearm");
	const wrist = W("wrist");
	const armpit = lerp(chest, waist, 0.05);
	const yPit = ty(0.39);
	const elbow = Math.max(
		shoulder - upper * 1.15,
		waist + fore * 0.9 + 0.24 * u,
	);
	const hand = Math.max(elbow + 0.05 * u, hip + wrist + 0.24 * u);
	const yE = ty(0.665);
	const yW = ty(0.985);
	const mid = lerp(elbow, hand, 0.45);
	const yM = lerp(yE, yW, 0.42);
	const innerUpper = Math.max(
		armpit + 0.04 * u,
		lerp(armpit, elbow - fore * 0.9, 0.45),
	);
	const arm: Pt[] = [
		[shoulder - upper * 0.15, ty(0.2)],
		[shoulder + 0.01 * u, ty(0.29)],
		[
			Math.max(innerUpper + upper * 1.6, lerp(shoulder, elbow + fore, 0.5)),
			ty(0.47),
		],
		[elbow + fore * 1.04, yE],
		[mid + fore * 0.92, yM],
		[hand + wrist, yW],
		[hand + wrist * 1.28, yW + 0.26 * u],
		[hand + wrist * 0.5, yW + 0.6 * u],
		[hand - wrist * 0.35, yW + 0.66 * u, true],
		[hand - wrist * 1.1, yW + 0.3 * u],
		[hand - wrist, yW],
		[mid - fore * 0.84, yM],
		[elbow - fore * 0.9, yE],
		[innerUpper, ty(0.5)],
		[armpit, yPit, true],
	];

	const right: Pt[] = [
		[neck * 0.85, top + u * 0.7, true],
		[neck, ty(0.045), true],
		[lerp(neck, shoulder, 0.45), ty(0.115)],
		[lerp(neck, shoulder, 0.8), ty(0.155)],
		...arm,
		[lerp(chest, waist, 0.45), ty(0.55)],
		[waist, ty(0.665)],
		[lerp(waist, hip, 0.62), ty(0.8)],
		[hip, ty(0.92)],
		[legAt(0.08) + thigh * 0.97, ly(0.07)],
		[legAt(0.25) + thigh * 0.8, ly(0.25)],
		[legAt(0.47) + knee, ly(0.47)],
		[legAt(0.62) + calf, ly(0.62)],
		[legAt(0.93) + ankle, ly(0.93)],
		[legAt(1) + ankle * 1.2, ly(0.975)],
		[legAt(1) + ankle * 1.5, frame.ground, true],
		[legAt(1) - ankle * 1.15, frame.ground, true],
		[legAt(0.93) - ankle * 0.9, ly(0.93)],
		[legAt(0.64) - calf * 0.62, ly(0.64)],
		[legAt(0.47) - knee * 0.86, ly(0.47)],
		[Math.max(0.03 * u, legAt(0.2) - thigh * 0.74), ly(0.2)],
	];
	const crotch: Pt = [0, ly(0.015), true];
	const left = [...right].reverse().map(([x, y, c]): Pt => [-x, y, c]);
	const body = curve(
		[...right, crotch, ...left].map(([x, y, c]): Pt => [cx + x, y, c]),
		true,
	);

	const { head, hair } = headOutline(cx, top, u, p.hair);

	const lines: FigureParts["lines"] = [];
	if (p.bust > 0.02) {
		const y0 = ty(0.36);
		const y1 = ty(0.47) + p.bust * 0.1 * u;
		const arc = (s: 1 | -1) =>
			`M${cx + s * chest * 0.84} ${y0} Q${cx + s * chest * 0.5} ${y1 + 0.06 * u} ${cx + s * 0.07 * u} ${ty(0.43)}`;
		lines.push({
			d: `${arc(-1)} ${arc(1)}`,
			opacity: Math.min(1, p.bust * 1.2),
		});
	}
	if (p.muscle > 0.02) {
		const y0 = ty(0.35);
		lines.push({
			d: `M${cx - chest * 0.78} ${y0} Q${cx - chest * 0.38} ${ty(0.45)} ${cx} ${ty(0.42)} Q${cx + chest * 0.38} ${ty(0.45)} ${cx + chest * 0.78} ${y0}`,
			opacity: p.muscle,
		});
	}
	if (p.belly > 0.02) {
		const y0 = ty(0.73);
		lines.push({
			d: `M${cx - waist * 0.62} ${y0} Q${cx} ${y0 + (0.18 + p.belly * 0.4) * u} ${cx + waist * 0.62} ${y0}`,
			opacity: p.belly,
		});
	}
	return { body, head, hair, lines };
}

/**
 * The figure as a standalone SVG document, black lines on white (or on `background`), for the API to rasterise.
 * `stroke` is in the box's units: 1.5 px on a 1024 px wide image of the 120 wide box is about 0.18.
 */
export function figureSvg(
	p: FigureParams,
	opts: { stroke?: number; background?: string; ground?: boolean } = {},
) {
	const parts = figureParts(p);
	const { width, height } = FIGURE_BOX;
	const sw = opts.stroke ?? 0.9;
	const shapes = [
		parts.hair ? `<path d="${parts.hair}" opacity="${p.hair}"/>` : "",
		`<path d="${parts.body}"/>`,
		`<path d="${parts.head}"/>`,
		...parts.lines.map(
			(l) => `<path d="${l.d}" fill="none" opacity="${l.opacity.toFixed(2)}"/>`,
		),
		opts.ground === false
			? ""
			: `<path d="M8 ${FIGURE_BOX.frame.ground}H${width - 8}" fill="none" opacity="0.4"/>`,
	].join("");
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
		`<rect width="${width}" height="${height}" fill="${opts.background ?? "#ffffff"}"/>` +
		`<g fill="#ffffff" stroke="#000000" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="square">${shapes}</g></svg>`
	);
}
