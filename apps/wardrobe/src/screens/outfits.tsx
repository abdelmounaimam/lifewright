import { Button, ButtonBase } from "@lifewright/ui/button";
import { ButtonLink, Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { Segmented } from "@lifewright/ui/segmented";
import { toast } from "@lifewright/ui/sonner";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
	memo,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal, flushSync } from "react-dom";

import { SaveToCollection } from "#/components/collection-dialogs";
import { Dock } from "#/components/dock";
import { DressingSwitch } from "#/components/dressing-switch";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	SelectIcon,
	ShareIcon,
} from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import {
	prefetchEnvelope,
	releaseEnvelope,
} from "#/components/share/envelope-assets";
import {
	type EnvelopeHandle,
	type EnvelopeItem,
	type EnvelopePhase,
	ShareEnvelope,
} from "#/components/share/share-envelope";
import { StyledForPerson } from "#/components/styled-for-person";
import { type Outfit, VOTE_LIMITS } from "#/lib/contract";
import { useDressingFor, useOutfits, useStyledOutfits } from "#/lib/data";
import { sumOf, useFormat } from "#/lib/format";
import { coverOf } from "#/lib/images";
import {
	outfitMorphTarget,
	setOutfitMorphTarget,
	useOutfitMorphView,
} from "#/lib/item-transition";
import { isPlainClick } from "#/lib/navigation";
import { cardViews, groupViews } from "#/lib/outfits";
import { clearSelectRequest, selectRequested } from "#/lib/select-request";
import { afterSharing } from "#/lib/share";
import { portalRoot, scrollAppToTop } from "#/lib/shell";
import { OutfitNavigation } from "#/screens/collections";
import { OUTFIT_GRID } from "#/screens/skeletons";

const SHARE_MAX = VOTE_LIMITS.outfits;

const ANGLE_LABEL: Record<Outfit["angle"], string> = {
	front: "Front",
	three_quarter: "Three-quarter",
	back: "Back",
};

/** Which outfits the list shows, kept in the address (`?show=liked`) so Back from an outfit returns to the same list. */
type Show = "all" | "liked";
const SHOW: [Show, string][] = [
	["all", "All"],
	["liked", "Liked"],
];
const EMPTY_LIKED = "No liked outfit yet. Open one and tap ♡ Like.";

/** All or liked. */
function ShowFilter({
	value,
	onChange,
}: {
	value: Show;
	onChange: (v: Show) => void;
}) {
	return (
		<Segmented
			label="Show"
			size="sm"
			value={value}
			options={SHOW.map(([v, text]) => ({ value: v, label: text }))}
			onChange={onChange}
			className="w-36 shrink-0"
		/>
	);
}

/** The selection of the share mode: a card's place in it (1, 2…), or 0 when not picked. */
interface Selecting {
	order: (id: string) => number;
	/** Tapped in select mode: the view on screen is picked or dropped; `from` is where its number badge sits. */
	toggle: (id: string, from: DOMRect | null) => void;
}

/**
 * One card per outfit: the front view and its angle variants (three-quarter, back) sit in a strip
 * you swipe through, instead of each view taking its own place in the grid.
 */
