import { Button, ButtonBase } from "@lifewright/ui/button";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { cn } from "@lifewright/ui/utils";
import { useState } from "react";

import { PieceImage } from "#/components/piece-image";
import { SheetTitle } from "#/components/sheet-title";
import { NoPhoto } from "#/components/slot-icons";
import { Swatches } from "#/components/swatches";
import {
	inColour,
	type Outfit,
	type Piece,
	SLOTS,
	type SlotId,
	slotOf,
} from "#/lib/contract";
import { useHome, useMoney } from "#/lib/data";
import { fullName, useFormat } from "#/lib/format";
import { SIZES } from "#/lib/images";
import { MakingNote, refusal } from "#/lib/making";

/**
 * One piece of a picture redrawn as another one of the rack, the person and the rest kept: a new view, beside the
 * picture it starts from.
 */
export function ChangePiece({
	outfit,
	slot,
	busy,
	onChange,
	onClose,
}: {
	outfit: Outfit;
	/** the place to change; null: closed */
	slot: SlotId | null;
	busy: boolean;
	onChange: (choice: {
		slot: SlotId;
		pieceId: string;
		colour: string;
		price: number;
	}) => void;
	onClose: () => void;
}) {
	const { rack } = useHome();
	const money = useMoney();
	const { usd, price: written } = useFormat();
	const [picked, setPicked] = useState<{ piece: Piece; colour: string } | null>(
		null,
	);
	const now = slot ? outfit.pieces.find((p) => p.slot === slot) : undefined;
	const others = slot
		? rack.pieces.filter(
				(p) =>
					slotOf(p.category) === slot &&
					(p.id !== now?.pieceId || p.colours.length > 1),
			)
		: [];
	const price = money.changeUsd;
	const same =
		picked?.piece.id === now?.pieceId && picked?.colour === now?.colour.code;
	const label = slot ? SLOTS[slot].label.toLowerCase() : "";
	return (
		<ResponsiveSheet
			open={slot !== null}
			onOpenChange={(open) => {
				if (open) return;
				setPicked(null);
				onClose();
			}}
			title={
				<SheetTitle>
					{slot === "shoes" ? "Other" : "Another"} {label}.
				</SheetTitle>
			}
			description="Only this piece is redrawn in the picture. The one you have now is kept."
			footer={
				<div className="flex flex-col gap-2">
					<Button
						size="lg"
						disabled={!picked || same || busy || refusal(money, price) !== null}
						onClick={() => {
							if (!picked || !slot || price === null) return;
							onChange({
								slot,
								pieceId: picked.piece.id,
								colour: picked.colour,
								price,
							});
							setPicked(null);
						}}
						className="h-11 w-full"
					>
						Change it{price !== null && ` · ${usd(price)}`}
					</Button>
					<MakingNote price={price} />
				</div>
			}
		>
			{others.length === 0 ? (
				<p className="text-sm text-muted-foreground">
					Nothing else hangs in this place. Add one to the rack first.
				</p>
			) : (
				<ul className="flex flex-col">
					{others.map((piece) => {
						const on = picked?.piece.id === piece.id;
						const at = inColour(piece, on ? picked.colour : null);
						const photo = at.photos[at.ref];
						return (
							<li key={piece.id} className="border-b border-foreground/10">
								<ButtonBase
									aria-pressed={on}
									onClick={() =>
										setPicked({
											piece,
											colour:
												piece.colours.find(
													(c) =>
														piece.id !== now?.pieceId ||
														c.code !== now.colour.code,
												)?.code ?? at.code,
										})
									}
									className="flex w-full items-center gap-3 py-3 text-left"
								>
									<span
										className={cn(
											"size-14 shrink-0 bg-tile",
											on && "ring-1 ring-foreground",
										)}
									>
										{photo ? (
											<PieceImage
												photo={photo}
												sizes={SIZES.thumb}
												className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
											/>
										) : (
											<NoPhoto slot={slotOf(piece.category)} />
										)}
									</span>
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="truncate text-sm">{fullName(piece)}</span>
										<span className="truncate text-xs text-muted-foreground">
											{at.name}
										</span>
									</span>
									<span className="text-sm tabular-nums">
										{written(at.price, piece.currency, piece.owned)}
									</span>
								</ButtonBase>
								{on && piece.colours.length > 1 && (
									<div className="pb-3 pl-17">
										<Swatches
											piece={piece}
											selected={picked.colour}
											onSelect={(colour) => setPicked({ piece, colour })}
											compact
										/>
									</div>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</ResponsiveSheet>
	);
}
