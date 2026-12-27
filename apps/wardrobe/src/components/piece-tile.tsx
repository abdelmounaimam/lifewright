import { Button, ButtonBase } from "@lifewright/ui/button";
import { ButtonAnchor, Link } from "@lifewright/ui/link";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ChevronLeftIcon, ChevronRightIcon } from "#/components/icons";
import { PieceImage } from "#/components/piece-image";
import { PieceMenu } from "#/components/piece-menu";
import { SizeLine, SizeRow } from "#/components/size-row";
import { Loading, SkeletonButton, SkeletonLine } from "#/components/skeletons";
import { NoPhoto } from "#/components/slot-icons";
import { Swatches } from "#/components/swatches";
import { photosOf } from "#/lib/colours";
import { inColour, type Piece, slotOf } from "#/lib/contract";
import { useMySizes } from "#/lib/data";
import { fullName, useFormat } from "#/lib/format";
import { preloadImages, SIZES, usePictureOwner } from "#/lib/images";
import {
	morphTarget,
	setMorphTarget,
	useIsMorphTarget,
} from "#/lib/item-transition";
import { isPlainClick } from "#/lib/navigation";

interface Props {
	piece: Piece;
	selected: boolean;
	/** Colour saved in the outfit draft when this piece is the slot's pick. */
	selectedColour?: string | null;
	/** Colour to open on when not picked (the one the search or filters matched); the default one otherwise. */
	colour?: string | null;
	/** Pick this piece in this colour (or unpick it). */
	onSelect: (colour: string | null) => void;
	/** The piece is already picked and another colour is chosen. */
	onColourChange: (colour: string) => void;
	/** Called just before its page opens (the fitting room remembers its slot and filters for Back). */
	onOpen?: () => void;
	/** One of the first tiles on screen: its photo loads right away. */
	priority?: boolean;
	/** Just added: outlined for a moment. */
	highlight?: boolean;
}

/** The rack: two columns on phones, three, then four on wide screens. */
export const PIECE_GRID =
	"grid grid-cols-2 gap-x-3 gap-y-8 sm:gap-x-4 sm:gap-y-10 md:grid-cols-3 2xl:grid-cols-4";

