import { storageKey } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Skeleton } from "@lifewright/ui/skeleton";
import { Spinner } from "@lifewright/ui/spinner";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { GeneratingMini } from "#/components/generating-loader";
import { GenerationFailedMini } from "#/components/generation-failed";
import { ChevronDownIcon, CloseIcon, HeartIcon } from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { PieceImage } from "#/components/piece-image";
import { NoPhoto } from "#/components/slot-icons";
import { AnswerCost } from "#/components/stylist/answer-cost";
import { ACTION } from "#/components/stylist/look-card";
import {
	LIKE,
	Medal,
	NOPE,
	ResultMark,
} from "#/components/stylist/series-parts";
import {
	SeriesViewer,
	type ViewerTile,
} from "#/components/stylist/series-viewer";
import {
	type SeriesResult,
	type SeriesVote,
	SLOT_IDS,
	type StylistBlock,
	type StylistLook,
	type StylistSeries,
} from "#/lib/contract";
import { useOutfits } from "#/lib/data";
import { fullName, useFormat } from "#/lib/format";
import { MakingNote, refusal, useMaking } from "#/lib/making";
import { useKept } from "#/lib/stored";
import {
	cleanVote,
	emptyVote,
	parseVote,
	podiumOpen,
	readyToVote,
	receiptOf,
	resultOf,
	type TileState,
	tapPodium,
	tileOutfitId,
	tileState,
	toggleDislike,
	toggleLike,
	untried,
	voteComplete,
	winnerOf,
} from "#/lib/stylist-series";
import { trySeries } from "#/stylist/stylist.functions";

/*
 * propose_series: one board of looks in the thread, each tile changing one thing. It changes
 * state where it is: proposed (each look's pieces, "Make them all"), generating (each tile follows its look, then its
 * outfit, and the photos arrive one by one), ready (♥ and ✗ under each photo, the top three by taps, "Send my votes"),
 * voted (the medals and crosses, read only). Once a newer board is in the thread it folds into one row.
 */

interface BoardProps {
	series: StylistSeries;
	looks: Map<string, StylistLook>;
	/** Sends the vote as the person's message; true once it went. */
	onVote: (
		seriesId: string,
		vote: SeriesVote,
		receipt: Extract<StylistBlock, { type: "vote" }>,
	) => Promise<boolean>;
	/** No new message can go now (a run is going, the conversation is full, the limit is reached). */
	locked: boolean;
	/** A newer board is further down the thread: this one shows as a row until tapped. */
	folded: boolean;
}

export function SeriesBoard(props: BoardProps) {
	const [opened, setOpened] = useState(false);
	if (props.folded && !opened)
		return <FoldedBoard {...props} onOpen={() => setOpened(true)} />;
	return (
		<Board
			{...props}
			onFold={props.folded ? () => setOpened(false) : undefined}
		/>
	);
}

/** While the thread is there but this series is not yet (a series event lost before a refetch). */
export function SeriesBoardSkeleton() {
	return <Skeleton className="h-80 w-full" />;
}

// ---------- The vote draft, kept for the tab ----------

const draftKey = (seriesId: string) => storageKey(`series-vote-${seriesId}`);

/**
 * The vote being chosen: in the component, and in sessionStorage so a reload does not lose it. Changes are given as
 * functions of the draft before them, so quick taps never undo each other.
 */
function useVoteDraft(seriesId: string) {
	const [vote, setVote] = useKept<SeriesVote>(() => {
		try {
			return parseVote(sessionStorage.getItem(draftKey(seriesId)));
		} catch {
			return emptyVote();
		}
	}, emptyVote());
	const touched = useRef(false);
	useEffect(() => {
		// Nothing written until the person taps: a board opened and left keeps no empty draft.
		if (!touched.current) return;
		try {
			sessionStorage.setItem(draftKey(seriesId), JSON.stringify(vote));
		} catch {
			/* private mode, storage full: the draft stays in memory */
		}
	}, [seriesId, vote]);
	const change = (next: (vote: SeriesVote) => SeriesVote) => {
		touched.current = true;
		setVote(next);
	};
	const clear = () => {
		touched.current = false;
		try {
			sessionStorage.removeItem(draftKey(seriesId));
		} catch {
			/* nothing kept */
		}
	};
	return { vote, change, clear };
}

// ---------- Tiles ----------

/** Each tile with its look, its outfit and where it stands: the outfits are the app's own, live. */
function useTiles(series: StylistSeries, looks: Map<string, StylistLook>) {
	const outfits = useOutfits();
	return series.tiles.map((tile) => {
		const look = tile.lookId ? looks.get(tile.lookId) : undefined;
		const outfitId = tileOutfitId(tile, looks);
		const outfit = outfitId
			? outfits.find((o) => o.id === outfitId)
			: undefined;
		return {
			tile,
			look,
			outfit,
			state: tileState(tile, look, outfit, series.status),
		};
	});
}

