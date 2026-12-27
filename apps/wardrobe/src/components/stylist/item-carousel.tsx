import { Button } from "@lifewright/ui/button";
import {
	Carousel,
	CarouselContent,
	CarouselItem,
	useCarousel,
} from "@lifewright/ui/carousel";
import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";

import { ChevronLeftIcon, ChevronRightIcon } from "#/components/icons";
import { PieceImage } from "#/components/piece-image";
import { NoPhoto } from "#/components/slot-icons";
import type { PieceCard } from "#/lib/contract";
import { fullName, useFormat } from "#/lib/format";
import { SIZES } from "#/lib/images";

/** The photo of a card: it opens the piece, in the colour shown. */
export function CardPhoto({
	item,
	sizes,
	className,
}: {
	item: PieceCard;
	sizes: string;
	className?: string;
}) {
	return (
		<Link
			to="/piece/$id"
			params={{ id: item.pieceId }}
			search={{ colour: item.colour }}
			className={cn(
				"relative block aspect-[3/4] w-full overflow-hidden bg-tile",
				className,
			)}
			aria-label={fullName(item)}
		>
			{item.photo ? (
				<PieceImage
					photo={item.photo}
					sizes={sizes}
					className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
				/>
			) : (
				<NoPhoto slot={item.slot} />
			)}
		</Link>
	);
}

/** One piece of a carousel, like a tile of the rack: photo, brand and price, name, the stylist's reason. */
function ItemTile({
	item,
	onUse,
	disabled,
}: {
	item: PieceCard;
	onUse: (item: PieceCard) => void;
	disabled: boolean;
}) {
	const { price } = useFormat();
	return (
		<article className="flex h-full min-w-0 flex-col gap-2">
			<div className="relative">
				<CardPhoto item={item} sizes={SIZES.flatLay} />
				{item.owned && (
					<span className="caps pointer-events-none absolute top-2 left-2 bg-card px-1.5 py-0.5">
						Owned
					</span>
				)}
			</div>
			<div className="flex min-w-0 flex-col gap-0.5">
				<div className="flex items-baseline justify-between gap-2">
					<p className="caps min-w-0 truncate text-muted-foreground">
						{item.brand}
					</p>
					{item.price !== null && (
						<p className="text-sm whitespace-nowrap tabular-nums">
							{price(item.price, item.currency)}
						</p>
					)}
				</div>
				<p className="line-clamp-2 text-sm leading-snug">{item.name}</p>
				<p className="truncate text-xs text-muted-foreground">
					{item.colourName}
				</p>
				{item.reason && (
					<p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
						{item.reason}
					</p>
				)}
			</div>
			<Button
				variant="outline"
				disabled={disabled}
				onClick={() => onUse(item)}
				className="mt-auto min-w-0 px-2"
			>
				<span className="truncate">Use in the look</span>
			</Button>
		</article>
	);
}

/** The row's count and, from 640 px, the arrows (a phone swipes). */
function CarouselHeader({ count }: { count: number }) {
	const { scrollPrev, scrollNext, canScrollPrev, canScrollNext } =
		useCarousel();
	return (
		<div className="flex items-center justify-between">
			<p className="caps text-muted-foreground">
				{count} piece{count === 1 ? "" : "s"}
			</p>
			{(canScrollPrev || canScrollNext) && (
				<div className="hidden gap-1 sm:flex">
					<Button
						variant="outline"
						size="icon"
						onClick={scrollPrev}
						disabled={!canScrollPrev}
						aria-label="Previous pieces"
					>
						<ChevronLeftIcon className="size-4" />
					</Button>
					<Button
						variant="outline"
						size="icon"
						onClick={scrollNext}
						disabled={!canScrollNext}
						aria-label="Next pieces"
					>
						<ChevronRightIcon className="size-4" />
					</Button>
				</div>
			)}
		</div>
	);
}

/**
 * show_pieces: a sideways row of tiles. Two and a bit per row on a phone (the cut tile says it scrolls), fixed 180 px
 * tiles from 640 px. Every box is min-w-0 so the row never widens the thread past the screen.
 */
export function ItemCarousel({
	items,
	onUse,
	disabled,
}: {
	items: PieceCard[];
	onUse: (item: PieceCard) => void;
	disabled: boolean;
}) {
	return (
		<Carousel
			opts={{ align: "start", dragFree: true }}
			className="flex w-full min-w-0 flex-col gap-2"
		>
			<CarouselHeader count={items.length} />
			<CarouselContent className="-ml-3">
				{items.map((item, i) => (
					<CarouselItem
						key={`${item.pieceId}-${i}`}
						className="basis-[42%] pl-3 sm:basis-[180px]"
					>
						<ItemTile item={item} onUse={onUse} disabled={disabled} />
					</CarouselItem>
				))}
			</CarouselContent>
		</Carousel>
	);
}
