import { APP, ReadError } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { PageHeader } from "@lifewright/ui/page-header";
import { ScrollArea } from "@lifewright/ui/scroll-area";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { AddPiece } from "#/components/add-piece";
import { AwayPieces, PutGroupAway } from "#/components/away-pieces";
import { Dock } from "#/components/dock";
import { DressingSwitch } from "#/components/dressing-switch";
import {
	AddIcon,
	ArrowRightIcon,
	CloseIcon,
	SearchIcon,
} from "#/components/icons";
import { OutfitOptions } from "#/components/outfit-options";
import { PieceImage } from "#/components/piece-image";
import {
	PIECE_GRID,
	PieceGridSkeleton,
	PieceTile,
} from "#/components/piece-tile";
import {
	ActiveFilterChips,
	CHIP,
	ChoiceChip,
	FilterSheet,
	FiltersChip,
	RailSkeleton,
	SearchField,
} from "#/components/rack-filters";
import { SkeletonBar, SkeletonLine } from "#/components/skeletons";
import { NoPhoto, SLOT_ICONS, SLOT_SHORT } from "#/components/slot-icons";
import { photosOf } from "#/lib/colours";
import {
	type Filters,
	inColour,
	isFiltering,
	missingLabel,
	NO_FILTERS,
	type Piece,
	type RackView,
	SLOT_IDS,
	SLOTS,
	type SlotId,
	slotOf,
	type StyleFilter,
	viewFacets,
	viewMatches,
} from "#/lib/contract";
import { useDressingFor, useProfile, useRoom } from "#/lib/data";
import {
	type Chosen,
	chosenPieces,
	missingSlots,
	outfitOf,
	useDraft,
} from "#/lib/draft";
import { fullName, useFormat } from "#/lib/format";
import { preloadImages, SIZES } from "#/lib/images";
import { cameFromItem, morphTarget } from "#/lib/item-transition";
import { MakingNote, refusal, useMaking } from "#/lib/making";
import { useTabNavigate } from "#/lib/navigation";
import {
	appScroller,
	scrollAppToTop,
	useIsDesktop,
	useIsPhone,
} from "#/lib/shell";
import { useKept } from "#/lib/stored";
import {
	preferredStyle,
	readStyleChoice,
	saveStyleChoice,
} from "#/lib/style-filter";
import { createOutfit, keepOutfit } from "#/outfits/outfits.functions";

const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const STYLE_LABEL: Record<StyleFilter, string> = {
	all: "All",
	casual: "Casual",
	gym: "Gym",
};

const OWNED_LABEL: Record<Filters["owned"], string> = {
	all: "All pieces",
	owned: "Owned",
	new: "To buy",
};

/**
 * The style chips (All, Casual, Gym), kept across slots. The chip tapped last on this browser wins, else what the
 * person said of their style, else All.
 */
function useStyleFilter() {
	const own = useProfile().style;
	const preferred = preferredStyle(useDressingFor() ? null : own);
	const [chosen, setChosen] = useKept<StyleFilter | null>(
		readStyleChoice,
		null,
	);
	const set = (next: StyleFilter) => {
		setChosen(next);
		saveStyleChoice(next);
	};
	return [chosen ?? preferred, set] as const;
}

/** What the grid showed when the page of a piece opened: Back brings the same slot, filters and tab, so the scroll lands right. */
type View = { active: SlotId; filters: Filters; filter: string };
let openedFrom: View | null = null;

/** "2,340 € + $40": the prices of an outfit, one sum a currency, never converted. */
function useTotal(chosen: (Chosen | undefined)[]) {
	const { money } = useFormat();
	const sums = new Map<string, number>();
	for (const c of chosen)
		if (c?.colour.price != null)
			sums.set(
				c.piece.currency,
				(sums.get(c.piece.currency) ?? 0) + c.colour.price,
			);
	return [...sums].map(([currency, n]) => money(n, currency)).join(" + ");
}