// Memoized: a tap that changes nothing in the grid (Share, the steps of the envelope) does not draw fifty cards again.
const OutfitGroupTile = memo(function OutfitGroupTile({
	views,
	priority,
	selecting,
}: {
	views: Outfit[];
	priority?: boolean;
	selecting: Selecting | null;
}) {
	// Back from an outfit page: the card comes back on the view the page was showing (its photo shrinks into it).
	const [back] = useState(() =>
		Math.max(
			0,
			views.findIndex((v) => v.id === outfitMorphTarget()),
		),
	);
	const [index, setIndex] = useState(back);
	const track = useRef<HTMLDivElement>(null);
	const badge = useRef<HTMLSpanElement>(null);
	const current = views[Math.min(index, views.length - 1)] as Outfit;
	const first = views[0] as Outfit;
	const { day, money } = useFormat();
	const morph = useOutfitMorphView(views.map((v) => v.id));
	const navigate = useNavigate();
	const reduced = useReducedMotion();
	// In select mode, the card counts as picked when any of its views is (the one picked shows its number).
	const picked = selecting
		? views.find((v) => selecting.order(v.id) > 0)
		: undefined;
	const pickedOrder = (picked && selecting?.order(picked.id)) ?? 0;
	// a flat one can go in a collection; a link shows pictures only
	const selectable = current.status === "done" || current.status === "flat";

	// Before the first paint, so before the View Transition's snapshot.
	useLayoutEffect(() => {
		const el = track.current;
		if (el && back > 0) el.scrollLeft = back * el.clientWidth;
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- on arrival only: the person scrolls it afterwards
	}, []);

	/** This card takes the photo's name first (flushSync: the DOM must carry it when the old page is captured). */
	const open = (e: React.MouseEvent, id: string) => {
		if (!isPlainClick(e)) return;
		e.preventDefault();
		if (selecting) {
			if (!selectable && !picked) return;
			selecting.toggle(
				picked?.id ?? id,
				badge.current?.getBoundingClientRect() ?? null,
			);
			return;
		}
		flushSync(() => setOutfitMorphTarget(id));
		void navigate({ to: "/outfits/$id", params: { id } });
	};
	const goTo = (i: number) => {
		const el = track.current;
		if (!el) return;
		el.scrollTo({
			left: ((i + views.length) % views.length) * el.clientWidth,
			behavior: "smooth",
		});
	};

	return (
		<motion.article
			data-morph={morph ? "" : undefined}
			// Picked cards rise a little out of the grid.
			animate={{ y: pickedOrder && !reduced ? -8 : 0 }}
			transition={{ type: "spring", stiffness: 520, damping: 30 }}
			className={cn(
				"group flex min-w-0 flex-col gap-2",
				selecting && !selectable && !picked && "opacity-40",
			)}
		>
			<div
				className={cn(
					"relative aspect-[2/3] overflow-hidden bg-tile transition-shadow duration-150",
					pickedOrder > 0 && "shadow-[0_0_0_2px_var(--foreground)]",
				)}
			>
				<div
					ref={track}
					onScroll={(e) =>
						setIndex(
							Math.round(
								e.currentTarget.scrollLeft /
									Math.max(1, e.currentTarget.clientWidth),
							),
						)
					}
					className="flex size-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				>
					{views.map((v, i) =>
						// Select mode: the photo is a toggle (a real button with its pressed state), otherwise a link.
						selecting ? (
							<Toggle
								key={v.id}
								pressed={pickedOrder > 0}
								onPressedChange={() => {
									if (selectable || picked)
										selecting.toggle(
											picked?.id ?? v.id,
											badge.current?.getBoundingClientRect() ?? null,
										);
								}}
								aria-label={`${pickedOrder > 0 ? "Deselect" : "Select"} ${ANGLE_LABEL[v.angle].toLowerCase()} outfit from ${day(v.createdAt)}`}
								data-outfit-photo={v.id}
								className={cn(
									"block size-full shrink-0 snap-center snap-always",
									morph === v.id && "vt-outfit-photo",
								)}
							>
								<OutfitImage outfit={v} priority={priority && i === 0} />
							</Toggle>
						) : (
							<Link
								key={v.id}
								to="/outfits/$id"
								params={{ id: v.id }}
								aria-label={`Open ${ANGLE_LABEL[v.angle].toLowerCase()} outfit from ${day(v.createdAt)}`}
								onClick={(e) => open(e, v.id)}
								data-outfit-photo={v.id}
								className={cn(
									"block size-full shrink-0 snap-center snap-always",
									morph === v.id && "vt-outfit-photo",
								)}
								draggable={false}
							>
								<OutfitImage outfit={v} priority={priority && i === 0} />
							</Link>
						),
					)}
				</div>
				{current.approved && (
					<span className="caps absolute top-2 left-2 bg-primary px-1.5 py-0.5 text-primary-foreground">
						Approved
					</span>
				)}
				{selecting ? (
					<span
						ref={badge}
						aria-hidden
						className={cn(
							"caps pointer-events-none absolute top-2 right-2 flex size-6 items-center justify-center tabular-nums ring-1 ring-foreground",
							pickedOrder ? "bg-primary text-primary-foreground" : "bg-card/90",
						)}
					>
						{pickedOrder || ""}
					</span>
				) : (
					views.length > 1 && (
						<span className="caps absolute top-2 right-2 bg-card px-1.5 py-0.5 tabular-nums">
							{index + 1}/{views.length}
						</span>
					)
				)}
				{views.length > 1 && (
					<>
						<ButtonBase
							onClick={() => goTo(index - 1)}
							className="absolute top-1/2 left-0 hidden -translate-y-1/2 bg-card/70 p-1.5 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 sm:block"
							aria-label="Previous view"
						>
							<ChevronLeftIcon className="size-5" />
						</ButtonBase>
						<ButtonBase
							onClick={() => goTo(index + 1)}
							className="absolute top-1/2 right-0 hidden -translate-y-1/2 bg-card/70 p-1.5 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 sm:block"
							aria-label="Next view"
						>
							<ChevronRightIcon className="size-5" />
						</ButtonBase>
						<div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1">
							{views.map((v, i) => (
								<ButtonBase
									key={v.id}
									onClick={() => goTo(i)}
									className={cn(
										"pointer-events-auto h-0.5 w-5 transition",
										i === index ? "bg-card" : "bg-card/40",
									)}
									aria-label={`${ANGLE_LABEL[v.angle]} view`}
								/>
							))}
						</div>
					</>
				)}
			</div>
			<div className="flex items-baseline justify-between gap-2">
				<span className="caps truncate">
					{first.styledBy
						? `Styled by ${first.styledBy}`
						: sumOf(first.pieces, money)}
				</span>
				<span className="text-xs text-muted-foreground tabular-nums">
					{views.some((v) => v.liked) && <span aria-label="Liked">♥</span>}
				</span>
			</div>
			<span className="text-xs text-muted-foreground">
				{day(first.createdAt)}
				{views.length > 1
					? ` · ${ANGLE_LABEL[current.angle].toLowerCase()}`
					: ""}
				{first.status === "flat" && " · laid flat"}
				{first.setting === "street" && " · street"}
			</span>
		</motion.article>
	);
});

