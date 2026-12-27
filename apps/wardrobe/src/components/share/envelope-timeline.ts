/*
 * The share envelope's clock and measures (prototype 5, ~/Pictures/dress-3bida/folder-prototypes/5-three-envelope).
 * Pure numbers, no three.js: the WebGL scene (envelope-scene.ts, loaded on demand) and the plain DOM fallback
 * (ShareEnvelope.tsx) read the same timeline and the same layout.
 */

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Where t is between a and b, 0 to 1. */
export const seg = (t: number, a: number, b: number) =>
	clamp((t - a) / (b - a));
export const eOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);
export const eInCubic = (p: number) => p * p * p;
export const eInOutCubic = (p: number) =>
	p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
export const eInOutSine = (p: number) => -(Math.cos(Math.PI * p) - 1) / 2;

/** A damped spring from 0 to 1 over p in [0, 1]. */
export function spring(p: number, z = 0.7, w = 10) {
	if (p <= 0) return 0;
	if (p >= 1) return 1;
	const wd = w * Math.sqrt(1 - z * z);
	return (
		1 -
		Math.exp(-z * w * p) *
			(Math.cos(wd * p) + ((z * w) / wd) * Math.sin(wd * p))
	);
}

/** CSS cubic-bezier as a function of x. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;
	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;
	const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
	const sy = (t: number) => ((ay * t + by) * t + cy) * t;
	const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
	return (x: number) => {
		if (x <= 0) return 0;
		if (x >= 1) return 1;
		let t = x;
		for (let i = 0; i < 10; i++) {
			const e = sx(t) - x;
			const d = dx(t);
			if (Math.abs(e) < 1e-6 || Math.abs(d) < 1e-6) break;
			t -= e / d;
		}
		return sy(clamp(t));
	};
}

/**
 * The sequence, in seconds from the Share tap, for n outfits. The cards lift (50 ms apart) and slide into the pocket
 * (60 ms apart); at HOLD every card is in and the flap still open: the clock waits there for "Share link" (the title
 * can be typed meanwhile). Then the flap folds, the seal presses on, the envelope flips to its front, the title and
 * the link print, it flies up; the phone's share sheet opens at SHEET.
 */
export function envelopeTimes(n: number) {
	const LIFT_GAP = 0.05;
	const LIFT_DUR = 0.32;
	const CARD0 = 0.42;
	const CARD_GAP = 0.06;
	const CARD_DUR = 0.64;
	const flap0 = CARD0 + CARD_GAP * (n - 1) + CARD_DUR - 0.02;
	const FLAP = [flap0, flap0 + 0.38] as const;
	const SEAL = [FLAP[1] - 0.06, FLAP[1] + 0.3] as const;
	const FLIP = [SEAL[1] + 0.04, SEAL[1] + 0.54] as const;
	const PRINT = [FLIP[1] - 0.02, FLIP[1] + 0.34] as const;
	const FLY = [PRINT[1] + 0.14, PRINT[1] + 0.7] as const;
	const SHEET = FLY[0] + 0.46;
	return {
		LIFT_GAP,
		LIFT_DUR,
		CARD0,
		CARD_GAP,
		CARD_DUR,
		FLAP,
		SEAL,
		FLIP,
		PRINT,
		FLY,
		SHEET,
		/** Every card in the pocket, the flap not yet moving. */
		HOLD: flap0 + 0.02,
		/** The overlay is gone: the envelope off screen, the veil faded, the photos back on their cards. */
		END: FLY[1] + 0.3,
	};
}
export type EnvelopeTimes = ReturnType<typeof envelopeTimes>;

/** The reduced motion sequence: a short fade in, a hold, a short fade to the printed envelope, the share sheet. */
export const REDUCED = { IN: 0.35, PRINT: 0.35, SHEET: 0.9, END: 1.2 };

/** Shell coordinates (CSS px from the shell's top left) of the grid area the veil covers. */
export interface EnvelopeArea {
	top: number;
	bottom: number;
}

/**
 * The envelope's measures for a shell of sw x sh and its grid area: width, height, flap, V depth, card and seal size,
 * and the screen y of its body centre (a little under the middle of the grid area), as in the prototype.
 */
export function envelopeLayout(sw: number, area: EnvelopeArea) {
	const room = area.bottom - area.top;
	const EW = Math.round(
		Math.max(160, Math.min(300, sw - 90, (room - 150) / 0.7)),
	);
	const EH = EW * 0.7;
	const cy = (area.top + area.bottom) / 2 + 24;
	return {
		EW,
		EH,
		FH: EH * 0.58,
		VD: EH * 0.5,
		CW: EW * 0.4,
		CH: EW * 0.4 * 1.5,
		SEALS: EW * 0.14,
		cy,
		/** Where the caption line sits under the envelope. */
		captionTop: cy + EH / 2 + 44,
	};
}
export type EnvelopeLayout = ReturnType<typeof envelopeLayout>;

/** The print on the envelope's front. */
export interface EnvelopePrint {
	title: string;
	count: number;
	/** The link as printed: host and path, never upper-cased (the token is case sensitive). */
	link: string;
	/** Private collections use the same scene with a saving caption. */
	countLine?: string;
}

export const printCountLine = (n: number) =>
	`${n} ${n === 1 ? "LOOK" : "LOOKS"} · SWIPE TO VOTE`;