/** A piece on the rack: the photo edge to edge, small caps underneath, no frame. */
export function PieceTile({
	piece,
	selected,
	selectedColour,
	colour: matched,
	onSelect,
	onColourChange,
	onOpen,
	priority,
	highlight,
}: Props) {
	// Back from its page: the tile comes back in the colour and on the photo the page was showing.
	const [back] = useState(() => {
		const t = morphTarget();
		return t?.id === piece.id ? t : null;
	});
	const [ownColour, setOwnColour] = useState<string | null>(
		back
			? back.colour
			: (selectedColour ?? matched ?? piece.colours[0]?.code ?? null),
	);
	const colour = selected && selectedColour ? selectedColour : ownColour;
	const at = inColour(piece, colour);
	const photos = photosOf(at);
	const { price } = useFormat();
	const mySizes = useMySizes();
	const count = photos.length;
	const [index, setIndex] = useState(
		back ? Math.min(back.index, count - 1) : 0,
	);
	const track = useRef<HTMLDivElement>(null);
	const morph = useIsMorphTarget(piece.id);
	const navigate = useNavigate();

	// Before the first paint, so before the View Transition's snapshot: the strip shows the photo it came back on.
	useLayoutEffect(() => {
		const el = track.current;
		if (el && back && back.index > 0)
			el.scrollLeft = Math.min(back.index, count - 1) * el.clientWidth;
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- on arrival only: the person scrolls it afterwards
	}, []);

	/**
	 * Opens the page of the piece. This tile takes the transition names first (flushSync: the DOM must carry them when the
	 * router captures the old page), then the router navigates; lib/item-transition decides on the View Transition.
	 */
	const page = {
		to: "/piece/$id",
		params: { id: piece.id },
		search: { colour: colour ?? undefined },
	} as const;
	const open = (e: React.MouseEvent) => {
		if (!isPlainClick(e)) return;
		e.preventDefault();
		flushSync(() => setMorphTarget({ id: piece.id, colour, index }));
		onOpen?.();
		void navigate(page);
	};

	const owner = usePictureOwner();
	/** A colour about to be shown: fetch its first two photos at tile size. */
	const previewColour = (code: string) =>
		preloadImages(
			photosOf(inColour(piece, code)).slice(0, 2),
			SIZES.tile,
			owner,
		);

	const pickColour = (code: string) => {
		setOwnColour(code);
		setIndex(0);
		if (selected) onColourChange(code);
	};
	/** Photos sit in a native scroll-snap strip: swipe on a phone, arrows and dots elsewhere. */
	const goTo = (i: number) => {
		const el = track.current;
		if (!el) return;
		const target = (i + count) % count;
		el.scrollTo({ left: target * el.clientWidth, behavior: "smooth" });
	};

	return (
		<article
			id={`piece-${piece.id}`}
			data-morph={morph || undefined}
			className={cn(
				"group flex min-w-0 scroll-mt-20 flex-col gap-3 transition-shadow duration-700",
				highlight && "ring-2 ring-foreground ring-offset-4",
			)}
		>
			<div className="relative bg-tile">
				<div
					key={colour ?? "default"}
					ref={track}
					onScroll={(e) => {
						const el = e.currentTarget;
						setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
					}}
					className="vt-photo flex aspect-[3/4] w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain bg-tile [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				>
					{photos.map((photo, i) => (
						<Link
							key={photo.id}
							{...page}
							onClick={open}
							draggable={false}
							className="block h-full w-full shrink-0 snap-center snap-always"
							aria-label={
								i === 0 ? fullName(piece) : `${piece.name}, photo ${i + 1}`
							}
							tabIndex={i === index ? 0 : -1}
						>
							<PieceImage
								photo={photo}
								sizes={SIZES.tile}
								alt={i === 0 ? fullName(piece) : ""}
								priority={priority && i === 0}
								className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
							/>
						</Link>
					))}
					{count === 0 && (
						<Link
							{...page}
							onClick={open}
							draggable={false}
							className="block size-full shrink-0"
							aria-label={fullName(piece)}
						>
							<NoPhoto slot={slotOf(piece.category)} />
						</Link>
					)}
				</div>
				{count > 1 && (
					<>
						<ButtonBase
							onClick={() => goTo(index - 1)}
							className="absolute top-1/2 left-0 hidden -translate-y-1/2 p-2 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 sm:block"
							aria-label="Previous photo"
						>
							<ChevronLeftIcon className="size-5" />
						</ButtonBase>
						<ButtonBase
							onClick={() => goTo(index + 1)}
							className="absolute top-1/2 right-0 hidden -translate-y-1/2 p-2 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 sm:block"
							aria-label="Next photo"
						>
							<ChevronRightIcon className="size-5" />
						</ButtonBase>
						<div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1">
							{photos.map((photo, i) => (
								<ButtonBase
									key={photo.id}
									onClick={() => goTo(i)}
									className={cn(
										"pointer-events-auto h-0.5 w-4 transition",
										i === index ? "bg-primary" : "bg-foreground/20",
									)}
									aria-label={`Photo ${i + 1}`}
								/>
							))}
						</div>
					</>
				)}
				<PieceMenu piece={piece} className="absolute top-2 right-2" />
				{piece.owned && (
					<span className="caps absolute top-2 left-2 bg-card px-1.5 py-0.5">
						Owned
					</span>
				)}
			</div>

			<div className="flex flex-col gap-1">
				<div className="flex flex-wrap items-baseline justify-between gap-x-3">
					<p className="vt-brand caps w-fit max-w-full truncate text-muted-foreground">
						{piece.brand || " "}
					</p>
					<p className="vt-price w-fit text-sm whitespace-nowrap tabular-nums">
						{price(at.price, piece.currency, piece.owned)}
					</p>
				</div>
				<h3 className="vt-name w-fit text-sm leading-snug">
					<Link {...page} onClick={open} className="hover:underline">
						{piece.name}
					</Link>
				</h3>
				<div className="vt-colours w-fit max-w-full">
					{piece.colours.length > 1 ? (
						<Swatches
							piece={piece}
							selected={colour}
							onSelect={pickColour}
							onPreview={previewColour}
							compact
						/>
					) : (
						<p className="text-xs text-muted-foreground">{at.name}</p>
					)}
				</div>
				{/* Phones: one line for the person's size; the whole row stays on its page (and on the tile from 640 px). */}
				<SizeLine
					category={piece.category}
					colour={at}
					mine={mySizes}
					className="sm:hidden"
				/>
				<SizeRow
					category={piece.category}
					sizes={at.sizes}
					mine={mySizes}
					className="max-sm:hidden"
				/>
				{piece.note && (
					<p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground sm:line-clamp-none">
						{piece.note}
					</p>
				)}
			</div>

			<div className="mt-auto grid grid-cols-2 gap-2">
				{at.url ? (
					<ButtonAnchor
						href={at.url}
						target="_blank"
						rel="noreferrer"
						aria-label={`Open the page of ${piece.name}`}
						variant="secondary"
						className="min-w-0 gap-1 px-2 pointer-coarse:px-2"
					>
						<span className="min-w-0 truncate">Page</span>
						<ArrowUpRightIcon className="size-3.5 shrink-0" />
					</ButtonAnchor>
				) : (
					<span />
				)}
				<Button
					onClick={() => onSelect(colour)}
					variant={selected ? "default" : "outline"}
					aria-pressed={selected}
					className="min-w-0 gap-1 px-2 pointer-coarse:px-2"
				>
					<span className="min-w-0 truncate">
						{selected ? "Selected" : "Select"}
					</span>
				</Button>
			</div>
		</article>
	);
}