type Tile = ReturnType<typeof useTiles>[number];

/** Two across a phone, three from 640 px; four for a board of four or eight, so no row is left with one tile. */
const gridCols = (n: number) =>
	cn("grid-cols-2", n === 4 || n === 8 ? "sm:grid-cols-4" : "sm:grid-cols-3");

function Board({
	series,
	looks,
	onVote,
	locked,
	onFold,
}: Omit<BoardProps, "folded"> & { onFold?: () => void }) {
	const tiles = useTiles(series, looks);
	const { money, busy, make, dialog } = useMaking();
	const { usd } = useFormat();
	const [sending, setSending] = useState(false);
	const { vote: draft, change, clear } = useVoteDraft(series.id);
	const [viewer, setViewer] = useState<number | null>(null);

	const voted = series.status === "voted";
	const states = tiles.map((t) => t.state);
	const voting = !voted && readyToVote(states);
	const ready = tiles.filter(
		(t): t is Tile & { state: Extract<TileState, { kind: "ready" }> } =>
			t.state.kind === "ready",
	);
	const readyIds = ready.map((t) => t.tile.id);
	const vote = voted ? (series.vote ?? emptyVote()) : draft;
	const results = new Map<string, SeriesResult>(
		series.tiles.map((t) => [t.id, resultOf(vote, t.id)]),
	);
	const count = untried(series, looks);
	// the price of a draft, for each look of the board that has none
	const cost = count * money.priceUsd.low;
	const refused = refusal(money, cost);
	const failed = tiles.filter((t) => t.state.kind === "failed").length;
	const drawing = tiles.filter((t) => t.state.kind === "generating").length;
	const left = readyIds.filter(
		(id) => !vote.liked.includes(id) && !vote.disliked.includes(id),
	).length;
	const complete = voteComplete(vote, readyIds);

	const generate = () =>
		make(() =>
			trySeries({ data: { id: series.id, quality: "low", agreedUsd: cost } }),
		);
	const send = async () => {
		const mine = cleanVote(vote, readyIds);
		setSending(true);
		if (await onVote(series.id, mine, receiptOf(series, mine, looks))) clear();
		setSending(false);
	};
	const viewerTiles: ViewerTile[] = ready.map((t) => ({
		tile: t.tile,
		outfit: t.state.outfit,
	}));

	return (
		<section
			aria-label={`Round: ${series.title}`}
			className="w-full min-w-0 border border-foreground"
		>
			<header className="flex items-start justify-between gap-3 border-b border-foreground/10 px-4 py-3">
				<div className="min-w-0">
					<h3 className="caps">{series.title}</h3>
					<p className="text-sm text-muted-foreground">{series.axis}</p>
				</div>
				{onFold ? (
					<Button
						variant="link"
						size="xs"
						onClick={onFold}
						className="shrink-0 px-0"
					>
						Fold
					</Button>
				) : (
					<p className="caps shrink-0 py-0.5 text-muted-foreground tabular-nums">
						{voted ? "Voted" : `${series.tiles.length} looks`}
					</p>
				)}
			</header>

			<ul className={cn("grid gap-x-3 gap-y-5 p-4", gridCols(tiles.length))}>
				{tiles.map((t) => (
					<BoardTile
						key={t.tile.id}
						tile={t}
						result={results.get(t.tile.id) ?? "skipped"}
						voting={voting}
						voted={voted}
						onOpen={() => setViewer(readyIds.indexOf(t.tile.id))}
						onLike={() => change((v) => toggleLike(v, t.tile.id))}
						onDislike={() => change((v) => toggleDislike(v, t.tile.id))}
					/>
				))}
			</ul>

			{!voted && (
				<div className="flex flex-col gap-3 px-4 pb-4">
					{series.status === "proposed" && count > 0 && (
						<div className="flex flex-col gap-1.5">
							{refused === null && (
								<Button
									size="lg"
									onClick={generate}
									disabled={busy}
									className={cn(ACTION, "sm:w-fit")}
								>
									{busy && <Spinner aria-hidden />}
									Make them all · {count} draft{count === 1 ? "" : "s"} ·{" "}
									{usd(cost)}
								</Button>
							)}
							<MakingNote price={cost} />
						</div>
					)}
					{series.status === "generating" && drawing > 0 && (
						<p className="flex items-center gap-2 text-sm" role="status">
							<Spinner aria-hidden />
							{ready.length} of {tiles.length - failed} ready
						</p>
					)}
					{dialog}

					{voting && podiumOpen(vote) && (
						<PodiumPicker
							tiles={ready.filter((t) => vote.liked.includes(t.tile.id))}
							podium={vote.podium}
							onTap={(id) => change((v) => tapPodium(v, id))}
						/>
					)}
					{voting && <AnswerCost />}
					{voting && (
						<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
							<Button
								size="lg"
								onClick={() => void send()}
								disabled={!complete || locked || sending}
								className={cn(ACTION, "sm:w-fit")}
							>
								{sending && <Spinner aria-hidden />}
								Send my votes
							</Button>
							<p className="text-xs text-muted-foreground">
								{!complete
									? `A heart or a cross on each photo · ${left} to go`
									: locked
										? "Once the stylist has finished"
										: vote.liked.length >= 2 && vote.podium.length === 0
											? "The top 3 is optional"
											: null}
							</p>
						</div>
					)}
				</div>
			)}

			<SeriesViewer
				tiles={viewerTiles}
				index={viewer}
				onIndex={setViewer}
				onClose={() => setViewer(null)}
				results={results}
				onLike={voting ? (id) => change((v) => toggleLike(v, id)) : undefined}
				onDislike={
					voting ? (id) => change((v) => toggleDislike(v, id)) : undefined
				}
			/>
		</section>
	);
}