/**
 * The select mode's instruction, stuck to the top of the scroll container while you scroll the grid: what to do, the
 * count, ten squares filling up, Cancel. The Share button stays in the dock below.
 */
function SelectBar({
	count,
	onCancel,
}: {
	count: number;
	onCancel: () => void;
}) {
	return (
		// The share envelope's veil starts under it (data-envelope-above).
		<div
			data-envelope-above
			className="rail sticky top-[var(--header-h)] z-20 -mx-[var(--gutter)] flex flex-col gap-2.5 bg-background px-[var(--gutter)] py-3"
		>
			<div className="flex items-center justify-between gap-3">
				<p className="flex min-w-0 items-center gap-2.5">
					<span
						aria-hidden
						className="flex size-9 shrink-0 items-center justify-center bg-primary text-primary-foreground"
					>
						<SelectIcon className="size-5" />
					</span>
					<span className="flex min-w-0 flex-col gap-0.5">
						<span className="caps">Pick up to {SHARE_MAX} outfits</span>
						<span className="truncate text-xs text-muted-foreground">
							Tap a card to add it
						</span>
					</span>
				</p>
				<span className="flex shrink-0 items-center gap-4">
					<span
						className="wordmark text-2xl leading-none tabular-nums"
						aria-live="polite"
						aria-label={`${count} of ${SHARE_MAX} picked`}
					>
						{count}
						<span className="text-base text-muted-foreground">
							/{SHARE_MAX}
						</span>
					</span>
					<Button variant="outline" onClick={onCancel}>
						Cancel
					</Button>
				</span>
			</div>
			<div aria-hidden className="grid grid-cols-10 gap-1">
				{Array.from({ length: SHARE_MAX }, (_, i) => (
					<span key={i} className="relative h-1 bg-foreground/10">
						<span
							className={cn(
								"absolute inset-0 origin-left bg-primary transition-transform duration-200 motion-reduce:transition-none",
								i < count ? "scale-x-100" : "scale-x-0",
							)}
						/>
					</span>
				))}
			</div>
		</div>
	);
}

