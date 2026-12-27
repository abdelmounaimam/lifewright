import { Button, ButtonBase } from "@lifewright/ui/button";
import { ButtonAnchor, ButtonLink } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";
import {
	useCanGoBack,
	useNavigate,
	useParams,
	useRouter,
	useSearch,
} from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { Dock } from "#/components/dock";
import {
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
} from "#/components/icons";
import { PieceImage } from "#/components/piece-image";
import { PieceMenu } from "#/components/piece-menu";
import { SizeRow } from "#/components/size-row";
import { Loading, SkeletonButton, SkeletonLine } from "#/components/skeletons";
import { NoPhoto } from "#/components/slot-icons";
import { AnswerCost } from "#/components/stylist/answer-cost";
import { AskStylistButton } from "#/components/stylist/stylist-entry";
import { Swatches } from "#/components/swatches";
import { photosOf } from "#/lib/colours";
import {
	CATEGORY_LABEL,
	inColour,
	type PiecePhoto,
	SLOTS,
	type SlotId,
	slotOf,
} from "#/lib/contract";
import { useDressingFor, useMySizes, useRoom } from "#/lib/data";
import { useDraft } from "#/lib/draft";
import { fullName, useFormat } from "#/lib/format";
import { isDrawn, preloadImages, SIZES, usePictureOwner } from "#/lib/images";
import { morphTarget, setMorphTarget } from "#/lib/item-transition";
import { useIsDesktop } from "#/lib/shell";

const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** "example.com", for a button. */
const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/**
 * The page of a piece (/piece/$id?colour=): the tile's photo grows into the big one and its name, brand, price and
 * colours glide into place (View Transitions, see lib/item-transition and styles.css); Back runs it the other way.
 * Drawn from the rack already here, those put away included.
 */
