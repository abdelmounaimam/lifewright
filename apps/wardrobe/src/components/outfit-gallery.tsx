import { APP } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogTitle,
} from "@lifewright/ui/dialog";
import { Label } from "@lifewright/ui/label";
import { Anchor, Link } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { Skeleton } from "@lifewright/ui/skeleton";
import { Textarea } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	DownloadIcon,
	ImageOffIcon,
	Maximize2Icon,
	PlusIcon,
	RotateCwIcon,
	TagIcon,
	XIcon,
	ZoomInIcon,
	ZoomOutIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { FlatLay } from "#/components/flat-lay";
import { GeneratingLoader, HangerMark } from "#/components/generating-loader";
import { GenerationFailed } from "#/components/generation-failed";
import { OutfitCanvas, useTagsShown } from "#/components/outfit-canvas";
import {
	isPictured,
	OUTFIT_SIZES,
	OutfitPhoto,
	type Pictured,
} from "#/components/outfit-photo";
import { SheetTitle } from "#/components/sheet-title";
import { SkeletonLine } from "#/components/skeletons";
import {
	type Hotspot,
	isBeingMade,
	type Outfit,
	QUALITIES,
	QUALITY_LABEL,
} from "#/lib/contract";
import { useMoney } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { PictureOwner, SIZES } from "#/lib/images";
import { MakingNote, refusal } from "#/lib/making";
import { originalUrl } from "#/lib/pictures";

type Angle = Outfit["angle"];
export type TakeOptions = { note: string; quality: Outfit["quality"] };
type Shown = Outfit & Pictured;
/** "dress-code-3f2a81bc": what a downloaded picture is called. */
export const fileNameOf = (outfit: { id: string }) =>
	`${APP.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${outfit.id.slice(0, 8)}`;

const ANGLE_SHORT: Record<Angle, string> = {
	front: "Front",
	three_quarter: "3/4",
	back: "Back",
};
const ANGLE_LONG: Record<Angle, string> = {
	front: "Front view",
	three_quarter: "Three-quarter view",
	back: "Back view",
};
/** The angles made from the front picture, offered as tiles when the outfit has none yet. */
const ADDABLE: Angle[] = ["three_quarter", "back"];

/** "Front", "Front 2" for a regeneration, "3/4", "Back": one caption per view. */
function captions(views: Outfit[]) {
	const seen = new Map<Angle, number>();
	const total = (a: Angle) => views.filter((v) => v.angle === a).length;
	return views.map((v) => {
		const n = (seen.get(v.angle) ?? 0) + 1;
		seen.set(v.angle, n);
		return total(v.angle) > 1 && n > 1
			? `${ANGLE_SHORT[v.angle]} ${n}`
			: ANGLE_SHORT[v.angle];
	});
}

/** Same page, another view: replace the history entry and keep the scroll. */
const SWAP = { replace: true, resetScroll: false } as const;

interface Props {
	outfit: Outfit;
	/** Every view of this outfit, the shown one included, in display order (groupViews). */
	views: Outfit[];
	/** Saves moved markers; left out, they stay put (an outfit made for someone else). */
	onHotspots?: (hotspots: Hotspot[]) => void;
	/** The person's own outfit: a failed one offers "Change the pieces" (not on an outfit made for someone else). */
	own?: boolean;
	/** Starts an angle from the front photo: the tile of a missing one, or another take from the New take menu. */
	onAddAngle?: (angle: Angle, options?: TakeOptions) => void;
	/** Makes the view on screen again; left out, no New take tile. */
	onRegenerate?: (options: TakeOptions) => void;
	/** What is being asked for right now, if anything: an angle, or "again". */
	adding?: Angle | "again" | null;
}

/**
 * The outfit photo, big, with its other views as square thumbnails right under it. A thumbnail swaps the page to
 * that view; the photo opens the full-screen viewer. An outfit with no picture yet is laid flat.
 */