/** One tile: its picture for the state it is in, the label, and ♥ ✗ while the vote is open. */
function BoardTile({
	tile: t,
	result,
	voting,
	voted,
	onOpen,
	onLike,
	onDislike,
}: {
	tile: Tile;
	result: SeriesResult;
	voting: boolean;
	voted: boolean;
	onOpen: () => void;
	onLike: () => void;
	onDislike: () => void;
}) {
	const { tile, state } = t;
	const crossed = result === "disliked";
	const liked =
		result === "liked" ||
		result === "gold" ||
		result === "silver" ||
		result === "bronze";
	return (
		<li className="flex min-w-0 flex-col gap-2">
			<div
				className={cn(
					"relative aspect-[2/3] w-full overflow-hidden bg-tile",
					voted && crossed && "opacity-45",
				)}
			>
				<TilePicture tile={t} onOpen={onOpen} />
				{tile.reference && (
					<span className="caps pointer-events-none absolute top-1.5 left-1.5 bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">
						Reference
					</span>
				)}
				{(voting || voted) && state.kind === "ready" && (
					<ResultMark
						result={result}
						className="pointer-events-none absolute top-1.5 right-1.5"
					/>
				)}
			</div>
			<p className="line-clamp-2 text-sm leading-snug" title={tile.label}>
				{tile.label}
			</p>
			{state.kind === "failed" && (
				<p className="line-clamp-2 text-xs text-destructive">{state.error}</p>
			)}
			{voting && state.kind === "ready" && (
				<div className="grid grid-cols-2 gap-1.5">
					<VoteToggle
						label={`Not for me: ${tile.label}`}
						pressed={crossed}
						onClick={onDislike}
					>
						<CloseIcon
							className="size-5"
							style={{ color: crossed ? NOPE : undefined }}
							strokeWidth={crossed ? 2 : 1.5}
						/>
					</VoteToggle>
					<VoteToggle
						label={`I like it: ${tile.label}`}
						pressed={liked}
						onClick={onLike}
					>
						<HeartIcon
							className="size-5"
							style={{ color: liked ? LIKE : undefined }}
							strokeWidth={liked ? 2 : 1.5}
						/>
					</VoteToggle>
				</div>
			)}
		</li>
	);
}

function TilePicture({ tile: t, onOpen }: { tile: Tile; onOpen: () => void }) {
	const { state, look } = t;
	switch (state.kind) {
		case "ready":
			return (
				<ButtonBase
					onClick={onOpen}
					aria-label={`Open ${t.tile.label} full screen`}
					className="block size-full cursor-zoom-in outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground"
				>
					<OutfitImage outfit={state.outfit} sizes={TILE_SIZES} />
				</ButtonBase>
			);
		case "generating":
			return state.outfit ? (
				<div className="size-full [&_.caps]:text-[10px]">
					<GeneratingMini outfit={state.outfit} />
				</div>
			) : (
				<Skeleton className="size-full" />
			);
		case "failed":
			return t.outfit ? <GenerationFailedMini outfit={t.outfit} /> : null;
		case "proposed":
			return look ? (
				<PiecesMosaic look={look} />
			) : (
				<Skeleton className="size-full" />
			);
	}
}

