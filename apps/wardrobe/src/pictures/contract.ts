// What a picture costs, said before and counted after. Dollars everywhere: it is the currency of the bill.

import { z } from "zod";

export const QUALITIES = ["low", "medium", "high"] as const;
export const Quality = z.enum(QUALITIES);
export type Quality = z.infer<typeof Quality>;

export const QUALITY_LABEL: Record<Quality, { label: string; detail: string }> =
	{
		low: { label: "Draft", detail: "Quick, to compare" },
		medium: { label: "Standard", detail: "For most outfits" },
		high: { label: "Fine", detail: "To keep, or to show" },
	};

export type Money = {
	/** pictures can be made: there is a key. false: the outfit is laid flat, and `keepOutfit` keeps it */
	on: boolean;
	/** pictures are drawn by the app instead of the service, for work on the screens (IMAGE_MOCK=1) */
	mock: boolean;
	/** "2026-12", in the person's time zone */
	month: string;
	/** null: not said yet. It is asked before the first picture, and none is made until then */
	limitUsd: number | null;
	/** billed this month: pictures, markers, screenshots read, photos checked, the failed ones that were billed */
	spentUsd: number;
	/** what the pictures waiting or being made may still cost */
	waitingUsd: number;
	/** null: there is no limit yet to count from */
	leftUsd: number | null;
	/** what one picture is expected to cost, for an outfit of five pieces and their photos: the price to say first */
	priceUsd: Record<Quality, number>;
	/** changing one piece in a picture; null: the provider cannot do it */
	changeUsd: number | null;
};

/**
 * What the person agreed to pay, in dollars: the price that was on the button, or that the assistant said. The
 * service refuses when it would cost more, so a price never changes in silence.
 */
export const agreedUsd = z.number().min(0).max(100);

const cents = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
});
/**
 * "$0.08", for everyone: the bill of the service is in dollars, and to the cent is enough for a person. What is counted
 * keeps every figure.
 */
export const usd = (n: number) =>
	n > 0 && n < 0.005 ? "less than $0.01" : cents.format(n);
/** What is left of a limit, never more than there is. */
export const usdLeft = (n: number) => usd(Math.floor(n * 100 + 1e-6) / 100);

/** More than what was agreed. A price is said to the cent, so it is agreed to the cent. */
export const isMore = (price: number, agreed: number) =>
	Math.round(price * 100) > Math.round(agreed * 100);
