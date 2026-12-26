// A drawing whose regions are buttons: an SVG with an outline drawn underneath (never focusable) and
// regions on top, each a real control built on ui-sdk's Button rendered as an SVG group (role
// "button", one tab stop, Enter and Space press it). A region is named by its label, shows a stroke
// when focused, and reports `aria-pressed` when the map is given a `selected` region. ui-sdk keeps its
// own data-slot ("button") on a region: `data-region` holds the region's id. Colours come only from
// the classes the caller passes and the theme's tokens.

import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import type * as React from "react";

import { cn } from "../lib/utils";

export type FigureRegion = {
	id: string;
	/** the region's accessible name */
	label: string;
	/** SVG path data of its shapes, all drawn as one control */
	paths: string[];
	/** fill and stroke of its shapes (fill-*, stroke-* classes) */
	className?: string;
};

function FigureMap({
	label,
	viewBox,
	outline = [],
	outlineClassName,
	regions,
	onSelect,
	selected,
	className,
	style,
}: {
	/** the accessible name of the drawing */
	label: string;
	viewBox: string;
	/** shapes drawn under the regions, decoration only */
	outline?: string[];
	outlineClassName?: string;
	regions: readonly FigureRegion[];
	onSelect: (id: string) => void;
	/** the region shown as pressed; given, every region reports `aria-pressed` */
	selected?: string | null;
	className?: string;
	style?: React.CSSProperties;
}) {
	return (
		<svg
			data-slot="figure-map"
			role="group"
			aria-label={label}
			viewBox={viewBox}
			className={cn("block h-auto max-w-full select-none", className)}
			style={style}
		>
			{outline.length ? (
				<g aria-hidden="true" className={cn("fill-muted", outlineClassName)}>
					{outline.map((d, i) => (
						// oxlint-disable-next-line react/no-array-index-key -- shapes have no identity of their own
						<path key={i} d={d} />
					))}
				</g>
			) : null}
			{regions.map((r) => (
				<ButtonPrimitive
					key={r.id}
					data-region={r.id}
					aria-label={r.label}
					aria-pressed={selected === undefined ? undefined : selected === r.id}
					onClick={() => onSelect(r.id)}
					className={cn(
						"cursor-pointer outline-none transition-[opacity,stroke-width] [stroke-linejoin:round] hover:opacity-85 focus-visible:stroke-foreground focus-visible:[stroke-width:3] aria-pressed:stroke-foreground aria-pressed:[stroke-width:2.5]",
						r.className,
					)}
					render={<g />}
				>
					{r.paths.map((d, i) => (
						// oxlint-disable-next-line react/no-array-index-key -- shapes have no identity of their own
						<path key={i} d={d} vectorEffect="non-scaling-stroke" />
					))}
					{/* an unseen rim that takes taps too: a region's shapes have thin gaps between them (the two
					    halves of one shape), where a finger aimed at the middle would press nothing */}
					{r.paths.map((d, i) => (
						<path
							// oxlint-disable-next-line react/no-array-index-key -- shapes have no identity of their own
							key={`rim ${i}`}
							d={d}
							className="[pointer-events:stroke] fill-none stroke-transparent [stroke-dasharray:none] [stroke-width:4]"
						/>
					))}
				</ButtonPrimitive>
			))}
		</svg>
	);
}

export { FigureMap };