export function OutfitGallery({
	outfit,
	views,
	onHotspots,
	onAddAngle,
	onRegenerate,
	adding,
	own = true,
}: Props) {
	const navigate = useNavigate();
	const money = useMoney();
	const { usd } = useFormat();
	const [tags, setTags] = useTagsShown();
	const [viewer, setViewer] = useState<number | null>(null);
	// what has no picture stays out of the strip (it says nothing new); the one on screen keeps its place
	const shown = (
		views.some((v) => v.id === outfit.id) ? views : [outfit]
	).filter(
		(v) => (v.status !== "failed" && v.status !== "flat") || v.id === outfit.id,
	);
	const photos = shown.filter(isPictured);
	const price = money.priceUsd[outfit.quality];
	const off = refusal(money, price) !== null;
	const labels = captions(shown);
	const anchor = shown.some((v) => v.status === "done");
	const missing =
		onAddAngle && anchor
			? ADDABLE.filter(
					(a) => !shown.some((v) => v.angle === a && v.status !== "failed"),
				)
			: [];
	// The other angles the outfit already has: another take of them goes through the New take menu.
	const retakes =
		onAddAngle && anchor
			? ADDABLE.filter((a) => a !== outfit.angle && !missing.includes(a))
			: [];
	// a failed view offers "Try again" in its own panel
	const redo = Boolean(onRegenerate) && outfit.status === "done";
	// "This view again": the front is generated anew; another angle starts again from the front photo, like its tile did.
	const again = (options: TakeOptions) =>
		outfit.angle !== "front" && onAddAngle && anchor
			? onAddAngle(outfit.angle, options)
			: onRegenerate?.(options);
	const done = isPictured(outfit);

	const close = () => {
		const last = viewer === null ? undefined : photos[viewer];
		setViewer(null);
		if (last && last.id !== outfit.id)
			void navigate({ to: "/outfits/$id", params: { id: last.id }, ...SWAP });
	};

	return (
		// Edge to edge on phones: the photo meets the screen sides, the thumbnails scroll from side to side.
		<div className="-mx-4 flex flex-col gap-3 sm:mx-0">
			{done ? (
				<OutfitCanvas
					photo={
						<OutfitPhoto
							outfit={outfit}
							sizes={OUTFIT_SIZES.page}
							className="object-cover"
							priority
						/>
					}
					className="vt-outfit-photo"
					hotspots={outfit.hotspots}
					pieces={outfit.pieces}
					editable={Boolean(onHotspots)}
					onChange={onHotspots ?? (() => {})}
					tags={tags}
					onOpen={() =>
						setViewer(
							Math.max(
								0,
								photos.findIndex((v) => v.id === outfit.id),
							),
						)
					}
				>
					{/* Top right, level with the back button the installed app shows top left; the shoe labels keep the bottom. */}
					<div className="absolute top-3 right-3 flex gap-px">
						<TagToggle shown={tags} onChange={setTags} />
						<PhotoButton
							label="Open the photo full screen"
							onClick={() =>
								setViewer(
									Math.max(
										0,
										photos.findIndex((v) => v.id === outfit.id),
									),
								)
							}
						>
							<Maximize2Icon className="size-4" />
						</PhotoButton>
					</div>
				</OutfitCanvas>
			) : isBeingMade(outfit) ? (
				<PictureOwner value={outfit.styledFor?.id}>
					<GeneratingLoader outfit={outfit} />
				</PictureOwner>
			) : outfit.status === "flat" ? (
				<PictureOwner value={outfit.styledFor?.id}>
					<div data-outfit-photo className="aspect-[2/3] w-full">
						<FlatLay pieces={outfit.pieces} sizes={SIZES.page} alt />
					</div>
				</PictureOwner>
			) : (
				<GenerationFailed
					outfit={outfit}
					onRetry={
						onRegenerate || onAddAngle
							? {
									ask: () =>
										again({ note: outfit.note, quality: outfit.quality }),
									price,
									off,
								}
							: undefined
					}
					retrying={Boolean(adding)}
					canEdit={own}
				/>
			)}

			{(shown.length > 1 || missing.length > 0 || redo) && (
				<nav aria-label="Views of this outfit">
					<ul className="flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:flex-wrap sm:px-0 lg:grid lg:grid-cols-4 [&::-webkit-scrollbar]:hidden">
						{shown.map((v, i) => {
							const label = labels[i] ?? "";
							return (
								<li key={v.id} className="shrink-0">
									<Link
										to="/outfits/$id"
										params={{ id: v.id }}
										{...SWAP}
										aria-current={v.id === outfit.id ? "page" : undefined}
										aria-label={`${ANGLE_LONG[v.angle]}${/ \d+$/.test(label) ? `, version ${label.split(" ").pop()}` : ""}`}
										className="group flex w-20 flex-col gap-1.5 outline-none sm:w-24 lg:w-full"
									>
										<span
											className={cn(
												"relative block size-20 overflow-hidden border bg-tile sm:size-24 lg:aspect-square lg:h-auto lg:w-full",
												v.id === outfit.id
													? "border-foreground"
													: "border-transparent group-hover:border-foreground/30",
												"group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-foreground",
											)}
										>
											<ThumbImage outfit={v} />
										</span>
										<span
											className={cn(
												"caps truncate",
												v.id !== outfit.id && "text-muted-foreground",
											)}
										>
											{label}
										</span>
									</Link>
								</li>
							);
						})}
						{missing.map((angle) => (
							<li key={angle} className="shrink-0">
								<ButtonBase
									disabled={Boolean(adding) || off}
									onClick={() => onAddAngle?.(angle)}
									aria-label={
										adding === angle
											? `Starting the ${ANGLE_LONG[angle].toLowerCase()}`
											: `Generate the ${ANGLE_LONG[angle].toLowerCase()} for about ${usd(price)}`
									}
									className="group flex w-20 flex-col gap-1.5 text-left outline-none disabled:cursor-default sm:w-24 lg:w-full"
								>
									<span
										className={cn(
											"flex size-20 items-center justify-center border border-dashed border-foreground/40 bg-card sm:size-24 lg:aspect-square lg:h-auto lg:w-full",
											!adding &&
												!off &&
												"group-hover:border-solid group-hover:border-foreground",
											((adding && adding !== angle) || off) && "opacity-40",
											"group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-foreground",
										)}
									>
										{adding === angle ? (
											<HangerMark className="w-9 text-foreground" />
										) : (
											<PlusIcon className="size-5" strokeWidth={1.5} />
										)}
									</span>
									<span className="caps truncate text-muted-foreground">
										{adding === angle
											? "Starting…"
											: `Add ${ANGLE_SHORT[angle].toLowerCase()}`}
									</span>
								</ButtonBase>
							</li>
						))}
						{redo && (
							<li className="shrink-0">
								<NewTakeTile
									outfit={outfit}
									sourceLabel={
										labels[shown.findIndex((view) => view.id === outfit.id)] ??
										""
									}
									angle={outfit.angle}
									note={outfit.note}
									quality={outfit.quality}
									retakes={retakes}
									adding={adding ?? null}
									starting={
										Boolean(adding) && !missing.includes(adding as Angle)
									}
									onAgain={again}
									onAddAngle={(angle, options) => onAddAngle?.(angle, options)}
								/>
							</li>
						)}
					</ul>
				</nav>
			)}

			{(missing.length > 0 || redo) && (
				<MakingNote
					price={price}
					className="px-4 text-xs text-muted-foreground sm:px-0"
				/>
			)}
			{done && tags && onHotspots && (
				<p className="px-4 text-xs text-muted-foreground sm:px-0">
					Drag a square marker if it sits on the wrong spot.
				</p>
			)}

			<OutfitViewer
				views={photos}
				index={viewer}
				onIndex={setViewer}
				onClose={close}
				tags={tags}
				onTags={setTags}
			/>
		</div>
	);
}

