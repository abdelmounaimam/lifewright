// The app's generic building blocks: status pills (never colour alone: an icon and a word go with
// it), the glyph tile of list rows, panels, wells, headline figures, meters with a pace marker,
// a segmented control, row lists. Green, amber and red mean a state (on track, watch,
// needs a move) and nothing else (styles.css): the default fill of a bar is the ink, so a calm day
// reads calm.

import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@lifewright/ui/collapsible";
import { CARD_PAD, CARD_PAD_X, SURFACE } from "@lifewright/ui/page";
import { cn } from "@lifewright/ui/utils";
import {
	CheckIcon,
	ChevronDownIcon,
	CircleAlertIcon,
	InfoIcon,
	type LucideIcon,
	MinusIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

// ------------------------------------------------------------------ status

/** The states the app colours: good (green), watch (amber), alert (red), neutral, info (the accent). */
export type StatusLevel = "good" | "watch" | "alert" | "neutral" | "info";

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

/** The ink classes of the tones a figure or a line may take. */
export const TONE = {
	positive: "text-positive",
	negative: "text-negative",
	caution: "text-caution",
	muted: "text-muted-foreground",
	neutral: "",
} as const;
export type Tone = keyof typeof TONE;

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
 * the figure card header of the app: the small muted label right above the figure ("Left today").
 */
export function Figure({
	value,
	unit,
	suffix,
	tone,
	label,
	className,
}: {
	/** the formatted number without its unit ("1,234", "−16", "0.1") */
	value: React.ReactNode;
	/** "kcal", "g", "%"... */
	unit?: React.ReactNode;
	suffix?: React.ReactNode;
	/** "muted": a placeholder figure (nothing typed yet) */
	tone?: "negative" | "caution" | "positive" | "muted";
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
					tone === "muted" && "text-subtle-foreground",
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

// ------------------------------------------------------------------ meters

/**
 * A horizontal bar: `value` 0..1+ filled (capped at the track, an overflow shows as a darker cap),
 * `marker` where you should be today (a thin tick), `projected` where the period ends at this pace
 * (a hollow notch). Coloured by status only when it is not good.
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
		// a native <meter> cannot draw the pace tick and projection notch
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
					title="Projected at this pace"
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
					title="Where you would be by now at plan pace"
					className="-translate-x-1/2 -top-1 -bottom-1 absolute w-0.5 rounded-full bg-foreground"
					style={{ left: pct(marker) }}
				/>
			) : null}
		</div>
	);
}

// ------------------------------------------------------------------ controls

/** The segmented control is @lifewright/ui's (ui-sdk RadioGroup, the --thumb tokens of the base theme). */
export { Segmented } from "@lifewright/ui/segmented";

/**
 * Progressive disclosure: a quiet "Details" toggle, the secondary figures under it. The headline stays
 * on the card; what explains it is one tap away.
 */
export function Disclosure({
	children,
	label = "Details",
	className,
	defaultOpen = false,
}: {
	children: React.ReactNode;
	label?: string;
	className?: string;
	defaultOpen?: boolean;
}) {
	const [open, setOpen] = useState(defaultOpen);
	return (
		<Collapsible
			open={open}
			onOpenChange={setOpen}
			className={cn("flex flex-col", className)}
		>
			<CollapsibleTrigger className="pressable -mx-2 flex min-h-11 items-center gap-1.5 self-start rounded-lg px-2 font-medium text-meta text-muted-foreground transition-colors hover:text-foreground">
				{open ? `Hide ${label.toLowerCase()}` : label}
				<ChevronDownIcon
					aria-hidden="true"
					className={cn(
						"size-4 transition-transform duration-200",
						open && "rotate-180",
					)}
				/>
			</CollapsibleTrigger>
			<CollapsibleContent className="pt-1">
				{open ? children : null}
			</CollapsibleContent>
		</Collapsible>
	);
}

/**
 * A list of rows inside a card, iOS inset grouped: each separator starts at the text column (after the
 * leading tile, `inset` px from the card's left edge) and runs to the card's right edge. Children are
 * the rows (any element); the separators are drawn here, so no screen builds its own `divide-y`.
 */
export function RowList({
	children,
	inset = 64,
	insetSm,
	className,
	as: As = "ul",
}: {
	children: React.ReactNode;
	/** the inset from 640px up, when the card padding grows there (default: same as `inset`) */
	insetSm?: number;
	/** where the line starts, in px from the list's left edge: 64 with a 36px tile, 16 or 20 without */
	inset?: number;
	className?: string;
	as?: "ul" | "div";
}) {
	return (
		<As
			className={cn(
				// focus rings inside the rows are drawn inset: the card clips anything outside
				"flex flex-col [&_:focus-visible]:-outline-offset-2 [&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-0 [&>*+*]:before:left-[var(--row-inset)] sm:[&>*+*]:before:left-[var(--row-inset-sm,var(--row-inset))] [&>*+*]:before:h-px [&>*+*]:before:bg-border",
				className,
			)}
			style={
				{
					"--row-inset": `${inset}px`,
					...(insetSm === undefined
						? {}
						: { "--row-inset-sm": `${insetSm}px` }),
				} as React.CSSProperties
			}
		>
			{children}
		</As>
	);
}

/**
 * The one glyph tile of the app: a soft circle (no ring) with a lucide icon. `sm` (36 px) is the
 * leading slot of every list row (Settings and every list), so the row's text column and RowList's
 * separators (inset 64 px: 16 px padding, the tile, a 12 px gap) line up everywhere; `md` (40 px)
 * heads a detail sheet.
 *
 *   <GlyphTile icon={BellIcon} />
 */
export function GlyphTile({
	icon: Icon,
	className,
	size = "sm",
}: {
	icon: LucideIcon;
	className?: string;
	size?: "sm" | "md";
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"grid shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground",
				size === "sm" ? "size-9 [&_svg]:size-4" : "size-10 [&_svg]:size-4.5",
				className,
			)}
		>
			<Icon />
		</span>
	);
}
