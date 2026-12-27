import { Button } from "@lifewright/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogTitle,
} from "@lifewright/ui/dialog";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useEffect, useRef, useState } from "react";

import {
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	HeartIcon,
} from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { OUTFIT_SIZES } from "#/components/outfit-photo";
import {
	LIKE,
	NOPE,
	PieceList,
	ResultMark,
	rowsOf,
} from "#/components/stylist/series-parts";
import type { Outfit, SeriesResult, SeriesTile } from "#/lib/contract";

/** One photo of the board in the viewer. */
export interface ViewerTile {
	tile: SeriesTile;
	outfit: Outfit;
}

const reducedMotion = () =>
	typeof window !== "undefined" &&
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A board's photos full screen: swiped (or arrow keys, or the arrows from 640 px) from one tile to the
 * next, each with its pieces and total, and while the vote is open the big ✗ and ♥ under it. A choice moves on to the
 * next photo, like the public vote; tapping the same one again clears it. Built like the outfit page's viewer
 * (outfit-gallery): a Dialog over the whole screen, a snap track.
 */
export function SeriesViewer({
	tiles,
	index,
	onIndex,
	onClose,
	results,
	onLike,
	onDislike,
}: {
	tiles: ViewerTile[];
	index: number | null;
	onIndex: (i: number) => void;
	onClose: () => void;
	/** Each tile's mark (the draft, or the vote sent). */
	results: Map<string, SeriesResult>;
	/** Absent: read only (the vote is not open, or was sent). */
	onLike?: (tileId: string) => void;
	onDislike?: (tileId: string) => void;
}) {
	const open = index !== null && tiles.length > 0;
	return (
		<Dialog open={open} onOpenChange={(value) => !value && onClose()}>
			<DialogContent
				showCloseButton={false}
				aria-describedby={undefined}
				className="inset-0 top-0 left-0 flex h-full w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-card p-0 ring-0 sm:max-w-none"
			>
				{open && (
					<ViewerBody
						tiles={tiles}
						start={Math.min(index, tiles.length - 1)}
						onIndex={onIndex}
						results={results}
						onLike={onLike}
						onDislike={onDislike}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function ViewerBody({
	tiles,
	start,
	onIndex,
	results,
	onLike,
	onDislike,
}: {
	tiles: ViewerTile[];
	start: number;
	onIndex: (i: number) => void;
	results: Map<string, SeriesResult>;
	onLike?: (tileId: string) => void;
	onDislike?: (tileId: string) => void;
}) {
	const track = useRef<HTMLDivElement | null>(null);
	const placed = useRef(false);
	const advance = useRef(0);
	const [current, setCurrent] = useState(start);
	const shown = (tiles[current] ?? tiles[0]) as ViewerTile;
	const result = results.get(shown.tile.id) ?? "skipped";

	useEffect(() => () => window.clearTimeout(advance.current), []);

	const settle = (i: number) => {
		if (i === current) return;
		setCurrent(i);
		onIndex(i);
	};
	const go = (i: number) => {
		const el = track.current;
		if (!el || i < 0 || i >= tiles.length) return;
		settle(i);
		el.scrollTo({
			left: i * el.clientWidth,
			behavior: reducedMotion() ? "instant" : "smooth",
		});
	};
	// A heart or a cross given (not taken back): the next photo, after a beat to see the mark land.
	const choose = (pick: "like" | "nope") => {
		const id = shown.tile.id;
		const was = results.get(id);
		if (pick === "like") onLike?.(id);
		else onDislike?.(id);
		const cleared =
			pick === "like"
				? was === "liked" ||
					was === "gold" ||
					was === "silver" ||
					was === "bronze"
				: was === "disliked";
		if (cleared || current >= tiles.length - 1) return;
		window.clearTimeout(advance.current);
		advance.current = window.setTimeout(
			() => go(current + 1),
			reducedMotion() ? 0 : 280,
		);
	};
	const liked =
		result === "liked" ||
		result === "gold" ||
		result === "silver" ||
		result === "bronze";

	return (
		<div
			className="flex size-full flex-col"
			onKeyDown={(e) => {
				if (e.key === "ArrowRight") {
					e.preventDefault();
					go(current + 1);
				} else if (e.key === "ArrowLeft") {
					e.preventDefault();
					go(current - 1);
				}
			}}
		>
			<div
				aria-hidden
				className="shrink-0"
				style={{ height: "var(--safe-top)" }}
			/>
			<div className="flex shrink-0 items-center gap-1 border-b border-foreground/10 pr-2 pl-4">
				<DialogTitle className="caps min-w-0 flex-1 truncate py-3.5 font-sans text-[11px] leading-normal">
					{shown.tile.reference ? "Reference" : shown.tile.label}
					{tiles.length > 1 && (
						<span className="text-muted-foreground tabular-nums">
							{" "}
							· {current + 1} / {tiles.length}
						</span>
					)}
				</DialogTitle>
				<DialogClose
					aria-label="Close"
					title="Close"
					render={<Button variant="ghost" size="icon-lg" />}
				>
					<CloseIcon className="size-5" />
				</DialogClose>
			</div>

			<div className="relative min-h-0 flex-1">
				<div
					ref={(el) => {
						track.current = el;
						if (el && !placed.current) {
							placed.current = true;
							el.scrollLeft = start * el.clientWidth;
						}
					}}
					onScroll={(e) => {
						const el = e.currentTarget;
						settle(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
					}}
					className="flex size-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				>
					{tiles.map((t, i) => (
						<Slide
							key={t.tile.id}
							tile={t}
							result={results.get(t.tile.id) ?? "skipped"}
							inert={i !== current}
						/>
					))}
				</div>
				{tiles.length > 1 && (
					<>
						<ArrowButton
							side="left"
							disabled={current === 0}
							onClick={() => go(current - 1)}
						/>
						<ArrowButton
							side="right"
							disabled={current === tiles.length - 1}
							onClick={() => go(current + 1)}
						/>
					</>
				)}
			</div>

			{onLike && onDislike && (
				<div
					className="flex shrink-0 items-center justify-center gap-6 border-t border-foreground/10 pt-3"
					style={{ paddingBottom: "calc(12px + var(--safe-bottom))" }}
				>
					<BigButton
						label="Not for me"
						pressed={result === "disliked"}
						onClick={() => choose("nope")}
					>
						<CloseIcon
							className="size-7"
							style={{ color: NOPE }}
							strokeWidth={2}
						/>
					</BigButton>
					<BigButton
						label="I like it"
						pressed={liked}
						onClick={() => choose("like")}
					>
						<HeartIcon
							className="size-7"
							style={{ color: LIKE }}
							strokeWidth={2}
						/>
					</BigButton>
				</div>
			)}
		</div>
	);
}

/** One tile: the photo, then its pieces (beside it from 640 px). */
function Slide({
	tile,
	result,
	inert,
}: {
	tile: ViewerTile;
	result: SeriesResult;
	inert: boolean;
}) {
	return (
		<div
			inert={inert}
			className="flex size-full shrink-0 snap-center snap-always flex-col gap-4 overflow-y-auto p-3 sm:grid sm:grid-cols-[minmax(0,1fr)_340px] sm:gap-8 sm:overflow-hidden sm:p-6"
		>
			{/* A phone scrolls the photo and the pieces as one column; from 640 px the photo fits its cell (container units). */}
			<div className="flex shrink-0 items-start justify-center sm:min-h-0 sm:[container-type:size]">
				<div className="relative aspect-[2/3] w-full max-w-[calc(58dvh*2/3)] shrink-0 bg-tile sm:m-auto sm:w-[min(100cqw,100cqh*2/3)] sm:max-w-none">
					<OutfitImage outfit={tile.outfit} sizes={OUTFIT_SIZES.page} />
					{tile.tile.reference && (
						<span className="caps absolute top-2 left-2 bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">
							Reference
						</span>
					)}
					<ResultMark
						result={result}
						className="absolute top-2 right-2 size-8"
					/>
				</div>
			</div>
			<SlidePieces tile={tile} />
		</div>
	);
}

function SlidePieces({ tile }: { tile: ViewerTile }) {
	return (
		<div className="flex min-w-0 flex-col gap-2 sm:overflow-y-auto">
			<p className="caps">{tile.tile.label}</p>
			<PieceList pieces={rowsOf(tile.outfit)} />
		</div>
	);
}

function BigButton({
	label,
	pressed,
	onClick,
	children,
}: {
	label: string;
	pressed: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<Toggle
			aria-label={label}
			pressed={pressed}
			title={label}
			onPressedChange={onClick}
			className={cn(
				"flex size-16 items-center justify-center ring-1 ring-foreground transition-transform outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100",
				pressed ? "bg-primary" : "bg-card",
			)}
		>
			{children}
		</Toggle>
	);
}

function ArrowButton({
	side,
	disabled,
	onClick,
}: {
	side: "left" | "right";
	disabled: boolean;
	onClick: () => void;
}) {
	const Icon = side === "left" ? ChevronLeftIcon : ChevronRightIcon;
	return (
		<Button
			variant="outline"
			size="icon-lg"
			aria-label={side === "left" ? "Previous look" : "Next look"}
			disabled={disabled}
			onClick={onClick}
			className={cn(
				"absolute top-1/2 hidden -translate-y-1/2 bg-background disabled:hidden sm:flex",
				// From 640 px the pieces take the right 340 px: the arrows stay on the photo's side.
				side === "left" ? "left-4" : "right-4 sm:right-[388px]",
			)}
		>
			<Icon className="size-5" />
		</Button>
	);
}