/**
 * Last tile of the row: a roomy bottom drawer for a new take, with the current extra instructions ready to edit.
 */
function NewTakeTile({
	outfit,
	sourceLabel,
	angle,
	note,
	quality,
	retakes,
	adding,
	starting,
	onAgain,
	onAddAngle,
}: {
	outfit: Outfit;
	sourceLabel: string;
	angle: Angle;
	note: string;
	quality: Outfit["quality"];
	retakes: Angle[];
	adding: Angle | "again" | null;
	/** The request in flight came from this menu. */
	starting: boolean;
	onAgain: (options: TakeOptions) => void;
	onAddAngle: (angle: Angle, options: TakeOptions) => void;
}) {
	const money = useMoney();
	const { usd } = useFormat();
	const [open, setOpen] = useState(false);
	const [instructions, setInstructions] = useState(note);
	const [selectedAngle, setSelectedAngle] = useState(angle);
	const [selectedQuality, setSelectedQuality] = useState(quality);
	const price = money.priceUsd[selectedQuality];
	const id = useId();
	const formId = `${id}-form`;
	const openSheet = (value: boolean) => {
		setOpen(value);
		if (value) {
			setInstructions(note);
			setSelectedAngle(angle);
			setSelectedQuality(quality);
		}
	};
	return (
		<>
			<ButtonBase
				disabled={Boolean(adding)}
				aria-label={
					starting
						? "Starting a new take"
						: `Retake ${sourceLabel.toLowerCase()}`
				}
				aria-haspopup="dialog"
				data-state={open ? "open" : "closed"}
				onClick={() => openSheet(true)}
				className="group flex w-20 flex-col gap-1.5 text-left outline-none disabled:cursor-default sm:w-24 lg:w-full"
			>
				<span
					className={cn(
						"flex size-20 items-center justify-center border border-foreground/40 bg-card sm:size-24 lg:aspect-square lg:h-auto lg:w-full",
						!adding &&
							"group-hover:border-foreground group-data-[state=open]:border-foreground",
						adding && !starting && "opacity-40",
						"group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-foreground",
					)}
				>
					{starting ? (
						<HangerMark className="w-9 text-foreground" />
					) : (
						<RotateCwIcon className="size-5" strokeWidth={1.5} />
					)}
				</span>
				<span className="caps text-muted-foreground">
					{starting ? "Starting…" : `Retake ${sourceLabel.toLowerCase()}`}
				</span>
			</ButtonBase>
			<ResponsiveSheet
				open={open}
				onOpenChange={openSheet}
				title={
					<SheetTitle>
						Retake {ANGLE_SHORT[selectedAngle].toLowerCase()}.
					</SheetTitle>
				}
				description={
					<>
						Generate another {ANGLE_LONG[selectedAngle].toLowerCase()} of this
						outfit. Your existing photos are kept.
					</>
				}
				footer={
					<div className="flex flex-col gap-2">
						<Button
							type="submit"
							form={formId}
							size="lg"
							disabled={Boolean(adding) || refusal(money, price) !== null}
							className="h-11 w-full"
						>
							<RotateCwIcon data-icon="inline-start" />
							Generate {ANGLE_SHORT[selectedAngle].toLowerCase()} · {usd(price)}
						</Button>
						<Button
							variant="ghost"
							size="lg"
							onClick={() => openSheet(false)}
							className="h-11 w-full"
						>
							Cancel
						</Button>
						<MakingNote price={price} />
					</div>
				}
			>
				<form
					id={formId}
					className="flex flex-col gap-5"
					onSubmit={(event) => {
						event.preventDefault();
						if (adding) return;
						setOpen(false);
						const options = { note: instructions, quality: selectedQuality };
						if (selectedAngle === angle) onAgain(options);
						else onAddAngle(selectedAngle, options);
					}}
				>
					<div className="flex items-center gap-3">
						<div
							role="img"
							aria-label={`Selected photo: ${sourceLabel}`}
							className="h-16 w-12 shrink-0 overflow-hidden border border-border bg-muted"
						>
							<ThumbImage outfit={outfit} />
						</div>
						<div className="flex min-w-0 flex-col gap-1">
							<p className="caps text-muted-foreground">Selected photo</p>
							<p className="text-sm font-medium">{sourceLabel}</p>
						</div>
					</div>
					{retakes.length > 0 && (
						<div className="flex flex-col gap-2">
							<span aria-hidden className="caps">
								View to generate
							</span>
							<Segmented
								label="View to generate"
								value={selectedAngle}
								options={[angle, ...retakes].map((value) => ({
									value,
									// Seen: the short caption; heard: the long name, as before.
									label: (
										<>
											<span aria-hidden>{ANGLE_SHORT[value]}</span>
											<span className="sr-only">{ANGLE_LONG[value]}</span>
										</>
									),
								}))}
								onChange={setSelectedAngle}
							/>
						</div>
					)}
					<div className="flex flex-col gap-2">
						<div className="flex items-baseline justify-between gap-3">
							<Label htmlFor={`${id}-note`} className="caps">
								Extra instructions · optional
							</Label>
							<span className="text-xs text-muted-foreground tabular-nums">
								{instructions.length}/400
							</span>
						</div>
						<Textarea
							id={`${id}-note`}
							value={instructions}
							onChange={(event) => setInstructions(event.target.value)}
							maxLength={400}
							rows={4}
							placeholder="Shirt untucked, sleeves rolled up…"
							className="min-h-28 resize-y leading-relaxed"
						/>
						<p className="text-xs text-muted-foreground">
							These instructions apply to the new image. Clear the field to
							leave them out.
						</p>
					</div>
					<div className="flex flex-col gap-2">
						<span aria-hidden className="caps">
							Quality
						</span>
						<Segmented
							label="Quality"
							value={selectedQuality}
							options={QUALITIES.map((value) => ({
								value,
								label: QUALITY_LABEL[value].label,
							}))}
							onChange={setSelectedQuality}
						/>
					</div>
				</form>
			</ResponsiveSheet>
		</>
	);
}