/** The tile before the rack arrives: same 3:4 photo frame, the text lines, the two buttons. */
export function PieceTileSkeleton() {
	return (
		<div className="flex min-w-0 flex-col gap-3">
			<Skeleton className="aspect-[3/4] w-full" />
			<div className="flex flex-col gap-1">
				<div className="flex items-baseline justify-between gap-x-3">
					<SkeletonLine className="caps" bar="w-16" />
					<SkeletonLine className="text-sm" bar="w-11" />
				</div>
				<SkeletonLine className="text-sm leading-snug" bar="w-4/5" />
				{/* Phones: small chips and the colour on one line, then the size line. */}
				<div className="flex items-center gap-[5px] sm:hidden">
					<Skeleton className="size-4" />
					<Skeleton className="size-4" />
					<Skeleton className="size-4" />
					<SkeletonLine as="span" className="ml-[3px] text-xs" bar="w-12" />
				</div>
				<SkeletonLine className="text-xs leading-4 sm:hidden" bar="w-28" />
				<div className="flex gap-1.5 max-sm:hidden">
					<Skeleton className="size-6" />
					<Skeleton className="size-6" />
					<Skeleton className="size-6" />
				</div>
				<SkeletonLine className="text-xs max-sm:hidden" bar="w-14" />
				<SkeletonLine className="caps" bar="w-20" />
				<SkeletonLine className="text-xs leading-relaxed" bar="w-full" />
				<SkeletonLine className="text-xs leading-relaxed" bar="w-full" />
				<SkeletonLine className="text-xs leading-relaxed" bar="w-2/3" />
			</div>
			<div className="mt-auto grid grid-cols-2 gap-2">
				<SkeletonButton className="h-8 rounded-full pointer-coarse:h-11" />
				<SkeletonButton className="h-8 rounded-full pointer-coarse:h-11" />
			</div>
		</div>
	);
}

/** The rack while it loads: enough tiles to fill the first screen at every width. */
export function PieceGridSkeleton({
	count = 8,
	label = "Loading the rack",
}: {
	count?: number;
	label?: string;
}) {
	return (
		<Loading label={label} className={PIECE_GRID}>
			{Array.from({ length: count }, (_, i) => (
				<PieceTileSkeleton key={i} />
			))}
		</Loading>
	);
}
