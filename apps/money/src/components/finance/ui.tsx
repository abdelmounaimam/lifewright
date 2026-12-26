// Small pieces shared by the finance screens: amounts in cents, status pills (never colour alone: an
// icon and a word go with it), panels, meters with a pace marker, progress rings.
// Green, amber and red mean a financial state and nothing else (styles.css): the default fill of a bar
// is the ink, so a calm month reads calm.

import { CARD_PAD, CARD_PAD_X, SURFACE } from "@lifewright/ui/page";
import { cn } from "@lifewright/ui/utils";
import {
	CheckIcon,
	CircleAlertIcon,
	InfoIcon,
	MinusIcon,
	TriangleAlertIcon,
} from "lucide-react";

import type { StatusLevel } from "#/finance/contract";
import { inCurrency } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

// ------------------------------------------------------------------ amounts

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

// ------------------------------------------------------------------ status

export const STATUS: Record<
	StatusLevel,
	{
		text: string;
		soft: string;
		fill: string;
		label: string;
		icon: typeof CheckIcon;
	}
> = {
	good: {
		text: "text-positive",
		soft: "bg-positive-soft",
		fill: "bg-positive",
		label: "On track",
		icon: CheckIcon,
	},
	watch: {
		text: "text-caution",
		soft: "bg-caution-soft",
		// the brighter amber: the text tone reads brown as a dot
		fill: "bg-caution-dot",
		label: "Watch",
		icon: TriangleAlertIcon,
	},
	alert: {
		text: "text-negative",
		soft: "bg-negative-soft",
		fill: "bg-negative",
		label: "Needs a move",
		icon: CircleAlertIcon,
	},
	neutral: {
		text: "text-muted-foreground",
		soft: "bg-muted",
		fill: "bg-subtle-foreground",
		label: "Neutral",
		icon: MinusIcon,
	},
	info: {
		text: "text-primary-strong",
		soft: "bg-primary-soft",
		fill: "bg-primary",
		label: "Info",
		icon: InfoIcon,
	},
};

/** A small pill: icon + word in the state's colour on its soft background. */
export function StatusPill({
	status,
	children,
	className,
	size = "md",
}: {
	status: StatusLevel;
	children?: React.ReactNode;
	className?: string;
	/** sm: inside a row or beside a name; md: beside a card title */
	size?: "sm" | "md";
}) {
	const s = STATUS[status];
	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center rounded-full font-medium",
				size === "sm"
					? "h-5 gap-0.5 px-1.5 text-caption"
					: "h-6 gap-1 px-2 text-caption",
				s.soft,
				s.text,
				className,
			)}
		>
			<s.icon
				className={size === "sm" ? "size-3" : "size-3.5"}
				aria-hidden="true"
				strokeWidth={2.25}
			/>
			{children ?? s.label}
		</span>
	);
}

/**
 * The status dot (8px) beside a label or a row: the state's fill colour (caution uses its brighter dot
 * amber). Decorative: the word next to it carries the meaning.
 */
export function StatusDot({
	status,
	className,
}: {
	status: StatusLevel;
	className?: string;
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"size-2 shrink-0 rounded-full",
				STATUS[status].fill,
				className,
			)}
		/>
	);
}

// ------------------------------------------------------------------ surfaces

/**
 * A headline figure: the amount in `text-figure`, its unit and an optional suffix ("/ day", "left") one step
 * smaller and muted. The one way to show a big amount in a sheet, a card or a hero line. With `label`,
 * the figure card header of the app: the small muted label right above the figure ("Safe to spend").
 */