export function PiecePage() {
	const { id } = useParams({ from: "/_app/piece/$id" });
	const asked = useSearch({ from: "/_app/piece/$id", select: (s) => s.colour });
	const navigate = useNavigate({ from: "/piece/$id" });
	const router = useRouter();
	const canGoBack = useCanGoBack();
	const { rack, byId } = useRoom();
	const raw = byId.get(id);
	const of = usePictureOwner();
	const guest = useDressingFor() !== null;
	const { price, day } = useFormat();
	const [draft, setDraft] = useDraft();
	const slot = raw ? slotOf(raw.category) : undefined;
	const desktop = useIsDesktop();
	const selected = slot !== undefined && draft[slot] === id;
	// ?colour= first (the tile's), then the one saved in the outfit, then the first of the piece
	const asking = asked ?? (slot && selected ? draft.colours[slot] : undefined);
	const mySizes = useMySizes();
	const colour = raw ? inColour(raw, asking) : null;
	// Opened from a tile: on the photo the tile was showing.
	const [start] = useState(() => {
		const t = morphTarget();
		return t && t.id === id ? t.index : 0;
	});
	const [index, setIndex] = useState(start);
	/** The photo a colour opens on: the tile's one at first, the first photo after a colour change. */
	const [photoStart, setPhotoStart] = useState(start);

	// The tile to shrink back into follows what the page shows: same colour, same photo.
	useLayoutEffect(() => {
		if (raw) setMorphTarget({ id, colour: colour?.code ?? null, index });
	}, [raw, id, colour?.code, index]);

	/** Back to where the page was opened from; a link opened on its own goes to the place of the piece on the rack. */
	const leave = () => {
		if (canGoBack) router.history.back();
		else
			void navigate({
				to: "/",
				search: { slot },
				replace: true,
				resetScroll: false,
			});
	};

	// the place names the page; the piece's own name is the heading under the photo
	const header = (
		<PageHeader
			title={slot ? SLOTS[slot].label : "Fitting room"}
			back="always"
			onBack={leave}
		/>
	);
	if (!rack) return <PiecePageSkeleton header={header} />;
	if (!raw || !colour)
		return (
			<>
				{header}
				<div className="flex flex-col items-start gap-3">
					<p className="text-sm">This piece is not on the rack any more.</p>
					<ButtonLink to="/" variant="outline">
						Back to the fitting room
					</ButtonLink>
				</div>
			</>
		);

	const photos = photosOf(colour);
	const priced = price(colour.price, raw.currency, raw.owned);

	const pickColour = (code: string) => {
		setIndex(0);
		setPhotoStart(0);
		if (selected && slot)
			setDraft((d) => ({ ...d, colours: { ...d.colours, [slot]: code } }));
		void navigate({
			search: { colour: code },
			replace: true,
			resetScroll: false,
		});
	};
	const toggle = () => {
		if (!slot) return;
		setDraft((d) => ({
			...d,
			[slot]: selected ? undefined : id,
			colours: {
				...d.colours,
				[slot]: selected ? undefined : colour.code,
			},
		}));
	};
	const previewColour = (code: string) =>
		preloadImages(photosOf(inColour(raw, code)).slice(0, 2), SIZES.page, of);

	const selectButton = slot && (
		<Button
			size="lg"
			onClick={toggle}
			aria-pressed={selected}
			variant={selected ? "outline" : "default"}
			className="h-12 px-4 pointer-coarse:h-12"
		>
			{selected ? (
				<>
					<CheckIcon className="size-3.5" />
					In the outfit · {SLOTS[slot].label}
				</>
			) : (
				<>Select for {SLOTS[slot].label.toLowerCase()}</>
			)}
		</Button>
	);
	const pageLink = colour.url && (
		<ButtonAnchor
			href={colour.url}
			target="_blank"
			rel="noreferrer"
			variant="outline"
			size="lg"
			className="h-12 px-4 pointer-coarse:h-12"
		>
			{siteOf(colour.url)}
			<ArrowUpRightIcon className="size-3" />
		</ButtonAnchor>
	);

	return (
		<>
			{header}
			<article data-morph className="item-layout grid gap-6 lg:gap-12">
				<div className="-mx-[var(--gutter)] sm:mx-0 lg:sticky lg:top-[calc(var(--header-h)+1rem)] lg:self-start">
					<PiecePhotos
						key={colour.code}
						name={fullName(raw)}
						slot={slotOf(raw.category)}
						photos={photos}
						start={photoStart}
						onIndex={setIndex}
					>
						<PieceMenu
							piece={raw}
							className="absolute top-3 right-3 size-9"
							onRemoved={leave}
						/>
					</PiecePhotos>
				</div>

				<div className="flex min-w-0 flex-col gap-6 px-0 lg:max-w-md lg:pt-1">
					<header className="flex flex-col gap-1.5">
						<p className="caps text-muted-foreground">
							{CATEGORY_LABEL[raw.category]}
							{raw.group && ` · ${raw.group}`}
						</p>
						{raw.brand && (
							<p className="vt-brand caps w-fit max-w-full truncate text-muted-foreground">
								{raw.brand}
							</p>
						)}
						<h2 className="vt-name w-fit text-xl leading-snug sm:text-2xl">
							{raw.name}
						</h2>
						{priced && (
							<p className="vt-price flex w-fit items-baseline gap-2 text-base tabular-nums">
								{priced}
							</p>
						)}
						{/* the page of a shop changes: the price is the one of that day */}
						{raw.url && (
							<p className="text-xs text-muted-foreground">
								Read on {day(raw.readDay)}
							</p>
						)}
						{(raw.owned || raw.away) && (
							<p className="flex gap-1.5 pt-1">
								{raw.owned && (
									<span className="caps bg-primary px-2 py-1 text-primary-foreground">
										Owned
									</span>
								)}
								{raw.away && (
									<span className="caps bg-muted px-2 py-1">Put away</span>
								)}
							</p>
						)}
					</header>

					<section className="flex flex-col gap-2" aria-label="Colour">
						<p className="caps text-muted-foreground">Colour</p>
						<div className="vt-colours w-fit max-w-full">
							{raw.colours.length > 1 ? (
								<Swatches
									piece={raw}
									selected={colour.code}
									onSelect={pickColour}
									onPreview={previewColour}
								/>
							) : (
								<p className="text-sm">{colour.name}</p>
							)}
						</div>
					</section>

					{colour.sizes.length > 0 && (
						<section className="flex flex-col gap-2">
							<p className="caps text-muted-foreground">Sizes</p>
							<SizeRow
								category={raw.category}
								sizes={colour.sizes}
								mine={mySizes}
							/>
						</section>
					)}

					<div className="hidden flex-col gap-2 lg:flex">
						{selectButton}
						{pageLink}
					</div>

					{/* the stylist looks on one's own rack */}
					{!guest && (
						<div className="flex flex-col gap-2">
							<AskStylistButton
								label="What goes with this?"
								text={`What goes with the ${raw.name} in ${colour.name.toLowerCase()}?`}
								context={{ pieceId: id, colour: colour.code }}
							/>
							<AnswerCost />
						</div>
					)}

					{(!guest || raw.note || raw.material || raw.fit || raw.addedBy) && (
						<div className="flex flex-col gap-4 border-t border-foreground/10 pt-5 text-sm leading-relaxed">
							{raw.note && <p>{raw.note}</p>}
							<dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-xs">
								{raw.material && (
									<Detail label="Material">{raw.material}</Detail>
								)}
								{raw.fit && <Detail label="Fit">{raw.fit}</Detail>}
								{/* how often they wear it is theirs to know */}
								{!guest && (
									<Detail label="Outfits">
										{raw.outfits === 0
											? "In none yet"
											: `In ${raw.outfits} outfit${raw.outfits > 1 ? "s" : ""}`}
									</Detail>
								)}
								{raw.addedBy && <Detail label="Added by">{raw.addedBy}</Detail>}
							</dl>
						</div>
					)}
				</div>

				{/* Phones and tablets: the two actions stay at hand, on the tab bar like the fitting room's dock. */}
				{!desktop && (
					<Dock>
						<div
							className={cn(
								"dock bar grid gap-2 px-4 pt-2.5 pb-2.5",
								pageLink && "grid-cols-[auto_minmax(0,1fr)]",
							)}
						>
							{pageLink}
							{selectButton}
						</div>
					</Dock>
				)}
			</article>
		</>
	);
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
	return (
		<>
			<dt className="caps text-muted-foreground">{label}</dt>
			<dd>{children}</dd>
		</>
	);
}

