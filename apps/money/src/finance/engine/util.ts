import type { Snapshot } from "../contract";

/**
 * The fixed amounts of the rules ("a purchase over 150", "a gap of 50") are written in the smallest unit
 * for a currency where a month of pay is a few thousands. Where it is ten or a hundred times that
 * (rupees, forints) they grow with it: 1, 10, 100, from the pay the plan expects.
 */
export function scaleOf(s: Pick<Snapshot, "plans">): number {
	const pay = Math.max(
		0,
		...s.plans.map(
			// who has no pay told what they live on instead
			(p) =>
				p.expectedNetCents || p.lines.reduce((t, l) => t + l.amountCents, 0),
		),
	);
	return pay <= 0
		? 1
		: Math.max(1, 10 ** Math.floor(Math.log10(pay / 200_000)));
}

/** Lower case, without accents nor punctuation, one space between words. Any alphabet. */
export function norm(s: string | null | undefined): string {
	return (s ?? "")
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

export const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

export const clamp = (x: number, lo: number, hi: number) =>
	Math.min(hi, Math.max(lo, x));

export function median(xs: readonly number[]): number {
	if (xs.length === 0) return 0;
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2
		? (s[m] as number)
		: ((s[m - 1] as number) + (s[m] as number)) / 2;
}

/** A finite number or the fallback (guards every ratio against NaN and Infinity). */
export const fin = (x: number, fallback = 0) =>
	Number.isFinite(x) ? x : fallback;

export const ratio = (a: number, b: number) => (b === 0 ? 0 : fin(a / b));

export const round1 = (x: number) => Math.round(fin(x) * 10) / 10;