/** A square thumbnail of one view: the top of the photo (face and upper body), or its generation state. */
function ThumbImage({ outfit }: { outfit: Outfit }) {
	if (isPictured(outfit))
		return (
			<OutfitPhoto
				outfit={outfit}
				sizes={OUTFIT_SIZES.thumb}
				className="object-cover object-[50%_20%]"
			/>
		);
	if (isBeingMade(outfit))
		return (
			<span className="flex size-full items-center justify-center">
				<HangerMark className="w-9 text-foreground" />
			</span>
		);
	if (outfit.status === "flat")
		return (
			<PictureOwner value={outfit.styledFor?.id}>
				<FlatLay pieces={outfit.pieces} sizes={SIZES.thumb} />
			</PictureOwner>
		);
	return (
		<span
			className="flex size-full items-center justify-center"
			title="This photo could not be made"
		>
			<ImageOffIcon
				aria-hidden
				className="size-5 text-foreground/40"
				strokeWidth={1.25}
			/>
		</span>
	);
}

/** White square over the photo, black icon: the photo's own controls. */
function PhotoButton({
	label,
	onClick,
	pressed,
	children,
}: {
	label: string;
	onClick: () => void;
	pressed?: boolean;
	children: React.ReactNode;
}) {
	return (
		<Button
			variant="outline"
			size="icon-lg"
			aria-label={label}
			aria-pressed={pressed}
			title={label}
			onClick={onClick}
			className="relative bg-background dark:bg-background dark:hover:bg-muted"
		>
			{children}
		</Button>
	);
}

