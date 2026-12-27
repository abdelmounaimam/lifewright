import { FlatLay } from "#/components/flat-lay";
import { GeneratingMini } from "#/components/generating-loader";
import { GenerationFailedMini } from "#/components/generation-failed";
import {
	isPictured,
	OUTFIT_SIZES,
	OutfitPhoto,
} from "#/components/outfit-photo";
import { isBeingMade, type Outfit } from "#/lib/contract";
import { PictureOwner } from "#/lib/images";

/** An outfit on a card, whatever its state: its picture, on its way, laid flat, or why there is none. */
export function OutfitImage({
	outfit,
	sizes = OUTFIT_SIZES.card,
	priority,
}: {
	outfit: Outfit;
	/** One of OUTFIT_SIZES. */
	sizes?: string;
	priority?: boolean;
}) {
	if (isPictured(outfit))
		return (
			<OutfitPhoto
				outfit={outfit}
				sizes={sizes}
				className="object-cover"
				priority={priority}
			/>
		);
	if (isBeingMade(outfit)) return <GeneratingMini outfit={outfit} />;
	if (outfit.status === "flat")
		return (
			<PictureOwner value={outfit.styledFor?.id}>
				<FlatLay pieces={outfit.pieces} />
			</PictureOwner>
		);
	return <GenerationFailedMini outfit={outfit} />;
}
