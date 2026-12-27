import {
	type inColour,
	type Piece,
	type PieceColour,
	type PiecePhoto,
	stockInSize,
	type UserSizes,
} from "#/lib/contract";

/** The photos of a colour as they are shown: the garment alone first, then the others as the page had them. */
export function photosOf(at: ReturnType<typeof inColour>): PiecePhoto[] {
	const best = at.photos[at.ref];
	return best ? [best, ...at.photos.filter((p) => p !== best)] : [];
}

const VISIBLE = 6;

/**
 * Colours in display order: the first one of the piece, then the others, those out of stock in the person's size last.
 * `shown` are visible right away, the rest sits behind "+N colours".
 */
export function orderedColours(
	piece: Pick<Piece, "category" | "colours">,
	selected: string | null,
	sizes: UserSizes | null,
) {
	const rank = (c: PieceColour, i: number) =>
		(i === 0 ? 0 : 1) + (stockOf(piece.category, c, sizes) === "out" ? 0.5 : 0);
	const all = piece.colours
		.map((c, i) => ({ c, rank: rank(c, i) }))
		.sort((a, b) => a.rank - b.rank)
		.map(({ c }) => c);
	return {
		all,
		shown: all.filter((c, i) => i < VISIBLE || c.code === selected),
	};
}

/** What the page gave in the person's size; "unknown" while no size is known. */
export const stockOf = (
	category: Piece["category"],
	colour: Pick<PieceColour, "sizes">,
	sizes: UserSizes | null,
) =>
	sizes && colour.sizes.length
		? stockInSize(category, colour.sizes, sizes)
		: "unknown";
