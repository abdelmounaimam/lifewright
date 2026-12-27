import { cn } from "@lifewright/ui/utils";

import { PieceImage } from "#/components/piece-image";
import { NoPhoto } from "#/components/slot-icons";
import type { OutfitPiece, SlotId } from "#/lib/contract";
import { fullName } from "#/lib/format";
import { SIZES } from "#/lib/images";

/** From the coat to the shoes, as they would be laid on a bed. */
const ORDER: SlotId[] = ["outer", "knit", "base", "bottom", "shoes"];

/**
 * An outfit laid flat: its pieces two by two in the frame a picture would have. What an outfit looks like while no
 * picture of it was made. An odd number gives the first piece the height of two.
 */
export function FlatLay({
	pieces,
	alt,
	className,
	sizes = SIZES.tile,
}: {
	pieces: Pick<OutfitPiece, "slot" | "photo" | "brand" | "name">[];
	/** Names the pieces for a screen reader; left out where a caption already does. */
	alt?: boolean;
	className?: string;
	sizes?: string;
}) {
	const laid = ORDER.flatMap((slot) => pieces.filter((p) => p.slot === slot));
	return (
		<div
			className={cn(
				"grid size-full auto-rows-fr grid-cols-2 gap-[4%] bg-tile p-[5%]",
				className,
			)}
		>
			{laid.map((p, i) => (
				<div
					key={p.slot}
					className={cn(
						"relative min-h-0",
						laid.length % 2 === 1 && i === 0 && "row-span-2",
					)}
				>
					{p.photo ? (
						<PieceImage
							photo={p.photo}
							sizes={sizes}
							alt={alt ? fullName(p) : ""}
							boxClassName="absolute inset-0"
							className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
						/>
					) : (
						<NoPhoto slot={p.slot} className="absolute inset-0" />
					)}
				</div>
			))}
		</div>
	);
}
