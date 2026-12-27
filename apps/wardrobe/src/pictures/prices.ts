// The models that make and read pictures, and what they cost: every price of the app is here, in dollars. Google's are
// from its pages in December 2026. OpenAI's were read on 27/12/2026 on developers.openai.com (models, deprecations,
// pricing, image generation). A new model or price is a change of this file and nothing else.

import type { Quality } from "./contract";

const M = 1e-6;

export type Provider = "google" | "openai";

type Prices = {
	/** dollars a token */
	image: { textIn: number; imageIn: number; imageOut: number; textOut: number };
	vision: { in: number; out: number };
};

/** gemini-3.6-flash: a price of launch until 31/12/2026, then twice that. */
const flash = (at: Date) =>
	at < new Date("2027-01-01T00:00:00Z")
		? { in: 0.75 * M, out: 3.75 * M }
		: { in: 1.5 * M, out: 7.5 * M };

export const MODELS: Record<Provider, { image: string; vision: string }> = {
	google: { image: "gemini-nano-banana-3", vision: "gemini-3.6-flash" },
	openai: { image: "gpt-image-2.5-sunburst", vision: "gpt-6.1-terra" },
};

export const pricesOf = (provider: Provider, at = new Date()): Prices =>
	provider === "openai"
		? {
				image: {
					textIn: 5 * M,
					imageIn: 8 * M,
					imageOut: 30 * M,
					textOut: 30 * M,
				},
				vision: { in: 1 * M, out: 5 * M },
			}
		: {
				// every token that goes in has one price, and thinking is billed as text
				image: {
					textIn: 1.5 * M,
					imageIn: 1.5 * M,
					imageOut: 30 * M,
					textOut: 7.5 * M,
				},
				vision: flash(at),
			};

/**
 * Tokens of the picture that comes out: 1K, 2K and 4K for Google (0.034, 0.05 and 0.113 dollars). OpenAI gives the two
 * first, for 1024x1536; it gives none for the size of `high`, which is counted on the high side.
 */
const OUT: Record<Provider, Record<Quality, number>> = {
	google: { low: 1135, medium: 1680, high: 3770 },
	openai: { low: 158, medium: 343, high: 9000 },
};
/** What goes in with a picture: a photo, and the words of the prompt. */
const PHOTO_IN = 1120;
const WORDS_IN = 1800;
/** Thinking before drawing, on the high side. */
const THINKING = 700;
/** Finding the pieces in the picture, for the markers. */
const MARKERS = { in: 1500, out: 700 };

/**
 * What a picture is expected to cost, on the high side: the price that is said. `photosIn`: how many pictures the model
 * is given. The bill is counted from what the provider says it used.
 */
export function expectedUsd(
	provider: Provider,
	quality: Quality,
	photosIn: number,
	at = new Date(),
): number {
	const p = pricesOf(provider, at);
	const usd =
		photosIn * PHOTO_IN * p.image.imageIn +
		WORDS_IN * p.image.textIn +
		(provider === "google" ? THINKING * p.image.textOut : 0) +
		OUT[provider][quality] * p.image.imageOut +
		MARKERS.in * p.vision.in +
		MARKERS.out * p.vision.out;
	return Math.ceil(usd * 1000) / 1000;
}