export function Figure({
	value,
	unit,
	suffix,
	tone,
	label,
	className,
}: {
	/** the formatted number ("£1,234", "−16", "0.1"): figureParts of src/lib/amounts.ts takes it apart */
	value: React.ReactNode;
	/** what is written after the number: "€", "%", "months" */
	unit?: React.ReactNode;
	suffix?: React.ReactNode;
	tone?: "negative" | "caution" | "positive";
	/** the small muted label above the figure (a figure card's header) */
	label?: React.ReactNode;
	className?: string;
}) {
	const figure = (
		<p
			className={cn(
				"flex flex-wrap items-baseline gap-x-1.5",
				!label && className,
			)}
		>
			<span
				className={cn(
					"amount font-semibold text-figure",
					tone === "negative" && "text-negative",
					tone === "caution" && "text-caution",
					tone === "positive" && "text-positive",
				)}
			>
				{value}
			</span>
			{unit ? (
				<span className="font-medium text-muted-foreground text-title">
					{unit}
				</span>
			) : null}
			{suffix ? (
				<span className="text-body text-muted-foreground">{suffix}</span>
			) : null}
		</p>
	);
	if (!label) return figure;
	return (
		<div className={cn("flex min-w-0 flex-col gap-1", className)}>
			<p className="text-meta text-muted-foreground">{label}</p>
			{figure}
		</div>
	);
}

/**
 * The filter chip of the app (Activity's active filters, "To review" when on, any toggle pill): a 44px
 * pill (40 on desktop), filled, never outlined. Active: the primary soft fill with primary text (what
 * is on, and tapping it changes it); idle: the secondary fill. Status colours never mark a chip.
 */
export function chipClass(active = false) {
	return cn(
		"pressable inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 font-medium text-meta outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring lg:h-10",
		active
			? "bg-primary-soft text-primary dark:text-primary-strong"
			: "bg-secondary text-secondary-foreground hover:bg-muted",
	);
}

/** The one inset block (a figure, a summary, a short list inside a card or a sheet): filled, no ring.
 *  Never nest a Panel or another Well inside it. */
export function Well({
	children,
	className,
	as: As = "div",
}: {
	children: React.ReactNode;
	className?: string;
	as?: "div" | "section" | "dl" | "ul";
}) {
	return (
		<As className={cn("rounded-xl bg-muted/60 p-3", className)}>{children}</As>
	);
}

/** A card with an optional title row. */
export function Panel({
	title,
	description,
	action,
	children,
	className,
	bodyClassName,
	as: As = "section",
	id,
}: {
	title?: React.ReactNode;
	description?: React.ReactNode;
	action?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
	bodyClassName?: string;
	as?: "section" | "div" | "article";
	id?: string;
}) {
	return (
		<As
			id={id}
			className={cn(SURFACE, "flex min-w-0 flex-col", className)}
			aria-labelledby={id && title ? `${id}-title` : undefined}
		>
			{title || action ? (
				<div
					className={cn(
						"flex min-h-12 items-start justify-between gap-3 pt-4 sm:pt-5",
						CARD_PAD_X,
					)}
				>
					<div className="flex min-w-0 flex-col gap-0.5">
						{title ? (
							<h2
								id={id ? `${id}-title` : undefined}
								className="font-semibold text-body tracking-tight"
							>
								{title}
							</h2>
						) : null}
						{description ? (
							<p className="text-pretty text-meta text-muted-foreground">
								{description}
							</p>
						) : null}
					</div>
					{action ? (
						<div className="flex shrink-0 items-center gap-2">{action}</div>
					) : null}
				</div>
			) : null}
			{/* CARD_PAD, with a shorter top under a title row */}
			<div
				className={cn(
					title || action ? cn(CARD_PAD_X, "pt-3 pb-4 sm:pb-5") : CARD_PAD,
					bodyClassName,
				)}
			>
				{children}
			</div>
		</As>
	);
}

/** A small caps-like label over a figure. */
export function Eyebrow({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<p
			className={cn(
				"font-medium text-caption text-muted-foreground uppercase tracking-[0.08em]",
				className,
			)}
		>
			{children}
		</p>
	);
}

// ------------------------------------------------------------------ meters

/**
 * A horizontal bar: `value` 0..1+ filled (capped at the track, an overflow shows as a darker cap),
 * `marker` where you should be today (a thin tick), `projected` where the month ends at this pace (a
 * hollow notch). Coloured by status only when it is not good.
 */
