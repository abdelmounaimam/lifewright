import { cn } from "@lifewright/ui/utils";

import { OutfitImage } from "#/components/outfit-image";
import { ResultMark } from "#/components/stylist/series-parts";
import type { SeriesResult, StylistBlock } from "#/lib/contract";
import { useOutfits } from "#/lib/data";

type Vote = Extract<StylistBlock, { type: "vote" }>;

/** Medals first, then hearts, crosses, and the tiles without a photo. */
const ORDER: Record<SeriesResult, number> = {
	gold: 0,
	silver: 1,
	bronze: 2,
	liked: 3,
	disliked: 4,
	skipped: 5,
};

/**
 * The person's vote on a series, as their message: the photos in a compact row, each with its medal,
 * heart or cross and its label, in the grey of their bubbles. A snapshot: it reads the same whatever the board does.
 */
export function VoteReceipt({ block }: { block: Vote }) {
	const mine = useOutfits();
	const tiles = [...block.tiles].sort(
		(a, b) => ORDER[a.result] - ORDER[b.result],
	);
	return (
		<div className="flex w-fit max-w-[85%] min-w-0 flex-col gap-2 self-end bg-tile px-3.5 py-2.5 sm:max-w-[75%]">
			<p className="caps">My votes · {block.title}</p>
			<ul className="flex flex-wrap gap-2">
				{tiles.map((t) => {
					const outfit = mine.find((o) => o.id === t.outfitId);
					return (
						<li
							key={t.tileId}
							className={cn(
								"flex w-12 flex-col gap-1",
								t.result === "skipped" && "opacity-50",
							)}
						>
							<span className="relative block aspect-[2/3] w-full overflow-hidden bg-card">
								{outfit &&
									(outfit.status === "done" || outfit.status === "flat") && (
										<OutfitImage outfit={outfit} sizes="48px" />
									)}
								<ResultMark
									result={t.result}
									className="absolute top-0.5 right-0.5 size-5 [&_svg]:size-3.5"
								/>
							</span>
							<span className="line-clamp-2 text-[10px] leading-tight">
								{t.label}
							</span>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