/**
 * The photos: a native scroll-snap strip (swipe on a phone), a tap moves to the next one, arrows and thumbnails on
 * larger screens. The photo the page opens on is first drawn from the tile's copy already in the cache, so the View
 * Transition grows a real photo; the sharper one replaces it once loaded.
 */
function PiecePhotos({
	name,
	slot,
	photos,
	start,
	onIndex,
	children,
}: {
	name: string;
	slot: SlotId;
	photos: PiecePhoto[];
	start: number;
	onIndex: (i: number) => void;
	children?: ReactNode;
}) {
	const track = useRef<HTMLDivElement>(null);
	const count = photos.length;
	const first = Math.max(0, Math.min(start, count - 1));
	const [index, setIndexState] = useState(first);
	const [sharp, setSharp] = useState(() =>
		isDrawn(photos[first]?.id ?? "", SIZES.page),
	);
	const setIndex = (i: number) => {
		setIndexState(i);
		onIndex(i);
	};

	// Before the first paint (and the transition's snapshot): the strip sits on the photo the tile was showing.
	useLayoutEffect(() => {
		const el = track.current;
		if (el && first > 0) el.scrollLeft = first * el.clientWidth;
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- on arrival only: the person scrolls it afterwards
	}, []);

	const goTo = (i: number) => {
		const el = track.current;
		if (!el || count < 2) return;
		el.scrollTo({
			left: ((i + count) % count) * el.clientWidth,
			behavior: reducedMotion() ? "auto" : "smooth",
		});
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="group relative">
				<div
					ref={track}
					onScroll={(e) => {
						const el = e.currentTarget;
						const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
						if (i !== index) setIndex(i);
					}}
					className="vt-photo flex aspect-[3/4] w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain bg-tile [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				>
					{photos.map((photo, i) => (
						<ButtonBase
							key={photo.id}
							onClick={() => goTo(i + 1)}
							tabIndex={-1}
							aria-hidden={i !== index}
							className={cn(
								"relative block h-full w-full shrink-0 snap-center snap-always",
								count > 1 ? "cursor-e-resize" : "cursor-default",
							)}
						>
							{i === first && !sharp && (
								<PieceImage
									photo={photo}
									sizes={SIZES.tile}
									priority
									boxClassName="absolute inset-0"
									className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
								/>
							)}
							<PieceImage
								photo={photo}
								sizes={SIZES.page}
								priority={i === first}
								over={i === first}
								onLoad={i === first ? () => setSharp(true) : undefined}
								alt={`${name}, photo ${i + 1} of ${count}`}
								className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
							/>
						</ButtonBase>
					))}
					{count === 0 && <NoPhoto slot={slot} />}
				</div>
				{count > 1 && (
					<>
						<ButtonBase
							onClick={() => goTo(index - 1)}
							className="absolute top-1/2 left-0 hidden -translate-y-1/2 p-3 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 sm:block"
							aria-label="Previous photo"
						>
							<ChevronLeftIcon className="size-6" />
						</ButtonBase>
						<ButtonBase
							onClick={() => goTo(index + 1)}
							className="absolute top-1/2 right-0 hidden -translate-y-1/2 p-3 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 sm:block"
							aria-label="Next photo"
						>
							<ChevronRightIcon className="size-6" />
						</ButtonBase>
						<div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-1.5 sm:hidden">
							{photos.map((photo, i) => (
								<span
									key={photo.id}
									className={cn(
										"h-0.5 w-5 transition",
										i === index ? "bg-primary" : "bg-foreground/20",
									)}
								/>
							))}
						</div>
						<p
							className="caps pointer-events-none absolute right-3 bottom-3 hidden tabular-nums sm:block"
							aria-live="polite"
						>
							{index + 1} / {count}
						</p>
					</>
				)}
				{children}
			</div>
			{count > 1 && (
				<div className="hidden gap-2 overflow-x-auto [scrollbar-width:none] sm:flex">
					{photos.map((photo, i) => (
						<ButtonBase
							key={photo.id}
							onClick={() => goTo(i)}
							aria-label={`Show photo ${i + 1}`}
							aria-current={i === index}
							className={cn(
								"aspect-[3/4] w-16 shrink-0 bg-tile transition",
								i === index
									? "outline outline-1 -outline-offset-1 outline-foreground"
									: "opacity-60 hover:opacity-100",
							)}
						>
							<PieceImage
								photo={photo}
								sizes={SIZES.thumb}
								className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
							/>
						</ButtonBase>
					))}
				</div>
			)}
		</div>
	);
}

