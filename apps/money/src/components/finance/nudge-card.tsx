// A nudge: a fact with a number, one precise move, a deadline, and a
// button for that move. Never more than three on a screen (the engine sorts them).
//
// On Today a nudge is one row: a coloured status icon (no filled circle, never a coloured stripe), the
// move as its title, and a chevron. A tap opens its sheet (nudge-sheet.tsx), which holds the message
// and the buttons. Rows share one card, separated by hairlines set by the list.

import { ButtonBase } from "@lifewright/ui/button";
import { STATUS } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon, SparklesIcon } from "lucide-react";

import type { Nudge } from "#/finance/contract";
import { amountSource } from "#/lib/amounts";
import { glueNumbers, type MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { STATUS_WORD } from "./ui";

/**
 * The title said as the move when the message names exactly one, without its amount (the hero already
 * says how short the month is): "What closes it: take £161 from the Family, travel & gifts envelope
 * (£250 left)." gives "Cover it from Family, travel & gifts". Otherwise the engine's title. Presentation only: the
 * message itself is untouched and still says it in full.
 */
export function actionTitle(nudge: Nudge, f: MoneyFormat): string {
	const m = /What closes it: (take|pay|let) (.+?)(?: \([^)]*\))?\. /.exec(
		`${nudge.message} `,
	);
	if (!m) return nudge.title;
	const amount = new RegExp(`^${amountSource(f)} `, "u");
	let title = nudge.title;
	if (m[1] === "take") {
		// "£161 from the Family, travel & gifts envelope": the envelope's full name, as in the plan
		const place = m[2]
			.replace(amount, "")
			.replace(/^from the (.+) (?:envelope|pot)$/, "from $1")
			.replace(/^from the /, "from ");
		title = `Cover it ${place}`;
	} else if (m[1] === "pay") {
		// "£161 of Sam's catch up after payday (...)" gives "Pay Sam's catch up after payday"
		title = `Pay ${m[2].replace(amount, "").replace(/^of /, "")}`;
	} else if (/^the buffer go down/.test(m[2])) {
		title = "Cover it from the buffer";
	}
	return title.length <= 48 ? title : nudge.title;
}

/** The engine's prose without pointers to another card: on Today the cards sit side by side. */
export const nudgeMessage = (t: string) =>
	glueNumbers(t.replace(/ \(see the shortfall card\)/g, ""));

/** The nudge's state as a coloured icon: a sparkle for a win, else the status icon. */
export function NudgeIcon({
	nudge,
	className,
}: {
	nudge: Nudge;
	className?: string;
}) {
	const s = STATUS[nudge.status];
	const Icon = nudge.win ? SparklesIcon : s.icon;
	return (
		<Icon
			aria-hidden="true"
			className={cn("size-5 shrink-0", s.text, className)}
			strokeWidth={2.25}
		/>
	);
}

/** "Eating out & fun: £8 over" → ["Eating out & fun", "£8 over"]: an overrun nudge reads like a Month row
 *  (the envelope left, the overrun right in the negative colour). Null for any other title. */
export function overTitle(
	title: string,
	f: MoneyFormat,
): [string, string] | null {
	const m = new RegExp(`^(.+): (${amountSource(f)} over)$`, "u").exec(title);
	return m ? [m[1], m[2]] : null;
}

/** One nudge as a list row: icon, the move, a chevron. The whole row opens its sheet. */
export function NudgeRow({
	nudge,
	onOpen,
}: {
	nudge: Nudge;
	onOpen: () => void;
}) {
	const format = useFormat();
	const title = glueNumbers(actionTitle(nudge, format));
	const over = overTitle(title, format);
	return (
		<ButtonBase
			type="button"
			onClick={onOpen}
			aria-haspopup="dialog"
			// an overrun row is said as one phrase: "Needs a move: Eating out & fun, £8 over"
			aria-label={
				over
					? `${STATUS_WORD[nudge.status]}: ${over[0]}, ${over[1]}`
					: undefined
			}
			className="pressable flex min-h-13 w-full items-center gap-3 px-4 py-3 text-left font-medium text-body leading-snug outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted sm:px-5"
		>
			<NudgeIcon nudge={nudge} />
			{over ? (
				<span className="flex min-w-0 flex-1 items-baseline gap-2">
					<span className="min-w-0 flex-1 text-pretty break-words">
						{over[0]}
					</span>
					<span className="amount shrink-0 text-meta text-negative min-[400px]:text-body">
						{over[1]}
					</span>
				</span>
			) : (
				<span className="min-w-0 flex-1 text-pretty">
					<span className="sr-only">
						{nudge.win ? "Win: " : `${STATUS_WORD[nudge.status]}: `}
					</span>
					{title}
				</span>
			)}
			<ChevronRightIcon
				aria-hidden="true"
				className="size-4 shrink-0 text-muted-foreground"
			/>
		</ButtonBase>
	);
}
