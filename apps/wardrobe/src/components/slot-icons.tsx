import { cn } from "@lifewright/ui/utils";
import { type LucideProps, ShirtIcon } from "lucide-react";

import type { SlotId } from "#/lib/contract";

/** Thin outline garments in the lucide style (24 grid, 1.5 stroke). Lucide only ships Shirt and SportShoe. */
function Svg({
	children,
	strokeWidth = 1.5,
	className,
	...rest
}: LucideProps & { children: React.ReactNode }) {
	return (
		<svg
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
			aria-hidden
			{...rest}
		>
			{children}
		</svg>
	);
}

/** Chelsea boot, side view: shaft, heel and a flat sole. */
export function BootIcon(props: LucideProps) {
	return (
		<Svg {...props}>
			<path d="M6 3h5v8.5c0 1 .7 1.8 1.7 2.1l5.6 1.7c1.6.5 2.7 1.6 2.7 3.2V19H3V3.5" />
			<path d="M3 19v1.5h18V19" />
			<path d="M11 6.5c-1.4 0-2.5-.7-2.5-1.8" />
		</Svg>
	);
}

/** Straight trousers: waistband, fly and two legs. */
export function TrousersIcon(props: LucideProps) {
	return (
		<Svg {...props}>
			<path d="M6 3h12l1.5 18h-5L12 9l-2.5 12h-5z" />
			<path d="M6.2 5.5h11.6" />
			<path d="M12 5.5V9" />
		</Svg>
	);
}

/** Rollneck jumper: folded collar, set-in sleeves, ribbed hem and cuffs. */
export function KnitIcon(props: LucideProps) {
	return (
		<Svg {...props}>
			<path d="M9.5 3h5v2.5h-5z" />
			<path d="M9.5 5.5 5 7.5 2.5 18h3l1.5-7V21h10V11l1.5 7h3L19 7.5l-4.5-2" />
			<path d="M7 19h10M2.8 16.5h2.9M18.3 16.5h2.9" />
		</Svg>
	);
}

/** Long coat: notch lapels, buttoned front, reaching the knee. */
export function CoatIcon(props: LucideProps) {
	return (
		<Svg {...props}>
			<path d="M9 2.5 4.5 5 3 21h4.5M15 2.5 19.5 5 21 21h-4.5" />
			<path d="M9 2.5 12 8l3-5.5" />
			<path d="M7.5 21 9 9l3-1 3 1 1.5 12z" />
			<path d="M12 8v13" />
			<path d="M13.2 12.5h.01M13.2 16h.01" />
		</Svg>
	);
}

export const SLOT_ICONS: Record<
	SlotId,
	(props: LucideProps) => React.ReactNode
> = {
	shoes: BootIcon,
	bottom: TrousersIcon,
	base: (p) => <ShirtIcon {...p} />,
	knit: KnitIcon,
	outer: CoatIcon,
};

/** Short names that fit five across a phone dock. */
export const SLOT_SHORT: Record<SlotId, string> = {
	shoes: "Shoes",
	bottom: "Bottom",
	base: "Top",
	knit: "Knit",
	outer: "Coat",
};

/** In place of a photo that does not exist: the drawing of its kind of garment, on the same tile. */
export function NoPhoto({
	slot,
	className,
}: {
	slot: SlotId;
	className?: string;
}) {
	const Icon = SLOT_ICONS[slot];
	return (
		<span
			className={cn(
				"grid size-full place-items-center bg-tile text-muted-foreground/60",
				className,
			)}
		>
			<Icon
				className="size-1/3 max-h-16 min-h-4 max-w-16 min-w-4"
				strokeWidth={1}
			/>
		</span>
	);
}