/** While the rack is on its way: the same frame and lines, so nothing moves when it lands. */
export function PiecePageSkeleton({ header }: { header?: ReactNode }) {
	return (
		<>
			{header}
			<Loading
				label="Loading the piece"
				className="item-layout grid gap-6 lg:gap-12"
			>
				<div className="-mx-[var(--gutter)] sm:mx-0">
					<Skeleton className="aspect-[3/4] w-full" />
				</div>
				<div className="flex min-w-0 flex-col gap-6 lg:max-w-md lg:pt-1">
					<div className="flex flex-col gap-1.5">
						<SkeletonLine className="caps" bar="w-28" />
						<SkeletonLine className="caps" bar="w-16" />
						<SkeletonLine
							className="text-xl leading-snug sm:text-2xl"
							bar="w-4/5"
						/>
						<SkeletonLine className="text-base" bar="w-16" />
					</div>
					<div className="flex flex-col gap-2">
						<SkeletonLine className="caps" bar="w-14" />
						<div className="flex gap-1.5">
							<Skeleton className="size-6" />
							<Skeleton className="size-6" />
							<Skeleton className="size-6" />
						</div>
					</div>
					<div className="hidden flex-col gap-2 lg:flex">
						<SkeletonButton className="h-12" />
						<SkeletonButton className="h-12" />
					</div>
					<div className="flex flex-col gap-2 border-t border-foreground/10 pt-5">
						<SkeletonLine className="text-sm" bar="w-full" />
						<SkeletonLine className="text-sm" bar="w-full" />
						<SkeletonLine className="text-sm" bar="w-2/3" />
					</div>
				</div>
			</Loading>
		</>
	);
}
