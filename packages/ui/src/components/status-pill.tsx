// The state of something, in a pill: an icon and a word in the colour of the state on its soft ground.
// Colour is never alone. Green, amber and red mean a state and nothing else, so a plain fact (a count,
// a name) is a Badge.
//
//   <StatusPill status="watch">Waits for you</StatusPill>

import {
	CheckIcon,
	CircleAlertIcon,
	InfoIcon,
	type LucideIcon,
	MinusIcon,
	TriangleAlertIcon,
} from "lucide-react";

import { cn } from "../lib/utils";

export type Status = "good" | "watch" | "alert" | "info" | "neutral";

/** The colours and the icon of each state, for a drawing of its own (a dot, a line of text). */
const STATUS: Record<
	Status,
	{ text: string; soft: string; fill: string; icon: LucideIcon }
> = {
	good: {
		text: "text-positive",
		soft: "bg-positive-soft",
		fill: "bg-positive",
		icon: CheckIcon,
	},
	watch: {
		text: "text-caution",
		soft: "bg-caution-soft",
		// the brighter amber: the one of the text reads brown as a dot
		fill: "bg-caution-dot",
		icon: TriangleAlertIcon,
	},
	alert: {
		text: "text-negative",
		soft: "bg-negative-soft",
		fill: "bg-negative",
		icon: CircleAlertIcon,
	},
	info: {
		text: "text-primary-strong",
		soft: "bg-primary-soft",
		fill: "bg-primary",
		icon: InfoIcon,
	},
	neutral: {
		text: "text-muted-foreground",
		soft: "bg-muted",
		fill: "bg-subtle-foreground",
		icon: MinusIcon,
	},
};

function StatusPill({
	status,
	children,
	icon,
	size = "md",
	className,
}: {
	status: Status;
	children: React.ReactNode;
	/** in place of the icon of the state; null: none, for a word that says it all */
	icon?: LucideIcon | null;
	/** md: beside a title; sm: inside a row, beside a name */
	size?: "sm" | "md";
	className?: string;
}) {
	const look = STATUS[status];
	const Icon = icon === undefined ? look.icon : icon;
	return (
		<span
			data-slot="status-pill"
			data-status={status}
			className={cn(
				"inline-flex max-w-full shrink-0 items-center rounded-full font-medium text-caption",
				size === "sm" ? "h-5 gap-0.5 px-1.5" : "h-6 gap-1 px-2",
				look.soft,
				look.text,
				className,
			)}
		>
			{Icon ? (
				<Icon
					className={cn("shrink-0", size === "sm" ? "size-3" : "size-3.5")}
					aria-hidden="true"
					strokeWidth={2.25}
				/>
			) : null}
			<span className="truncate">{children}</span>
		</span>
	);
}

/** The state as a dot (8 px) beside a word that says it. */
function StatusDot({
	status,
	className,
}: {
	status: Status;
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

export { STATUS, StatusDot, StatusPill };
