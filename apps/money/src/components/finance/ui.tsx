// An amount in cents, and the words of the states. Green, amber and red mean a financial state and
// nothing else (styles.css).

import type { Status } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";

import { inCurrency } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

const TONE = {
	positive: "text-positive",
	negative: "text-negative",
	caution: "text-caution",
	muted: "text-muted-foreground",
	neutral: "",
} as const;
export type Tone = keyof typeof TONE;

/** An amount given in cents. `whole` drops the cents (headline figures); `signed` adds "+" to a gain. */
export function Money({
	cents,
	currency,
	whole,
	signed,
	tone = "neutral",
	className,
}: {
	cents: number;
	/** when it is not the person's own */
	currency?: string;
	whole?: boolean;
	signed?: boolean;
	tone?: Tone | "auto";
	className?: string;
}) {
	const format = useFormat();
	const { money } = currency ? inCurrency(format, currency) : format;
	const t = tone === "auto" ? (cents > 0 ? "positive" : "neutral") : tone;
	return (
		<span className={cn("amount", TONE[t], className)}>
			{money(cents, { cents: whole ? false : undefined, signed })}
		</span>
	);
}

/** A state said in a word: beside its dot or its icon, never the colour alone. */
export const STATUS_WORD: Record<Status, string> = {
	good: "On track",
	watch: "Watch",
	alert: "Needs a move",
	neutral: "Neutral",
	info: "Info",
};