export function Meter({
	value,
	marker,
	projected,
	status = "good",
	label,
	className,
	size,
	height,
}: {
	value: number;
	marker?: number | null;
	projected?: number | null;
	status?: StatusLevel;
	label: string;
	className?: string;
	/** the two bar thicknesses of the app: row (inside a list row, 4px) or hero (under a sheet or card figure, 8px) */
	size?: "row" | "hero";
	/** legacy: an explicit height class; prefer `size` */
	height?: string;
}) {
	const barHeight = height ?? (size === "row" ? "h-1" : "h-2");
	const pct = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%`;
	const fill =
		status === "watch"
			? "bg-caution-dot"
			: status === "alert"
				? "bg-negative"
				: status === "neutral"
					? "bg-subtle-foreground/60"
					: "bg-foreground/65 dark:bg-foreground/60";
	return (
		// biome-ignore lint/a11y/useSemanticElements: a native <meter> cannot draw the pace tick and projection notch
		<div
			role="meter"
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(Math.max(0, value) * 100)}
			className={cn("relative w-full", className)}
		>
			<div
				className={cn(
					"relative overflow-hidden rounded-full bg-foreground/8",
					barHeight,
				)}
			>
				<div
					className={cn(
						"absolute inset-y-0 left-0 rounded-full transition-[width] duration-500",
						fill,
					)}
					style={{ width: pct(value) }}
				/>
			</div>
			{projected !== null &&
			projected !== undefined &&
			projected > value + 0.01 ? (
				<span
					aria-hidden="true"
					title="Projected at the end of the month"
					className={cn(
						"-translate-x-1/2 -translate-y-1/2 absolute top-1/2 size-2.5 rounded-full border-2 bg-card",
						// a projected overrun is red whatever the pace status (one writing per fact)
						projected > 1 ? "border-negative" : "border-foreground/50",
					)}
					style={{ left: pct(projected) }}
				/>
			) : null}
			{marker !== null && marker !== undefined ? (
				<span
					aria-hidden="true"
					title="Where you would be today at plan pace"
					className="-translate-x-1/2 -top-1 -bottom-1 absolute w-0.5 rounded-full bg-foreground"
					style={{ left: pct(marker) }}
				/>
			) : null}
		</div>
	);
}

/** A progress ring (0..1), with children in its middle. */
export function Ring({
	value,
	size = 64,
	stroke = 6,
	status = "good",
	children,
	label,
	className,
}: {
	value: number;
	size?: number;
	stroke?: number;
	status?: StatusLevel;
	children?: React.ReactNode;
	label: string;
	className?: string;
}) {
	const r = (size - stroke) / 2;
	const c = 2 * Math.PI * r;
	const v = Math.max(0, Math.min(1, value));
	const color =
		status === "watch"
			? "var(--caution-dot)"
			: status === "alert"
				? "var(--negative)"
				: status === "neutral"
					? "var(--subtle-foreground)"
					: "var(--primary)";
	return (
		<div
			role="img"
			aria-label={label}
			className={cn("relative grid shrink-0 place-items-center", className)}
			style={{ width: size, height: size }}
		>
			<svg width={size} height={size} className="-rotate-90" aria-hidden="true">
				<circle
					cx={size / 2}
					cy={size / 2}
					r={r}
					fill="none"
					stroke="color-mix(in oklab, var(--foreground) 10%, transparent)"
					strokeWidth={stroke}
				/>
				<circle
					cx={size / 2}
					cy={size / 2}
					r={r}
					fill="none"
					stroke={color}
					strokeWidth={stroke}
					strokeLinecap="round"
					strokeDasharray={c}
					strokeDashoffset={c * (1 - v)}
					style={{ transition: "stroke-dashoffset 600ms var(--ease-standard)" }}
				/>
			</svg>
			<div className="absolute inset-0 grid place-items-center">{children}</div>
		</div>
	);
}

// ------------------------------------------------------------------ controls

/** A label + value row (a definition list item). */
export function Row({
	label,
	children,
	className,
	strong,
}: {
	label: React.ReactNode;
	children: React.ReactNode;
	className?: string;
	strong?: boolean;
}) {
	return (
		<div
			className={cn(
				"flex min-h-9 items-baseline justify-between gap-4 py-1.5 text-body",
				strong && "font-semibold",
				className,
			)}
		>
			<dt className={cn("min-w-0", !strong && "text-muted-foreground")}>
				{label}
			</dt>
			<dd className="shrink-0 text-right">{children}</dd>
		</div>
	);
}