/** A look before its photo: its pieces packed in the 2:3 frame, two across (three rows for five or six). */
function PiecesMosaic({ look }: { look: StylistLook }) {
	const items = SLOT_IDS.flatMap((slot) =>
		look.items.filter((i) => i.slot === slot),
	);
	const rows = Math.ceil(items.length / 2);
	return (
		<div
			className="grid size-full grid-cols-2 gap-px bg-card"
			style={
				{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` } as CSSProperties
			}
		>
			{items.map((item, i) => (
				<div
					key={`${item.slot}-${i}`}
					className={cn(
						"min-h-0 bg-tile p-1",
						items.length % 2 === 1 && i === items.length - 1 && "col-span-2",
					)}
				>
					{item.photo ? (
						<PieceImage
							photo={item.photo}
							sizes="(min-width: 640px) 120px, 25vw"
							alt={fullName(item)}
							className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
						/>
					) : (
						<NoPhoto slot={item.slot} />
					)}
				</div>
			))}
		</div>
	);
}

/** Two across a phone, three or four from 640 px, in a 760 px column. */
const TILE_SIZES = "(min-width: 640px) 240px, 48vw";

function VoteToggle({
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
				"flex h-10 items-center justify-center ring-1 ring-inset transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-reduce:transition-none",
				pressed
					? "bg-primary ring-foreground"
					: "bg-card ring-foreground/25 hover:ring-foreground",
			)}
		>
			{children}
		</Toggle>
	);
}

/**
 * "Your top 3: tap in order": the liked photos in a row; each tap gives the next medal (gold, silver, bronze), a tap on
 * a medalled one takes it off and the ones after it move up.
 */
function PodiumPicker({
	tiles,
	podium,
	onTap,
}: {
	tiles: Tile[];
	podium: string[];
	onTap: (tileId: string) => void;
}) {
	const steps = ["gold", "silver", "bronze"] as const;
	return (
		<div className="flex flex-col gap-2 border-t border-foreground/10 pt-3">
			<p className="caps">
				Your top 3: <span className="text-muted-foreground">tap in order</span>
			</p>
			<ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
				{tiles.map((t) => {
					const place = podium.indexOf(t.tile.id);
					const step = place >= 0 ? steps[place] : undefined;
					const full = podium.length >= steps.length && !step;
					return (
						<li key={t.tile.id} className="w-16 shrink-0">
							<Toggle
								onPressedChange={() => onTap(t.tile.id)}
								disabled={full}
								aria-label={
									step
										? `${t.tile.label}: take off the podium`
										: `${t.tile.label}: place next`
								}
								pressed={Boolean(step)}
								className="flex w-full flex-col gap-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:opacity-40"
							>
								<span
									className={cn(
										"relative block aspect-[2/3] w-full overflow-hidden bg-tile ring-inset",
										step
											? "ring-2 ring-foreground"
											: "ring-1 ring-foreground/15",
									)}
								>
									{t.state.kind === "ready" && (
										<OutfitImage outfit={t.state.outfit} sizes="64px" />
									)}
									{step && (
										<Medal
											step={step}
											className="absolute top-1 right-1 size-5"
										/>
									)}
								</span>
								<span className="truncate text-[11px] leading-tight">
									{t.tile.label}
								</span>
							</Toggle>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

// ---------- Folded ----------

/** An older board as one row: its title, small photos, and what won. A tap opens it again. */
function FoldedBoard({
	series,
	looks,
	onOpen,
}: BoardProps & { onOpen: () => void }) {
	const tiles = useTiles(series, looks);
	const winner = winnerOf(series);
	const vote = series.vote;
	return (
		<ButtonBase
			onClick={onOpen}
			aria-expanded={false}
			aria-label={`Round: ${series.title}, folded. Open it`}
			className="flex w-full min-w-0 items-center gap-3 border border-foreground px-3 py-2 text-left transition-colors hover:bg-tile motion-reduce:transition-none"
		>
			<span className="flex min-w-0 flex-1 flex-col gap-1.5">
				<span className="caps truncate">{series.title}</span>
				<span className="flex min-w-0 gap-1 overflow-hidden">
					{tiles.map((t) => {
						const result = resultOf(vote, t.tile.id);
						return (
							<span
								key={t.tile.id}
								className={cn(
									"relative block aspect-[2/3] w-7 shrink-0 overflow-hidden bg-tile",
									result === "disliked" && "opacity-40",
									t.tile.id === winner?.id &&
										"ring-2 ring-foreground ring-inset",
								)}
							>
								{t.state.kind === "ready" && (
									<OutfitImage outfit={t.state.outfit} sizes="28px" />
								)}
							</span>
						);
					})}
				</span>
			</span>
			<span className="flex shrink-0 items-center gap-2 text-right">
				{winner ? (
					<>
						{vote?.podium[0] === winner.id && (
							<Medal step="gold" className="size-5" />
						)}
						<span className="max-w-[9rem] truncate text-xs">
							{winner.label}
						</span>
					</>
				) : (
					<span className="caps text-muted-foreground">
						{series.status === "voted" ? "Voted" : "Not voted"}
					</span>
				)}
				<ChevronDownIcon className="size-4" />
			</span>
		</ButtonBase>
	);
}