/** Tag icon, struck through while the tags are hidden. */
function TagToggle({
	shown,
	onChange,
}: {
	shown: boolean;
	onChange: (next: boolean) => void;
}) {
	return (
		<PhotoButton
			label={
				shown ? "Hide the names of the pieces" : "Show the names of the pieces"
			}
			pressed={shown}
			onClick={() => onChange(!shown)}
		>
			<TagIcon className="size-4" />
			{!shown && (
				<span
					aria-hidden="true"
					className="absolute h-px w-5 rotate-45 bg-primary shadow-[0_0_0_1px_var(--background)]"
				/>
			)}
		</PhotoButton>
	);
}

/**
 * Full-screen viewer: one slide per finished view, swiped (or arrow keys) from one to the next. A tap on the photo
 * zooms in on that spot with the original file; pinch zoom stays with the browser. Esc, the cross or a tap beside
 * the photo closes it.
 */
function OutfitViewer({
	views,
	index,
	onIndex,
	onClose,
	tags,
	onTags,
}: {
	views: Shown[];
	index: number | null;
	onIndex: (i: number) => void;
	onClose: () => void;
	tags: boolean;
	onTags: (next: boolean) => void;
}) {
	return (
		<Dialog
			open={index !== null && views.length > 0}
			onOpenChange={(open) => !open && onClose()}
		>
			<DialogContent
				showCloseButton={false}
				aria-describedby={undefined}
				className="inset-0 top-0 left-0 flex h-full w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-card p-0 ring-0 sm:max-w-none"
			>
				{index !== null && views.length > 0 && (
					<ViewerBody
						views={views}
						start={Math.min(index, views.length - 1)}
						onIndex={onIndex}
						onClose={onClose}
						tags={tags}
						onTags={onTags}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function ViewerBody({
	views,
	start,
	onIndex,
	onClose,
	tags,
	onTags,
}: {
	views: Shown[];
	start: number;
	onIndex: (i: number) => void;
	onClose: () => void;
	tags: boolean;
	onTags: (next: boolean) => void;
}) {
	const track = useRef<HTMLDivElement | null>(null);
	const placed = useRef(false);
	const [current, setCurrent] = useState(start);
	const [zoom, setZoom] = useState(false);
	const [pinched, setPinched] = useState(false);
	const view = views[current] as Shown;
	const label = captions(views)[current] ?? "";

	// Pinch zoom belongs to the browser; once the page is pinched in, the slide swaps to the original file.
	useEffect(() => {
		const vv = window.visualViewport;
		if (!vv) return;
		const onResize = () => vv.scale > 1.05 && setPinched(true);
		vv.addEventListener("resize", onResize);
		return () => vv.removeEventListener("resize", onResize);
	}, []);

	const settle = (i: number) => {
		if (i === current) return;
		setCurrent(i);
		setZoom(false);
		onIndex(i);
	};
	const go = (i: number) => {
		const el = track.current;
		if (!el || i < 0 || i >= views.length) return;
		settle(i);
		el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
	};

	const toggleZoom = (slide: HTMLElement, at?: { x: number; y: number }) => {
		const photo = slide.firstElementChild as HTMLElement | null;
		if (!photo) return;
		const before = photo.getBoundingClientRect();
		const point = at ?? {
			x: before.left + before.width / 2,
			y: before.top + before.height / 2,
		};
		const fx = (point.x - before.left) / before.width;
		const fy = (point.y - before.top) / before.height;
		flushSync(() => setZoom((z) => !z));
		// Keep the tapped spot under the finger.
		const after = photo.getBoundingClientRect();
		slide.scrollLeft += after.left + fx * after.width - point.x;
		slide.scrollTop += after.top + fy * after.height - point.y;
	};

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
			{/* the status bar and the notch of an installed app; no height elsewhere */}
			<div
				aria-hidden
				className="shrink-0"
				style={{ height: "env(safe-area-inset-top)" }}
			/>
			<div className="flex shrink-0 items-center gap-1 border-b border-foreground/10 pr-2 pl-4">
				<DialogTitle className="caps min-w-0 flex-1 truncate py-3.5 font-sans text-[11px] leading-normal">
					{ANGLE_LONG[view.angle]}
					{/ \d+$/.test(label) && ` ${label.split(" ").pop()}`}
					{views.length > 1 && (
						<span className="text-muted-foreground">
							{" "}
							· {current + 1} / {views.length}
						</span>
					)}
				</DialogTitle>
				<ViewerButton
					label={
						tags
							? "Hide the names of the pieces"
							: "Show the names of the pieces"
					}
					pressed={tags}
					onClick={() => onTags(!tags)}
				>
					<TagIcon className="size-4" />
					{!tags && (
						<span
							aria-hidden="true"
							className="absolute h-px w-5 rotate-45 bg-primary"
						/>
					)}
				</ViewerButton>
				<ViewerButton
					label={zoom ? "Zoom out" : "Zoom in"}
					onClick={() => {
						const slide = track.current?.children[current] as
							| HTMLElement
							| undefined;
						if (slide) toggleZoom(slide);
					}}
				>
					{zoom ? (
						<ZoomOutIcon className="size-4" />
					) : (
						<ZoomInIcon className="size-4" />
					)}
				</ViewerButton>
				<Anchor
					href={originalUrl(
						view.picture.id,
						fileNameOf(view),
						view.styledFor?.id,
					)}
					download
					aria-label="Download the original"
					title="Download the original"
					className="flex size-10 items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
				>
					<DownloadIcon className="size-4" />
				</Anchor>
				<DialogClose
					aria-label="Close"
					title="Close"
					render={<Button variant="ghost" size="icon-lg" />}
				>
					<XIcon className="size-5" />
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
					className={cn(
						"flex size-full snap-x snap-mandatory overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
						zoom ? "overflow-hidden" : "overflow-x-auto",
					)}
				>
					{views.map((v, i) => {
						const zoomed = zoom && i === current;
						const hiRes = zoomed || (pinched && i === current);
						return (
							<div
								key={v.id}
								inert={i !== current}
								className={cn(
									"flex size-full shrink-0 snap-center snap-always p-3 [container-type:size] sm:p-6",
									zoomed
										? "overflow-auto p-0 [scrollbar-width:none] sm:p-0 [&::-webkit-scrollbar]:hidden"
										: "overflow-hidden",
								)}
								style={{
									paddingBottom: zoomed
										? undefined
										: "max(0.75rem, env(safe-area-inset-bottom))",
								}}
								onClick={(e) => {
									const target = e.target as HTMLElement;
									// A tap beside the photo closes the viewer; on the photo it zooms in or out.
									if (target === e.currentTarget && !zoomed) return onClose();
									if (target.closest("a, button")) return;
									toggleZoom(e.currentTarget, { x: e.clientX, y: e.clientY });
								}}
							>
								<OutfitCanvas
									page={false}
									photo={
										<OutfitPhoto
											outfit={v}
											sizes={OUTFIT_SIZES.page}
											className="object-cover"
											original={hiRes}
										/>
									}
									hotspots={v.hotspots}
									pieces={v.pieces}
									editable={false}
									onChange={() => {}}
									tags={tags}
									className={cn(
										"m-auto shrink-0 bg-tile",
										zoomed
											? "w-[calc(min(100cqw,100cqh*2/3)*2.5)] cursor-zoom-out"
											: "w-[min(100cqw,100cqh*2/3)] cursor-zoom-in",
									)}
								/>
							</div>
						);
					})}
				</div>
				{views.length > 1 && !zoom && (
					<>
						<ArrowButton
							side="left"
							disabled={current === 0}
							onClick={() => go(current - 1)}
						/>
						<ArrowButton
							side="right"
							disabled={current === views.length - 1}
							onClick={() => go(current + 1)}
						/>
					</>
				)}
			</div>
		</div>
	);
}

function ViewerButton({
	label,
	onClick,
	pressed,
	children,
}: {
	label: string;
	onClick: () => void;
	pressed?: boolean;
	children: React.ReactNode;
}) {
	return (
		<Button
			variant="ghost"
			size="icon-lg"
			aria-label={label}
			aria-pressed={pressed}
			title={label}
			onClick={onClick}
			className="relative"
		>
			{children}
		</Button>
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
			aria-label={side === "left" ? "Previous view" : "Next view"}
			disabled={disabled}
			onClick={onClick}
			className={cn(
				"absolute top-1/2 hidden -translate-y-1/2 bg-background disabled:hidden sm:flex",
				side === "left" ? "left-4" : "right-4",
			)}
		>
			<Icon className="size-5" strokeWidth={1.5} />
		</Button>
	);
}

/** The gallery before the outfit arrives: the 2:3 frame and a row of thumbnails. */
export function OutfitGallerySkeleton() {
	return (
		<div className="-mx-4 flex flex-col gap-3 sm:mx-0">
			<Skeleton data-outfit-photo className="relative aspect-[2/3] w-full" />
			<div className="flex gap-2 overflow-hidden px-4 sm:px-0 lg:grid lg:grid-cols-4">
				{/* Front, the two angles to add (or taken) and the New take tile. */}
				{Array.from({ length: 4 }, (_, i) => (
					<div
						key={i}
						className="flex w-20 shrink-0 flex-col gap-1.5 sm:w-24 lg:w-full"
					>
						<Skeleton className="size-20 sm:size-24 lg:aspect-square lg:h-auto lg:w-full" />
						<span className="caps block">
							<span className="skeleton inline-block h-[0.8em] w-10 align-middle" />
						</span>
					</div>
				))}
			</div>
			<div className="px-4 sm:px-0">
				<SkeletonLine className="text-xs" bar="w-full" />
				<SkeletonLine className="text-xs sm:hidden" bar="w-1/2" />
			</div>
		</div>
	);
}