export function FittingRoom() {
	const navigate = useNavigate();
	const go = useTabNavigate();
	const { slot: asked, add: adding } = useSearch({ from: "/_app/" });
	const { rack, byId, error, retry } = useRoom();
	const person = useDressingFor();
	const [draft, setDraft, draftReady] = useDraft();
	// Back from the page of a piece opened here: the grid as it was.
	const [back] = useState(() => (cameFromItem() ? openedFrom : null));
	// "Change" on the review lands here with ?slot=knit; otherwise the first place still to fill.
	const [picked, setPicked] = useState<SlotId | null>(
		back?.active ?? asked ?? null,
	);
	const active =
		picked ??
		(draftReady ? (missingSlots(draft, byId)[0] ?? "shoes") : "shoes");
	const [filter, setFilter] = useState(back?.filter ?? "all");
	const [style, setStyleState] = useStyleFilter();
	/** Search and filters: kept when the slot changes, so "linen" or "black" carries from shoes to bottoms. */
	const [filters, setFilters] = useState<Filters>(back?.filters ?? NO_FILTERS);
	const [filtersOpen, setFiltersOpen] = useState(false);
	const setAdding = (add: string | null) =>
		void navigate({
			to: "/",
			search: (old) => ({ ...old, add: add ?? undefined }),
			// the first opening is a page of its own: Back closes the sheet
			replace: adding !== undefined,
			resetScroll: false,
		});
	/** A piece to bring into view (just added, or tapped in the dock), outlined for a moment. */
	const [highlight, setHighlight] = useState<string | null>(null);
	const phone = useIsPhone();
	/** Phones: the search field is open in place of the chips (the magnifier square opens it). */
	const [searchOpen, setSearchOpen] = useState(false);
	const phoneSearch = useRef<HTMLInputElement>(null);
	const closing = useRef<number | undefined>(undefined);
	useEffect(() => () => window.clearTimeout(closing.current), []);
	// Rendered and focused in the same tap (flushSync): iOS only raises the keyboard for a focus inside the gesture.
	const openSearch = () => {
		window.clearTimeout(closing.current);
		flushSync(() => setSearchOpen(true));
		phoneSearch.current?.focus({ preventScroll: true });
	};
	// Losing the focus (Enter, Done, a tap elsewhere) closes the field and keeps the search, shown as a chip. A short
	// wait lets a tap on the × land first.
	const closeSearchSoon = () => {
		window.clearTimeout(closing.current);
		closing.current = window.setTimeout(() => setSearchOpen(false), 150);
	};
	const clearSearch = () => {
		window.clearTimeout(closing.current);
		setFilters((f) => ({ ...f, q: "" }));
		setSearchOpen(false);
	};

	const loading = !rack;
	const pieces = rack?.pieces;
	const sizes = rack?.sizes ?? null;
	const view = useMemo<RackView>(
		() => ({ slot: active, style, filters, group: filter }),
		[active, style, filters, filter],
	);
	const grid = useMemo(
		() => viewMatches(pieces ?? [], view, sizes),
		[pieces, sizes, view],
	);
	const facets = useMemo(
		() => viewFacets(pieces ?? [], view, sizes),
		[pieces, sizes, view],
	);
	const empty = !loading && pieces?.length === 0;

	const setActive = (slot: SlotId) => {
		setPicked(slot);
		setFilter("all");
		scrollAppToTop();
		// The slot after this one is likely next: warm the photos of its first row of tiles.
		const after = SLOT_IDS[(SLOT_IDS.indexOf(slot) + 1) % SLOT_IDS.length];
		if (after)
			preloadImages(
				viewMatches(pieces ?? [], { ...view, slot: after, group: "all" }, sizes)
					.shown.slice(0, 2)
					.flatMap((m) => photoOf(m.piece, m.colour) ?? []),
				SIZES.tile,
				person?.id,
			);
	};

	/** Opens the slot of a piece with nothing filtered, then brings its tile into view. */
	const show = (id: string) => {
		setFilter("all");
		setFilters(NO_FILTERS);
		setStyleState("all");
		setHighlight(id);
	};
	/** Tapping the current slot's piece again brings its tile into view (outlined). */
	const locate = (id: string) =>
		grid.shown.some((m) => m.piece.id === id) ? setHighlight(id) : show(id);
	// a piece just kept is on the rack a moment later: its slot opens when it is
	const wanted = highlight ? byId.get(highlight) : undefined;
	const wantedSlot = wanted && slotOf(wanted.category);
	useEffect(() => {
		if (wantedSlot) setPicked(wantedSlot);
	}, [wantedSlot]);
	// Scrolls once the tile is drawn, then lets the outline go. The sheet holds the page still while it closes: the scroll
	// waits for it, and the outline stays a while after.
	const highlighted =
		highlight !== null && grid.shown.some((m) => m.piece.id === highlight);
	useEffect(() => {
		if (!highlight || !highlighted || adding) return;
		const scroller = appScroller();
		let t: number | undefined;
		const settle = () => {
			window.clearTimeout(t);
			t = window.setTimeout(() => setHighlight(null), 2600);
		};
		const start = window.setTimeout(() => {
			scroller?.addEventListener("scrollend", settle, { once: true });
			document.getElementById(`piece-${highlight}`)?.scrollIntoView({
				block: "center",
				behavior: reducedMotion() ? "auto" : "smooth",
			});
			// Already in view (no scroll, no scrollend), or a browser without the event.
			t = window.setTimeout(() => setHighlight(null), 4000);
		}, 350);
		return () => {
			window.clearTimeout(start);
			window.clearTimeout(t);
			scroller?.removeEventListener("scrollend", settle);
		};
	}, [highlight, highlighted, adding]);

	// Back from a piece opened by its address: no scroll to restore, so its tile is brought into view for the morph to land on.
	useLayoutEffect(() => {
		const t = morphTarget();
		if (cameFromItem() && !back && t)
			document
				.getElementById(`piece-${t.id}`)
				?.scrollIntoView({ block: "center" });
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- on arrival only
	}, []);

	const filtering = isFiltering(filters);
	const matched = grid.matches.length;
	/** With a search or filters on: how many pieces match in each of the other slots. */
	const elsewhere = filtering
		? facets.slots.flatMap((x) =>
				x.slot !== active && x.count > 0 ? [{ slot: x.slot, n: x.count }] : [],
			)
		: [];
	const setStyle = (next: StyleFilter) => {
		setStyleState(next);
		setFilter("all");
	};
	const { groups, group, styles, pool } = grid;
	const shownCount = grid.shown.length;
	const countLine = `${filtering ? `${matched} of ${pool}` : `${pool} piece${pool === 1 ? "" : "s"}`}${SLOTS[active].required ? "" : " · optional"}`;
	const desktop = useIsDesktop();

	const chosen = chosenPieces(draft, byId);
	const total = useTotal(chosen);
	const missing = missingSlots(draft, byId);
	const [firstMissing] = missing;
	const ready = firstMissing === undefined;
	/** A slot picked in the saved draft whose rack is still on the way. */
	const waiting = (slot: SlotId) => Boolean(draft[slot]) && loading;

	const select = (piece: Piece, colour: string | null) => {
		const picking = draft[active] !== piece.id;
		setDraft((d) => ({
			...d,
			[active]: picking ? piece.id : undefined,
			colours: {
				...d.colours,
				[active]: picking ? (colour ?? undefined) : undefined,
			},
		}));
		if (picking) {
			// Jump to the next slot still needed (shoes, bottom, then a top), counting the one just filled.
			const next = missingSlots({ ...draft, [active]: piece.id }, byId).find(
				(s) => s !== active,
			);
			if (next) setActive(next);
		}
	};
	const clear = (slot: SlotId) =>
		setDraft((d) => ({
			...d,
			[slot]: undefined,
			colours: { ...d.colours, [slot]: undefined },
		}));
	/** A long press in the dock: emptied at once, with a short toast that puts the piece back. */
	const clearWithUndo = (slot: SlotId) => {
		const id = draft[slot];
		if (!id) return;
		const colour = draft.colours[slot];
		clear(slot);
		toast(`${SLOT_SHORT[slot]} removed`, {
			duration: 4000,
			action: {
				label: "Undo",
				onClick: () =>
					setDraft((d) => ({
						...d,
						[slot]: id,
						colours: { ...d.colours, [slot]: colour },
					})),
			},
		});
	};
	const setColour = (slot: SlotId, colour: string) =>
		setDraft((d) => ({ ...d, colours: { ...d.colours, [slot]: colour } }));

	const next = () => {
		if (ready) return go({ to: "/review" });
		// Disabled look, but still tappable: it takes you to the slot that is missing.
		setActive(firstMissing);
	};

	const { money, busy, once, make, dialog, priceOf } = useMaking();
	const { usd, money: amount } = useFormat();
	const price = priceOf(draft.quality);
	const why = refusal(money, price);
	const openOutfit = (o: { id: string }) =>
		void navigate({ to: "/outfits/$id", params: { id: o.id } });
	const outfit = () => outfitOf(draft, person?.id);
	const lay = () =>
		void once(() => keepOutfit({ data: outfit() })).then(
			(o) => o && openOutfit(o),
		);
	const generate = () =>
		make(
			() => createOutfit({ data: { ...outfit(), agreedUsd: price } }),
			openOutfit,
		);

	return (
		<>
			{/* The slot is the page's name; how many pieces match under it. */}
			<PageHeader
				title={SLOTS[active].label}
				description={
					<span className="caps tabular-nums">
						{loading ? <SkeletonBar className="w-16" /> : countLine}
					</span>
				}
				actions={<DressingSwitch />}
			/>
			{dialog}
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-10">
				{/* Desktop: the outfit and its options in a sidebar. Phones use the dock and the review page instead. */}
				<aside className="hidden lg:sticky lg:top-[calc(var(--header-h)+1rem)] lg:block lg:self-start">
					{/* Its own scroll when taller than the screen, with the square bar instead of the browser's. */}
					<ScrollArea viewportClassName="max-h-[calc(100svh-var(--header-h)-2.5rem)]">
						<div className="flex flex-col gap-6 pr-3">
							<div>
								<h2 className="caps">The outfit</h2>
								<p className="mt-1 text-xs text-muted-foreground">
									Choose a slot, then pick a piece on the right.
								</p>
							</div>
							<ul className="flex flex-col">
								{SLOT_IDS.map((slot, i) => {
									const item = chosen[i];
									return (
										<li key={slot} className="flex items-stretch">
											<ButtonBase
												onClick={() => setActive(slot)}
												className={cn(
													"flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left transition",
													active === slot
														? "bg-primary text-primary-foreground"
														: "hover:bg-tile",
												)}
											>
												<SlotThumb
													item={item}
													slot={slot}
													loading={waiting(slot)}
													className="size-12"
													inverted={active === slot}
												/>
												<div className="min-w-0 flex-1">
													<p className="caps">
														{SLOTS[slot].label}
														{!SLOTS[slot].required && (
															<span className="opacity-60"> · optional</span>
														)}
													</p>
													{waiting(slot) ? (
														<SkeletonLine
															className="text-xs"
															bar="w-3/4"
															dark={active === slot}
														/>
													) : (
														<p
															className={cn(
																"truncate text-xs",
																active === slot
																	? "text-primary-foreground/70"
																	: "text-muted-foreground",
															)}
														>
															{item
																? `${fullName(item.piece)} · ${item.colour.name}`
																: "Not chosen"}
														</p>
													)}
												</div>
											</ButtonBase>
											{item && (
												<ButtonBase
													aria-label={`Remove ${item?.piece.name ?? SLOTS[slot].label}`}
													onClick={() => clear(slot)}
													className={cn(
														"px-3 transition",
														active === slot
															? "bg-primary text-primary-foreground/70 hover:text-primary-foreground"
															: "opacity-60 hover:opacity-100",
													)}
												>
													<CloseIcon className="size-4" />
												</ButtonBase>
											)}
										</li>
									);
								})}
							</ul>
							<OutfitOptions draft={draft} setDraft={setDraft} />
							<div className="sticky bottom-0 z-10 flex flex-col gap-1.5 bg-background pt-3 pb-1">
								<div className="flex justify-between text-sm tabular-nums">
									<span className="caps">Total</span>
									<span>
										{loading ? (
											<SkeletonBar className="w-14" />
										) : (
											total ||
											(chosen.some((c) => c && !c.piece.owned)
												? "No price yet"
												: chosen.some(Boolean)
													? "Owned already"
													: amount(0))
										)}
									</span>
								</div>
								{money.on ? (
									<div className="flex gap-1.5">
										<Button
											size="lg"
											disabled={!ready || busy || why !== null}
											onClick={generate}
											className="h-12 min-w-0 flex-1 px-3"
										>
											{busy ? "Starting…" : `Make the picture · ${usd(price)}`}
										</Button>
										<Button
											size="lg"
											variant="outline"
											disabled={!ready || busy}
											onClick={lay}
											className="h-12 px-3"
										>
											Lay flat
										</Button>
									</div>
								) : (
									<Button
										size="lg"
										disabled={!ready || busy}
										onClick={lay}
										className="h-12 w-full"
									>
										{busy ? "Keeping it…" : "Keep the outfit"}
									</Button>
								)}
								{!ready && (
									<p className="text-xs text-muted-foreground">
										Still needed:{" "}
										{missing.map((s) => missingLabel(s)).join(", ")}.
									</p>
								)}
								{ready && <MakingNote price={price} />}
							</div>
						</div>
					</ScrollArea>
				</aside>

				<section className="flex min-w-0 flex-col">
					{/*
          The chip rail: sticky under the page header. Phones: it starts with the
          search and add squares, and the search field opens in its place (× closes it and clears the search).
        */}
					<div
						role="group"
						aria-label="Search and filters"
						className="rail sticky top-[var(--header-h)] z-20 -mx-4 flex items-center gap-1.5 overflow-x-auto bg-background px-4 py-2.5 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
					>
						{searchOpen && phone ? (
							<div className="rail-field flex min-w-0 flex-1 items-center gap-1.5">
								<SearchField
									filters={filters}
									setFilters={setFilters}
									inputRef={phoneSearch}
									clearable={false}
									onDone={() => phoneSearch.current?.blur()}
									onBlur={closeSearchSoon}
									className="h-8 flex-1"
								/>
								<Button
									variant="outline"
									size="icon"
									aria-label="Close the search"
									// Keeps the focus in the field: the tap clears and closes, it does not blur first.
									onMouseDown={(e) => e.preventDefault()}
									onClick={clearSearch}
									className="shrink-0"
								>
									<CloseIcon className="size-[18px]" />
								</Button>
							</div>
						) : (
							<>
								<Button
									variant="outline"
									size="icon"
									aria-label="Search"
									onClick={openSearch}
									className="shrink-0 sm:hidden"
								>
									<SearchIcon className="size-[18px]" />
								</Button>
								<Button
									size="icon"
									aria-label="Add a piece"
									onClick={() => setAdding("new")}
									className="shrink-0 sm:hidden"
								>
									<AddIcon className="size-[18px]" />
								</Button>
								{/* The search, while the field is closed: the words open it again, the × clears them. */}
								{filters.q.trim() && (
									<span className={cn(CHIP, "flex items-center sm:hidden")}>
										<Button
											size="sm"
											variant="secondary"
											onClick={openSearch}
											aria-label={`Search: ${filters.q.trim()}, edit`}
											className="max-w-40 rounded-r-none pr-1"
										>
											<span className="truncate">“{filters.q.trim()}”</span>
										</Button>
										<Button
											size="sm"
											variant="secondary"
											onClick={clearSearch}
											aria-label="Clear the search"
											className="rounded-l-none pr-2 pl-1"
										>
											<CloseIcon className="size-3.5" />
										</Button>
									</span>
								)}
							</>
						)}
						<SearchField
							filters={filters}
							setFilters={setFilters}
							className="mr-1 hidden h-8 w-56 shrink-0 sm:flex lg:w-36 xl:w-38 2xl:w-64"
						/>
						{/* Hidden, not unmounted, while the phone's field is open: the chips keep their menus and their place. */}
						<div className={cn("contents", searchOpen && phone && "hidden")}>
							{loading ? (
								<RailSkeleton />
							) : (
								<>
									<FiltersChip
										filters={filters}
										onOpen={() => setFiltersOpen(true)}
									/>
									<ChoiceChip
										head="Rack"
										value={filters.owned}
										chipLabel={OWNED_LABEL[filters.owned]}
										isDefault={filters.owned === "all"}
										options={(["all", "owned", "new"] as const).map((o) => ({
											value: o,
											label: OWNED_LABEL[o],
										}))}
										onChange={(owned) => setFilters((f) => ({ ...f, owned }))}
									/>
									{styles.length > 1 && (
										<ChoiceChip
											head="Style"
											value={style}
											// a style hides pieces of one's own rack: it is always said, even the one from the profile
											chipLabel={
												style !== "all"
													? STYLE_LABEL[style]
													: phone
														? "Style"
														: "All styles"
											}
											spoken={
												style === "all" ? "All styles" : STYLE_LABEL[style]
											}
											isDefault={style === "all"}
											options={(["all", ...styles] as StyleFilter[]).map(
												(s) => ({ value: s, label: STYLE_LABEL[s] }),
											)}
											onChange={setStyle}
										/>
									)}
									<ActiveFilterChips
										filters={filters}
										setFilters={setFilters}
									/>
								</>
							)}
						</div>
						<Button
							size="sm"
							onClick={() => setAdding("new")}
							className={cn(CHIP, "ml-auto hidden sm:flex")}
						>
							<AddIcon className="size-[18px]" />
							Add a piece
						</Button>
					</div>
					{/* The group tabs, a little tighter on phones. */}
					<div className="flex flex-col gap-3 pt-3 pb-5 empty:hidden max-sm:pt-[9px] max-sm:pb-3 max-sm:empty:block max-sm:empty:pb-0">
						{loading && (
							<div
								aria-hidden="true"
								className="-mx-4 flex gap-x-5 overflow-hidden px-4 sm:mx-0 sm:px-0"
							>
								{["w-14", "w-20", "w-16", "w-24"].map((w) => (
									<SkeletonLine
										key={w}
										as="span"
										className="caps shrink-0 border-b border-transparent pb-0.5"
										bar={w}
									/>
								))}
							</div>
						)}
						{groups.length > 1 && (
							<div className="-mx-4 flex gap-x-5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:gap-y-2 sm:overflow-visible sm:px-0">
								{["all", ...groups.map((g) => g.label)].map((g) => (
									<ButtonBase
										key={g}
										onClick={() => setFilter(g)}
										aria-pressed={group === g}
										className={cn(
											"caps shrink-0 pb-0.5 whitespace-nowrap",
											group === g
												? "border-b border-foreground"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										{g === "all" ? `All (${matched})` : g}
									</ButtonBase>
								))}
							</div>
						)}
						{!loading && shownCount > 0 && elsewhere.length > 0 && (
							<Elsewhere list={elsewhere} onPick={setActive} />
						)}
						{group !== "all" && !person && (
							<PutGroupAway
								label={group}
								ids={grid.shown.map((m) => m.piece.id)}
							/>
						)}
					</div>
					{error ? (
						<ReadError error={error} onRetry={retry} />
					) : loading ? (
						<PieceGridSkeleton />
					) : empty ? (
						<EmptyRack
							name={person?.name ?? null}
							onAdd={() => setAdding("new")}
						/>
					) : pool === 0 ? (
						<div className="flex flex-col items-start gap-3 bg-tile p-5">
							<p className="text-sm">
								No {SLOTS[active].label.toLowerCase()} on the rack yet.
							</p>
							<Button variant="outline" onClick={() => setAdding("new")}>
								Add a piece
							</Button>
						</div>
					) : shownCount === 0 ? (
						<div className="flex flex-col items-start gap-3 bg-tile p-5">
							<p className="text-sm">
								Nothing in {SLOTS[active].label.toLowerCase()} matches
								{filters.q.trim() ? (
									<> “{filters.q.trim()}”</>
								) : (
									" these filters"
								)}
								.
							</p>
							<Elsewhere list={elsewhere} onPick={setActive} />
							<Button
								variant="outline"
								onClick={() =>
									setFilters((f) => ({ ...NO_FILTERS, sort: f.sort }))
								}
							>
								Clear the search and filters
							</Button>
						</div>
					) : (
						<div className={PIECE_GRID}>
							{grid.shown.map(({ piece, colour }, n) => (
								<PieceTile
									key={`${piece.id}:${colour ?? ""}`}
									priority={n < 2}
									piece={piece}
									colour={colour}
									selected={draft[active] === piece.id}
									selectedColour={
										draft[active] === piece.id
											? draft.colours[active]
											: undefined
									}
									onSelect={(colour) => select(piece, colour)}
									onColourChange={(colour) => setColour(active, colour)}
									onOpen={() => {
										openedFrom = { active, filters, filter: group };
									}}
									highlight={highlight === piece.id}
								/>
							))}
						</div>
					)}
					{rack && !person && <AwayPieces pieces={rack.away} />}
				</section>

				{/*
        Phones: one row in the shell's dock row, the five slots as 32 px squares and a black button with the total
        that opens the review. Tablets: the five slots (row 1) and a checkout-style button (row 2).
      */}
				{!desktop && phone && (
					<Dock>
						<div className="dock bar flex items-center gap-2 px-3 py-2.5">
							{SLOT_IDS.map((slot, i) => (
								<DockThumb
									key={slot}
									slot={slot}
									item={chosen[i]}
									loading={waiting(slot)}
									active={active === slot}
									onPick={() =>
										active === slot && chosen[i]
											? locate(chosen[i].piece.id)
											: setActive(slot)
									}
									onClear={() => clearWithUndo(slot)}
								/>
							))}
							<Button
								onClick={next}
								aria-disabled={!ready}
								variant={ready ? "default" : "secondary"}
								aria-label={
									ready
										? `Review the outfit${total && `, ${total}`}`
										: `Pick ${PICK_LABEL[firstMissing]} to continue`
								}
								className="ml-auto h-9 min-w-0 gap-1.5 px-3 tabular-nums pointer-coarse:h-9"
							>
								{ready ? (
									loading ? (
										<SkeletonBar className="w-12" dark />
									) : (
										<span className="truncate">{total || "Review"}</span>
									)
								) : (
									<span className="truncate">
										Pick {SLOT_SHORT[firstMissing].toLowerCase()}
									</span>
								)}
								<ArrowRightIcon
									className={cn(
										"size-4 shrink-0",
										!ready && "text-muted-foreground",
									)}
								/>
							</Button>
						</div>
					</Dock>
				)}
				{!desktop && !phone && (
					<Dock>
						<div className="dock bar flex flex-col gap-2 px-4 pt-2.5 pb-2.5">
							<div className="grid grid-cols-5 gap-1">
								{SLOT_IDS.map((slot, i) => (
									<DockSlot
										key={slot}
										slot={slot}
										item={chosen[i]}
										loading={waiting(slot)}
										active={active === slot}
										onPick={() => setActive(slot)}
										onClear={() => clear(slot)}
										onLongPress={() => clearWithUndo(slot)}
									/>
								))}
							</div>
							<Button
								onClick={next}
								aria-disabled={!ready}
								variant={ready ? "default" : "secondary"}
								size="lg"
								className="h-11 w-full justify-between px-4 pointer-coarse:h-11"
							>
								<span>
									{ready
										? "Review the outfit"
										: `Pick ${PICK_LABEL[firstMissing]} to continue`}
								</span>
								<span
									className={cn(
										"flex items-center gap-1.5 tabular-nums",
										!ready && "text-muted-foreground",
									)}
								>
									{loading ? (
										<SkeletonBar className="w-12" dark={ready} />
									) : (
										total || "Review"
									)}
									<ArrowRightIcon className="size-4" />
								</span>
							</Button>
						</div>
					</Dock>
				)}

				<AddPiece
					adding={adding ?? null}
					onChange={setAdding}
					onKept={(piece) => {
						setAdding(null);
						show(piece.id);
					}}
				/>
				<FilterSheet
					open={filtersOpen}
					onOpenChange={setFiltersOpen}
					filters={filters}
					setFilters={setFilters}
					brands={facets.brands}
					families={facets.families}
					prices={facets.price}
					results={matched}
					slotLabel={SLOTS[active].label}
				/>
			</div>
		</>
	);
}

const photoOf = (piece: Piece, colour?: string | null) =>
	photosOf(inColour(piece, colour))[0];

/** Nothing on the rack: what the app does, and the first step. */
function EmptyRack({
	name,
	onAdd,
}: {
	/** whose rack it is, when it is someone else's */
	name: string | null;
	onAdd: () => void;
}) {
	return (
		<div className="flex flex-col items-start gap-5 bg-tile p-6 sm:p-10">
			<div className="flex gap-3 text-muted-foreground" aria-hidden>
				{SLOT_IDS.map((slot) => {
					const Icon = SLOT_ICONS[slot];
					return <Icon key={slot} className="size-7" strokeWidth={1} />;
				})}
			</div>
			<div className="flex max-w-md flex-col gap-2">
				<h2 className="font-display text-2xl leading-tight">
					{name ? `The rack of ${name} is empty` : "Hang the first piece"}
				</h2>
				<p className="text-sm leading-relaxed text-muted-foreground">
					{name
						? "Put a piece on it, then compose an outfit for them."
						: `Clothes you own, or that you think of buying. Paste the link of a page, send a screenshot, or write it. With shoes, a bottom and a top, ${APP.name} makes an outfit.`}
				</p>
			</div>
			<Button size="lg" onClick={onAdd}>
				<AddIcon className="size-[18px]" />
				Add a piece
			</Button>
		</div>
	);
}

/** "Also in: Bottom 3 · Knit 1": the other slots where the search or filters find something. */
function Elsewhere({
	list,
	onPick,
}: {
	list: { slot: SlotId; n: number }[];
	onPick: (slot: SlotId) => void;
}) {
	if (list.length === 0) return null;
	return (
		<p className="-mx-4 flex items-baseline gap-x-4 overflow-x-auto px-4 text-xs whitespace-nowrap text-muted-foreground [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:gap-y-1 sm:overflow-visible sm:px-0">
			<span className="caps shrink-0">Also in</span>
			{list.map(({ slot, n }) => (
				<ButtonBase
					key={slot}
					onClick={() => onPick(slot)}
					className="caps shrink-0 text-foreground underline-offset-4 hover:underline"
				>
					{SLOTS[slot].label}{" "}
					<span className="text-muted-foreground tabular-nums">{n}</span>
				</ButtonBase>
			))}
		</p>
	);
}

/** What the checkout button asks for when a required slot is still empty. */
const PICK_LABEL: Record<SlotId, string> = {
	shoes: "shoes",
	bottom: "a bottom",
	base: "a top",
	knit: "a top",
	outer: "a coat",
};
/** Shoes, bottom and a top make an outfit: their labels stay black, the extras are grey. */
const CORE_SLOTS: SlotId[] = ["shoes", "bottom", "base"];

/**
 * Tap to browse a dock slot, hold 550 ms on a filled one to empty it: the pointer handlers for its button. The tap
 * that ends a long press does not also switch slot.
 */
function useSlotPress(
	filled: boolean,
	onPick: () => void,
	onLongPress: () => void,
) {
	const timer = useRef<number | undefined>(undefined);
	const pressed = useRef(false);
	const cancel = () => window.clearTimeout(timer.current);
	useEffect(() => cancel, []);
	return {
		onPointerDown: () => {
			pressed.current = false;
			if (!filled) return;
			timer.current = window.setTimeout(() => {
				pressed.current = true;
				navigator.vibrate?.(10);
				onLongPress();
			}, 550);
		},
		onPointerUp: cancel,
		onPointerLeave: cancel,
		onPointerCancel: cancel,
		onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
		onClick: () => {
			if (pressed.current) return;
			onPick();
		},
	};
}

/** One slot of the compact phone dock: a 32 px square, the current one outlined black, empty ones dashed. */
function DockThumb({
	slot,
	item,
	loading,
	active,
	onPick,
	onClear,
}: {
	slot: SlotId;
	item?: Chosen;
	loading: boolean;
	active: boolean;
	onPick: () => void;
	onClear: () => void;
}) {
	const press = useSlotPress(Boolean(item), onPick, onClear);
	return (
		<div className="relative shrink-0">
			<ButtonBase
				aria-label={`${SLOTS[slot].label}: ${item ? fullName(item.piece) : "not chosen"}${item ? (active ? ". Tap to find it in the list" : ". Hold to remove") : ""}`}
				aria-pressed={active}
				{...press}
				className={cn(
					"block touch-manipulation select-none [-webkit-touch-callout:none]",
					active &&
						"ring-2 ring-foreground ring-offset-2 ring-offset-background",
				)}
			>
				<SlotThumb
					item={item}
					slot={slot}
					loading={loading}
					className="size-8"
					iconClassName="size-4"
					inverted={false}
				/>
			</ButtonBase>
			{/* The current slot's piece can be removed in one tap, wherever its tile is in the list (with Undo). */}
			{active && item && (
				<ButtonBase
					onClick={onClear}
					aria-label={`Remove ${fullName(item.piece)}`}
					className="absolute -top-[5px] -right-[5px] z-10 flex size-4 items-center justify-center bg-primary text-primary-foreground"
				>
					<CloseIcon className="size-2.5" />
				</ButtonBase>
			)}
		</div>
	);
}

/** One slot in the tablet dock: tap to browse it, long-press (or the small ×) to empty it. */
function DockSlot({
	slot,
	item,
	loading,
	active,
	onPick,
	onClear,
	onLongPress,
}: {
	slot: SlotId;
	item?: Chosen;
	loading: boolean;
	active: boolean;
	onPick: () => void;
	onClear: () => void;
	onLongPress: () => void;
}) {
	const press = useSlotPress(Boolean(item), onPick, onLongPress);

	return (
		<div className="relative flex min-w-0 flex-col items-center gap-1">
			<ButtonBase
				aria-label={`${SLOTS[slot].label}: ${item ? fullName(item.piece) : "not chosen"}`}
				aria-pressed={active}
				{...press}
				className={cn(
					"block touch-manipulation select-none [-webkit-touch-callout:none]",
					active &&
						"ring-2 ring-foreground ring-offset-2 ring-offset-background",
				)}
			>
				<SlotThumb
					item={item}
					slot={slot}
					loading={loading}
					className="size-10 min-[400px]:size-11"
					inverted={false}
				/>
			</ButtonBase>
			<span
				className={cn(
					"text-[9px] font-medium tracking-[0.12em] uppercase",
					CORE_SLOTS.includes(slot) || item || loading
						? "text-foreground"
						: "text-foreground/40",
				)}
			>
				{SLOT_SHORT[slot]}
			</span>
			{active && item && (
				<ButtonBase
					aria-label={`Remove ${item.piece.name}`}
					onClick={onClear}
					className="absolute -top-2 right-0 flex size-5 items-center justify-center bg-primary text-primary-foreground min-[400px]:right-1"
				>
					<CloseIcon className="size-3" />
				</ButtonBase>
			)}
		</div>
	);
}

/**
 * The picked item's photo, or a dashed empty square with the slot's garment outline (a "+" when no slot is given).
 * `loading`: the slot is picked but the rack is not here yet, a grey square stands in for the photo.
 */
export function SlotThumb({
	item,
	slot,
	loading,
	className,
	iconClassName,
	inverted,
}: {
	item?: Chosen;
	slot?: SlotId;
	loading?: boolean;
	className: string;
	/** Size of the empty slot's garment (size-5 by default; the compact dock's 32 px squares take size-4). */
	iconClassName?: string;
	inverted: boolean;
}) {
	const photo = item && photosOf(item.colour)[0];
	// A span, not the Skeleton div: the thumb sits inside buttons.
	if (!item && loading)
		return (
			<span
				aria-hidden="true"
				className={cn(className, "skeleton block shrink-0")}
			/>
		);
	if (item)
		return (
			<span className={cn(className, "block shrink-0 bg-tile")}>
				{photo ? (
					<PieceImage
						photo={photo}
						sizes={SIZES.thumb}
						className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
					/>
				) : (
					<NoPhoto slot={item.slot} />
				)}
			</span>
		);
	return (
		<span
			aria-hidden
			className={cn(
				className,
				"flex shrink-0 items-center justify-center border border-dashed",
				inverted
					? "border-primary-foreground/60 text-primary-foreground/80"
					: "border-foreground/35 text-foreground/45",
			)}
		>
			{slot ? (
				<EmptyIcon slot={slot} className={iconClassName} />
			) : (
				<AddIcon className="size-4" />
			)}
		</span>
	);
}

function EmptyIcon({
	slot,
	className = "size-5",
}: {
	slot: SlotId;
	className?: string;
}) {
	const Icon = SLOT_ICONS[slot];
	return <Icon className={className} strokeWidth={1.25} />;
}