/** A "+1" leaving a card's badge for the Share button's counter (positions in the shell, lib/shell). */
interface Chip {
	key: number;
	from: { x: number; y: number };
	to: { x: number; y: number };
	n: number;
}

/** One's own outfits, or, while dressing someone, only what was made for that person. The two never mix. */
export function Outfits() {
	const person = useDressingFor();
	const styled = useStyledOutfits();
	if (!person) return <OwnOutfits />;
	return (
		<>
			<PageHeader title="Outfits" actions={<DressingSwitch />} />
			<StyledForPerson
				person={person}
				outfits={styled.filter((o) => o.styledFor?.id === person.id)}
			/>
		</>
	);
}

function OwnOutfits() {
	const data = useOutfits();
	const show: Show =
		useSearch({ from: "/_app/outfits/", select: (s) => s.show }) ?? "all";
	const navigate = useNavigate({ from: "/outfits/" });
	const setShow = (v: Show) =>
		navigate({
			search: v === "all" ? {} : { show: v },
			replace: true,
			resetScroll: false,
		});
	const reduced = useReducedMotion();
	// "Share outfits" on Friends opens this page straight in select mode
	const [selectMode, setSelectMode] = useState(selectRequested);
	useEffect(clearSelectRequest, []);
	const [selected, setSelected] = useState<string[]>([]);
	const [envelope, setEnvelope] = useState<EnvelopeItem[] | null>(null);
	const [envelopePhase, setEnvelopePhase] = useState<EnvelopePhase | null>(
		null,
	);
	const envelopeRef = useRef<EnvelopeHandle>(null);
	const progress = useRef<HTMLSpanElement>(null);
	const [chips, setChips] = useState<Chip[]>([]);
	const [bump, setBump] = useState(0);
	const counter = useRef<HTMLSpanElement>(null);
	const all = useMemo(() => groupViews(data).map(cardViews), [data]);
	// A card counts as liked when any of its views (front, three-quarter, back) has a ♥.
	const groups = useMemo(
		() =>
			show === "all" ? all : all.filter((views) => views.some((v) => v.liked)),
		[all, show],
	);
	const selecting = selectMode;

	/** Into the select mode, from the Share outfits button of the filter row. */
	const startSelecting = () => {
		setSelectMode(true);
		scrollAppToTop();
	};

	const stopSelecting = () => {
		setSelectMode(false);
		setSelected([]);
	};

	// three.js and a warm envelope scene, ready before the Share tap; let go when select mode closes.
	useEffect(() => {
		if (!selecting) return;
		prefetchEnvelope();
		return releaseEnvelope;
	}, [selecting]);

	const coverById = (id: string) => {
		const outfit = data.find((o) => o.id === id);
		return outfit ? coverOf(outfit) : null;
	};
	/** A link shows pictures of the person: nothing laid flat goes on one. */
	const flat = selected.some(
		(id) => data.find((o) => o.id === id)?.status !== "done",
	);
	const toggle = (id: string, from: DOMRect | null) => {
		if (selected.includes(id)) {
			setSelected((s) => s.filter((x) => x !== id));
			return;
		}
		if (selected.length >= SHARE_MAX) {
			toast(`Up to ${SHARE_MAX} outfits at once`);
			return;
		}
		setSelected((s) => [...s, id]);
		// its picture, for the card of the envelope
		prefetchEnvelope([
			{
				src: coverById(id),
				el: document.querySelector<HTMLElement>(`[data-outfit-photo="${id}"]`),
			},
		]);
		// The count flies from the card into the Share button.
		const shell = portalRoot().getBoundingClientRect();
		const to = counter.current?.getBoundingClientRect();
		if (reduced || !from || !to) return setBump((b) => b + 1);
		setChips((c) => [
			...c,
			{
				key: Date.now() + Math.random(),
				n: selected.length + 1,
				from: {
					x: from.left - shell.left + from.width / 2,
					y: from.top - shell.top + from.height / 2,
				},
				to: {
					x: to.left - shell.left + to.width / 2,
					y: to.top - shell.top + to.height / 2,
				},
			},
		]);
	};

	// The same object while the selection does not change, so the memoized cards are left alone.
	const toggleRef = useRef(toggle);
	useLayoutEffect(() => {
		toggleRef.current = toggle;
	});
	const selection = useMemo<Selecting | null>(
		() =>
			selecting
				? {
						order: (id) => selected.indexOf(id) + 1,
						toggle: (id, from) => toggleRef.current(id, from),
					}
				: null,
		[selecting, selected],
	);

	const openEnvelope = () => {
		if (!selected.length || flat) return;
		setEnvelope(
			selected.map((id) => ({
				id,
				el: document.querySelector<HTMLElement>(`[data-outfit-photo="${id}"]`),
				src: coverById(id),
			})),
		);
	};
	/** While the envelope is open, the dock and the select bar drive it. */
	const packing =
		Boolean(envelope) &&
		(envelopePhase === "pack" ||
			envelopePhase === "hold" ||
			envelopePhase === null);
	const cancelSelect = () =>
		envelope ? envelopeRef.current?.cancel() : stopSelecting();

	/**
	 * The select mode's action bar. While the envelope is open it is drawn inside the envelope's dialog, over the dock
	 * row (`live`), so a screen reader reaches Share link; the dock keeps an inert, invisible copy for its height.
	 */
	const shareBar = (live: boolean) => (
		<div className="mx-auto grid w-full max-w-[640px] grid-cols-[1fr_1.6fr_1.4fr] gap-2">
			<Button
				variant="outline"
				size="lg"
				disabled={Boolean(envelope) && !packing && envelopePhase !== "seal"}
				onClick={cancelSelect}
				className="h-12 pointer-coarse:h-12"
			>
				Cancel
			</Button>
			<SaveToCollection
				className="h-12 px-2 leading-snug whitespace-normal pointer-coarse:h-12"
				disabled={!selected.length || Boolean(envelope)}
				items={() =>
					selected.map((id) => ({
						id,
						el: document.querySelector<HTMLElement>(
							`[data-outfit-photo="${id}"]`,
						),
						src: coverById(id),
					}))
				}
				onSaved={stopSelecting}
			/>
			<Button
				size="lg"
				disabled={!selected.length || flat || (Boolean(envelope) && !packing)}
				onClick={() =>
					envelope ? envelopeRef.current?.send() : openEnvelope()
				}
				// Sealing: still dark, the line along its bottom fills up to the share sheet.
				className={cn(
					"relative h-12 overflow-hidden pointer-coarse:h-12",
					envelope && "disabled:opacity-100",
				)}
			>
				<ShareIcon className="size-4" />
				{envelope ? "Share link" : "Share"}
				<span
					ref={live ? progress : undefined}
					aria-hidden
					className="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 bg-primary-foreground"
				/>
				{!envelope && (
					<motion.span
						ref={live ? counter : undefined}
						key={bump}
						initial={reduced ? false : { scale: 1.45 }}
						animate={{ scale: 1 }}
						transition={{ type: "spring", stiffness: 600, damping: 18 }}
						className="inline-flex min-w-5 justify-center tabular-nums"
					>
						({selected.length})
					</motion.span>
				)}
			</Button>
		</div>
	);
	return (
		<>
			<PageHeader
				title="Outfits"
				actions={<DressingSwitch />}
				description={
					<span className="caps">
						{show === "all"
							? `${all.length} saved`
							: `${groups.length} of ${all.length}`}
					</span>
				}
			/>
			<div className="flex flex-col gap-8">
				{!selecting && <OutfitNavigation />}
				{selecting ? (
					<SelectBar count={selected.length} onCancel={cancelSelect} />
				) : (
					all.length > 0 && (
						<div className="flex items-center justify-between gap-3">
							<ShowFilter value={show} onChange={setShow} />
							{/* The way into sharing: the picking happens here, the results live on Friends. */}
							{all.some((views) =>
								views.some((v) => v.status !== "failed"),
							) && (
								<Button
									variant="ghost"
									onClick={startSelecting}
									className="shrink-0"
								>
									<SelectIcon className="size-4" />
									Select outfits
								</Button>
							)}
						</div>
					)
				)}
				{groups.length === 0 && show !== "all" && all.length > 0 ? (
					<p className="text-sm text-muted-foreground">
						{EMPTY_LIKED}{" "}
						<Button
							variant="link"
							onClick={() => setShow("all")}
							className="h-auto p-0"
						>
							Show all
						</Button>
					</p>
				) : groups.length === 0 ? (
					<div className="flex flex-col items-start gap-4">
						<p className="max-w-prose text-sm text-muted-foreground">
							No outfit yet. Pick shoes, a bottom and a top in the fitting room:
							the outfit you keep comes here.
						</p>
						<ButtonLink to="/">Go to the fitting room</ButtonLink>
					</div>
				) : (
					<div className={OUTFIT_GRID}>
						{groups.map((views, i) => (
							<OutfitGroupTile
								key={views[0]?.id}
								views={views}
								priority={i < 4}
								selecting={selection}
							/>
						))}
					</div>
				)}

				{selecting && (
					<Dock>
						<div className="dock bar px-4 py-2.5 sm:px-8">
							{flat && (
								<p className="pb-2 text-center text-xs text-muted-foreground">
									A link shows pictures: one of these is laid flat.
								</p>
							)}
							<div
								inert={Boolean(envelope)}
								aria-hidden={envelope ? true : undefined}
								className={cn(envelope && "invisible")}
							>
								{shareBar(!envelope)}
							</div>
						</div>
					</Dock>
				)}

				{chips.length > 0 &&
					createPortal(
						<div
							aria-hidden
							className="pointer-events-none fixed inset-0 z-[55]"
						>
							<AnimatePresence>
								{chips.map((c) => (
									<motion.span
										key={c.key}
										className="caps absolute top-0 left-0 flex size-6 items-center justify-center bg-primary text-primary-foreground tabular-nums"
										initial={{
											x: c.from.x - 12,
											y: c.from.y - 12,
											scale: 1,
											opacity: 1,
										}}
										animate={{
											x: [
												c.from.x - 12,
												(c.from.x + c.to.x) / 2 - 12,
												c.to.x - 12,
											],
											y: [
												c.from.y - 12,
												Math.min(c.from.y, c.to.y) - 60,
												c.to.y - 12,
											],
											scale: [1, 1.25, 0.6],
										}}
										exit={{ opacity: 0, transition: { duration: 0.1 } }}
										transition={{ duration: 0.55, ease: [0.3, 0, 0.2, 1] }}
										onAnimationComplete={() => {
											setChips((all) => all.filter((x) => x.key !== c.key));
											setBump((b) => b + 1);
										}}
									>
										{c.n}
									</motion.span>
								))}
							</AnimatePresence>
						</div>,
						portalRoot(),
					)}

				{envelope && (
					<ShareEnvelope
						ref={envelopeRef}
						items={envelope}
						progress={progress}
						actions={
							<div className="bar over-dock flex size-full gap-0 px-4 py-2.5 sm:px-8 sm:pb-[calc(0.5rem+var(--safe-bottom))]">
								{shareBar(true)}
							</div>
						}
						onPhase={setEnvelopePhase}
						onClose={(result) => {
							setEnvelope(null);
							setEnvelopePhase(null);
							// Cancelled: a new warm scene for the next tap.
							if (!result) return prefetchEnvelope();
							stopSelecting();
							void result.shared.then((outcome) =>
								afterSharing(outcome, () => navigate({ to: "/friends" })),
							);
						}}
					/>
				)}
			</div>
		</>
	);
}
