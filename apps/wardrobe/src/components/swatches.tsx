import { ButtonBase } from "@lifewright/ui/button";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useState } from "react";

import { PieceImage } from "#/components/piece-image";
import { orderedColours, stockOf } from "#/lib/colours";
import { bestPhoto, type Piece, type PieceColour } from "#/lib/contract";
import { useMySizes } from "#/lib/data";
import { SIZES } from "#/lib/images";
import { useIsPhone } from "#/lib/shell";

interface Props {
	piece: Pick<Piece, "category" | "colours">;
	selected: string | null;
	onSelect: (code: string) => void;
	/** Hover or press on a chip: the colour may be shown next, warm its photos. */
	onPreview?: (code: string) => void;
	/**
	 * The tile on phones: 16 px chips on one line with the colour's name (four at most, "+2" for the rest), no "last
	 * sizes" (the tile's size line says it). From 640 px, and on the item page, the full chips.
	 */
	compact?: boolean;
}

/** Square colour chips: the real shade (hex) or a crop of that colour's photo. Colours out of stock in the person's size are struck but can be tried on. */
export function Swatches({
	piece,
	selected,
	onSelect,
	onPreview,
	compact = false,
}: Props) {
	const [open, setOpen] = useState(false);
	const sizes = useMySizes();
	const stock = (c: PieceColour) => stockOf(piece.category, c, sizes);
	const phone = useIsPhone();
	const { shown, all } = orderedColours(piece, selected, sizes);
	if (all.length <= 1) return null;
	// The tile on a phone: small chips, four at most on the colour's line until "+N" opens them all (they then wrap).
	const small = compact && phone;
	const line = small && !open;
	const visible = open ? all : line ? shown.slice(0, 4) : shown;
	const more = all.length - visible.length;
	const current = all.find((c) => c.code === selected);

	return (
		<div
			className={cn(
				"flex flex-col gap-1.5",
				line && "min-w-0 flex-row items-center gap-2",
			)}
		>
			<div
				className={cn(
					"flex flex-wrap items-center gap-1.5",
					small && "gap-[5px]",
					line && "shrink-0 flex-nowrap",
				)}
			>
				{visible.map((c) => (
					<Chip
						key={c.code}
						colour={c}
						active={c.code === selected}
						small={small}
						out={stock(c) === "out"}
						onPreview={() => onPreview?.(c.code)}
						onPick={() => onSelect(c.code)}
					/>
				))}
				{!open && more > 0 && (
					<ButtonBase
						onClick={() => setOpen(true)}
						aria-label={`${more} more colour${more === 1 ? "" : "s"}`}
						className={cn(
							"caps px-1 text-muted-foreground hover:text-foreground",
							small && "px-0.5",
						)}
					>
						+{more}
						{!small && ` colour${more === 1 ? "" : "s"}`}
					</ButtonBase>
				)}
			</div>
			<p
				className={cn(
					"truncate text-xs text-muted-foreground",
					line && "min-w-0",
				)}
			>
				{current && (
					<>
						{current.name}
						{stock(current) === "low" && !small && " · last sizes"}
						{stock(current) === "out" && !small && " · out in your size"}
					</>
				)}
			</p>
		</div>
	);
}

function Chip({
	colour,
	active,
	small,
	out,
	onPick,
	onPreview,
}: {
	colour: PieceColour;
	active: boolean;
	/** 16 px instead of 24 (the tile on phones). */
	small: boolean;
	/** Out of stock in the person's size. */
	out: boolean;
	onPick: () => void;
	onPreview?: () => void;
}) {
	// The garment alone shows the fabric better than a photo of a model.
	const photo = colour.photos[bestPhoto(colour.photos)];
	return (
		// A toggle of the library (aria-pressed): pressing the chosen colour again keeps it (onPick, not the toggle's own
		// state). A colour out of stock in the person's size is struck, and can still be chosen to preview it.
		<Toggle
			pressed={active}
			onPressedChange={() => onPick()}
			onPointerEnter={onPreview}
			onPointerDown={onPreview}
			onFocus={onPreview}
			title={out ? `${colour.name}: out of stock in your size` : colour.name}
			aria-label={
				out ? `${colour.name}, out of stock in your size` : colour.name
			}
			className={cn(
				"relative size-6 shrink-0 overflow-hidden bg-tile ring-1 ring-foreground/15 ring-inset",
				active && "outline outline-1 outline-offset-2 outline-foreground",
				small && "size-4",
				small && active && "outline-offset-[1.5px]",
				"hover:ring-foreground/50",
				out && "opacity-45",
			)}
			style={colour.hex ? { backgroundColor: colour.hex } : undefined}
		>
			{!colour.hex && photo && (
				<PieceImage
					photo={photo}
					sizes={SIZES.thumb}
					className="size-full scale-[2.4] object-cover"
				/>
			)}
			{out && (
				<span
					aria-hidden
					className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.75px),var(--foreground)_calc(50%-0.75px),var(--foreground)_calc(50%+0.75px),transparent_calc(50%+0.75px))]"
				/>
			)}
		</Toggle>
	);
}
