import { useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Anchor, Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { Segmented } from "@lifewright/ui/segmented";
import { toast } from "@lifewright/ui/sonner";
import {
	useCanGoBack,
	useNavigate,
	useParams,
	useRouter,
} from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ChangePiece } from "#/components/change-piece";
import { SaveToCollection } from "#/components/collection-dialogs";
import { Dock } from "#/components/dock";
import { maybeBilled } from "#/components/generation-failed";
import { ArrowRightIcon, ShareIcon } from "#/components/icons";
import { exportOutfitPng } from "#/components/outfit-canvas";
import { fileNameOf, OutfitGallery } from "#/components/outfit-gallery";
import { isPictured } from "#/components/outfit-photo";
import { PieceImage } from "#/components/piece-image";
import { PersonModeNote } from "#/components/profile/person-mode-note";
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
import { NoPhoto } from "#/components/slot-icons";
import { AnswerCost } from "#/components/stylist/answer-cost";
import { AskStylistButton } from "#/components/stylist/stylist-entry";
import {
	type Outfit,
	QUALITIES,
	type Quality,
	QUALITY_LABEL,
	SLOTS,
	type SlotId,
} from "#/lib/contract";
import {
	useMoney,
	useOutfitById,
	useOutfits,
	useStyledOutfits,
	whilePatched,
} from "#/lib/data";
import { fullName, sumOf, useFormat } from "#/lib/format";
import { coverOf, PictureOwner, SIZES } from "#/lib/images";
import { setOutfitMorphTarget } from "#/lib/item-transition";
import { MakingNote, refusal, useMaking } from "#/lib/making";
import { viewsOf } from "#/lib/outfits";
import { originalUrl, pictureUrl } from "#/lib/pictures";
import { afterSharing } from "#/lib/share";
import {
	approveOutfit,
	cancelPicture,
	likeOutfit,
	makePicture,
	newTake,
	removeOutfit,
	restoreOutfit,
	setHotspots,
} from "#/outfits/outfits.functions";

/** The page of an outfit; it starts over when another view takes its place. */
export function OutfitDetail() {
	const { id } = useParams({ from: "/_app/outfits/$id" });
	const outfit = useOutfitById(id);
	const navigate = useNavigate();
	const router = useRouter();
	const canGoBack = useCanGoBack();
	const leave = () =>
		canGoBack
			? router.history.back()
			: void navigate({ to: "/outfits", replace: true });
	// Back to the list shrinks this view's photo into its card (lib/item-transition).
	useEffect(() => setOutfitMorphTarget(id), [id]);
	if (!outfit)
		return (
			<>
				<PageHeader title="The outfit" back onBack={leave} />
				<p className="text-sm">
					This outfit does not exist any more.{" "}
					<Link to="/outfits" className="underline">
						Back to outfits
					</Link>
				</p>
			</>
		);
	return <Detail outfit={outfit} leave={leave} />;
}

/** The picture's box on this page: where the envelope and the album take it from. */
const photoBox = () =>
	document.querySelector<HTMLElement>(".outfit-layout .vt-outfit-photo");

function Detail({ outfit, leave }: { outfit: Outfit; leave: () => void }) {
	const { id } = outfit;
	const navigate = useNavigate();
	const { run } = useWrite();
	const { money: amount, price, usd, day } = useFormat();
	const own = useOutfits();
	const styled = useStyledOutfits();
	const { money, busy, once, make, dialog } = useMaking();
	const [adding, setAdding] = useState<Outfit["angle"] | "again" | null>(null);
	const [changing, setChanging] = useState<SlotId | null>(null);
	const [sharing, setSharing] = useState<EnvelopeItem[] | null>(null);
	const [sharePhase, setSharePhase] = useState<EnvelopePhase | null>(null);
	const envelopeRef = useRef<EnvelopeHandle>(null);
	const progress = useRef<HTMLSpanElement>(null);
	useEffect(() => releaseEnvelope, []);

	// Made by me for someone I dress: theirs, so no list to buy, no markers, no link.
	const forPerson = outfit.styledFor;
	const pictured = isPictured(outfit) ? outfit : null;
	const src = pictured && pictureUrl(pictured.picture.id, 640);
	const warm = () => src && prefetchEnvelope([{ src, el: photoBox() }]);
	const { pieces } = outfit;
	const total = sumOf(pieces, amount);
	const views = viewsOf(forPerson ? styled : own, outfit);
	// The new angles start from the front picture, whichever view is on screen.
	const front =
		views.find((v) => v.angle === "front" && v.status === "done") ?? outfit;

	const show = (made: { id: string } | undefined) =>
		made &&
		void navigate({
			to: "/outfits/$id",
			params: { id: made.id },
			replace: true,
			resetScroll: false,
		});
	const take = (
		what: Outfit["angle"] | "again",
		data: Parameters<typeof newTake>[0]["data"],
	) =>
		make(async () => {
			setAdding(what);
			try {
				return await newTake({ data });
			} finally {
				setAdding(null);
			}
		}, show);
	const like = () =>
		whilePatched([id], { liked: !outfit.liked }, () =>
			run(() => likeOutfit({ data: { id, liked: !outfit.liked } })),
		);
	const approve = () =>
		whilePatched([id], { approved: !outfit.approved }, () =>
			run(() => approveOutfit({ data: { id, approved: !outfit.approved } }), {
				success: outfit.approved
					? "Off the list to buy"
					: "Approved: its pieces are on the list to buy",
				undo: () => approveOutfit({ data: { id, approved: outfit.approved } }),
			}),
		);
	const remove = async () => {
		const done = await run(
			() => removeOutfit({ data: { id } }).then(() => true),
			{
				success: "Outfit removed",
				undo: () => restoreOutfit({ data: { id } }),
				undone: "Outfit back",
			},
		);
		if (done) void navigate({ to: "/outfits", replace: true });
	};

	/** Cancel and Share link while the envelope is open: drawn inside its dialog (`live`), an inert copy in the dock. */
	const shareBar = (live: boolean) => (
		<div className="mx-auto grid w-full max-w-[560px] grid-cols-[1fr_2fr] gap-2">
			<Button
				variant="outline"
				size="lg"
				disabled={sharePhase === "leave" || sharePhase === "return"}
				onClick={() => envelopeRef.current?.cancel()}
				className="h-12 pointer-coarse:h-12"
			>
				Cancel
			</Button>
			<Button
				size="lg"
				disabled={
					sharePhase !== null && sharePhase !== "pack" && sharePhase !== "hold"
				}
				onClick={() => envelopeRef.current?.send()}
				className="relative h-12 overflow-hidden pointer-coarse:h-12"
			>
				<ShareIcon className="size-4" />
				Share link
				<span
					ref={live ? progress : undefined}
					aria-hidden
					className="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 bg-primary-foreground"
				/>
			</Button>
		</div>
	);
	return (
		<>
			<PageHeader
				title={
					outfit.angle === "front"
						? "The outfit"
						: outfit.angle === "back"
							? "Back view"
							: "Three-quarter"
				}
				back
				onBack={leave}
			/>
			<div data-morph className="outfit-layout grid gap-10">
				<OutfitGallery
					outfit={outfit}
					views={views}
					onHotspots={
						forPerson
							? undefined
							: (hotspots) =>
									void whilePatched([id], { hotspots }, () =>
										run(() => setHotspots({ data: { id, hotspots } }), {
											success: "Marker moved",
											undo: () =>
												setHotspots({
													data: { id, hotspots: outfit.hotspots },
												}),
										}),
									)
					}
					own={!forPerson}
					onAddAngle={(angle, options) => {
						const quality = options?.quality ?? front.quality;
						take(angle, {
							kind: "angle",
							id: front.id,
							angle,
							quality,
							agreedUsd: money.priceUsd[quality],
						});
					}}
					onRegenerate={({ note, quality }) => {
						const agreedUsd = money.priceUsd[quality];
						// one that failed is asked for again in its own place
						if (outfit.status === "failed")
							make(() => makePicture({ data: { id, quality, agreedUsd } }));
						else take("again", { kind: "again", id, note, quality, agreedUsd });
					}}
					adding={adding}
				/>

				<div className="flex min-w-0 flex-col gap-8">
					<div className="flex flex-col gap-1">
						<p className="caps text-muted-foreground">
							{forPerson
								? `For ${forPerson.name}`
								: outfit.styledBy
									? `Styled by ${outfit.styledBy}`
									: "Yours"}{" "}
							· {day(outfit.createdAt)}
						</p>
						{outfit.note && (
							<p className="text-sm text-muted-foreground">“{outfit.note}”</p>
						)}
						{outfit.approved && (
							<span className="caps mt-2 self-start bg-primary px-2 py-1 text-primary-foreground">
								Approved · on the list to buy
							</span>
						)}
					</div>

					<PictureOwner value={forPerson?.id}>
						<ul className="flex flex-col">
							{pieces.map((piece) => (
								<li key={piece.slot} className="flex items-center gap-4 py-2">
									<span className="size-16 shrink-0 bg-tile">
										{piece.photo ? (
											<PieceImage
												photo={piece.photo}
												sizes={SIZES.thumb}
												className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
											/>
										) : (
											<NoPhoto slot={piece.slot} />
										)}
									</span>
									<div className="min-w-0 flex-1">
										<p className="caps text-muted-foreground">
											{SLOTS[piece.slot].label}
											{piece.slot === "outer" &&
												(outfit.slots.outerOpen ? " · open" : " · closed")}
											{piece.owned && " · owned"}
										</p>
										<p className="truncate text-sm">{fullName(piece)}</p>
										<p className="truncate text-xs text-muted-foreground">
											{piece.colour.name}
											{!piece.here && " · no longer on the rack"}
										</p>
									</div>
									<span className="text-sm tabular-nums">
										{price(piece.price, piece.currency, piece.owned)}
									</span>
									{pictured && !forPerson && money.on && (
										<Button
											variant="link"
											size="xs"
											className="h-auto px-0"
											aria-label={`Change the ${SLOTS[piece.slot].label.toLowerCase()} in the picture`}
											onClick={() => setChanging(piece.slot)}
										>
											Change
										</Button>
									)}
									{piece.url && (
										<Anchor
											href={piece.url}
											target="_blank"
											rel="noreferrer"
											aria-label={`Open the page of ${piece.name}`}
											className="flex size-9 items-center justify-center rounded-lg hover:bg-muted"
										>
											<ArrowUpRightIcon className="size-4" />
										</Anchor>
									)}
								</li>
							))}
							{total && (
								<li className="flex justify-between pt-3 text-sm tabular-nums">
									<span className="caps">Total</span>
									<span>{total}</span>
								</li>
							)}
						</ul>
					</PictureOwner>

					{outfit.status === "flat" && (
						<MakeIt
							outfit={outfit}
							busy={busy}
							onMake={(quality) =>
								make(() =>
									makePicture({
										data: { id, quality, agreedUsd: money.priceUsd[quality] },
									}),
								)
							}
						/>
					)}
					{outfit.status === "queued" && (
						<Button
							variant="outline"
							disabled={busy}
							onClick={() => void once(() => cancelPicture({ data: { id } }))}
							className="self-start"
						>
							Take it out of the line
						</Button>
					)}

					{/* New views and versions live in the row of thumbnails under the picture. */}
					<div className="flex flex-col gap-3">
						{!forPerson && (
							<SaveToCollection
								key={outfit.id}
								items={() => [
									{
										id: outfit.id,
										src: coverOf(outfit),
										el: photoBox(),
									},
								]}
							/>
						)}
						{/* nothing to like or approve while the panel above says why there is no picture */}
						{outfit.status !== "failed" && (
							<div className="grid grid-cols-2 gap-2">
								<Action onClick={() => void like()} active={outfit.liked}>
									{outfit.liked ? "♥ Liked" : "♡ Like"}
								</Action>
								{/* Its pieces go on the person's list to buy. */}
								{forPerson ? (
									<span className="caps flex items-center justify-center text-muted-foreground">
										For {forPerson.name}
									</span>
								) : (
									<Action
										onClick={() => void approve()}
										active={outfit.approved}
									>
										{outfit.approved ? "✓ Approved" : "Approve"}
									</Action>
								)}
								{/* A link of one: the same envelope as a selection in Outfits. Only the person dressed makes a link. */}
								{!forPerson && (
									<ButtonBase
										disabled={!pictured || Boolean(sharing)}
										onPointerEnter={warm}
										onFocus={warm}
										onClick={() =>
											setSharing([
												{
													id: outfit.id,
													el: photoBox(),
													src,
												},
											])
										}
										className="group col-span-2 flex items-stretch overflow-hidden rounded-lg border bg-background text-left transition hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-background"
									>
										<span className="flex w-12 shrink-0 items-center justify-center bg-primary text-primary-foreground group-disabled:bg-muted">
											<ShareIcon className="size-5" />
										</span>
										<span className="caps flex flex-1 items-center px-4 py-3.5">
											Share by link
										</span>
										<span className="caps flex items-center gap-1.5 pr-4 text-muted-foreground group-disabled:text-muted-foreground/50">
											Friends vote
											<ArrowRightIcon className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-disabled:translate-x-0 motion-reduce:transition-none" />
										</span>
									</ButtonBase>
								)}
								<Action
									disabled={!pictured}
									onClick={() =>
										pictured &&
										void exportOutfitPng(
											pictureUrl(pictured.picture.id, 1280, forPerson?.id),
											outfit.hotspots,
											pieces,
											price,
											`${fileNameOf(outfit)}.png`,
										).catch(() => toast.error("The image could not be drawn."))
									}
								>
									Export PNG
								</Action>
								<Action
									disabled={!pictured}
									onClick={() => {
										if (!pictured) return;
										const a = document.createElement("a");
										a.href = originalUrl(
											pictured.picture.id,
											fileNameOf(outfit),
											forPerson?.id,
										);
										a.download = "";
										a.click();
									}}
								>
									Download original
								</Action>
							</div>
						)}
						{sharing && (
							<ShareEnvelope
								ref={envelopeRef}
								items={sharing}
								progress={progress}
								actions={
									<div className="bar over-dock flex size-full gap-0 px-4 py-2.5 sm:px-8 sm:pb-[calc(0.5rem+var(--safe-bottom))]">
										{shareBar(true)}
									</div>
								}
								onPhase={setSharePhase}
								onClose={(result) => {
									setSharing(null);
									setSharePhase(null);
									void result?.shared.then((outcome) =>
										afterSharing(outcome, () => navigate({ to: "/friends" })),
									);
								}}
							/>
						)}
						{/* While the envelope is open: Cancel and Share link over the dock, as in Outfits' select mode. */}
						{sharing && (
							<Dock>
								<div className="dock bar flex gap-0 px-4 py-2.5 sm:px-8">
									{/* An inert copy for the dock row's height: the live bar is inside the envelope's dialog. */}
									<div inert aria-hidden className="invisible">
										{shareBar(false)}
									</div>
								</div>
							</Dock>
						)}
					</div>

					{outfit.status !== "flat" && (
						<p className="text-xs text-muted-foreground">
							{QUALITY_LABEL[outfit.quality].label} quality · {outfit.setting} ·{" "}
							{outfit.costUsd > 0
								? outfit.failure && maybeBilled(outfit.failure.kind)
									? `perhaps billed ${usd(outfit.costUsd)}`
									: `cost ${usd(outfit.costUsd)}`
								: outfit.expectedUsd !== null
									? `about ${usd(outfit.expectedUsd)}`
									: "nothing billed"}
						</p>
					)}
					{/* Drawn without some photos: on a mannequin, or with the face or the body from the proportions. */}
					{!forPerson && outfit.mode && outfit.mode !== "full" && (
						<PersonModeNote mode={outfit.mode} className="-mt-6" />
					)}

					{!forPerson && outfit.conversationId && (
						<Link
							to="/stylist/$id"
							params={{ id: outfit.conversationId }}
							className="caps -mt-4 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
						>
							Styled in a conversation with the stylist →
						</Link>
					)}

					{!forPerson && (
						<div className="flex flex-col gap-2">
							<AskStylistButton
								label="Ask the stylist to rework this"
								text="Rework this outfit"
								context={{ outfitId: id }}
							/>
							<AskStylistButton
								label="Variations"
								text="Show me variations of this outfit"
								context={{ outfitId: id }}
							/>
							<AnswerCost />
						</div>
					)}

					{/* what I made for someone can be taken back until they approve it; then only they decide */}
					{outfit.mayRemove && (
						<section
							aria-label="Remove"
							className="flex flex-wrap items-center justify-between gap-3 border-y border-foreground/10 py-3 text-xs text-muted-foreground"
						>
							<p>
								{forPerson ? (
									`Until ${forPerson.name} approves it, you can take it back.`
								) : outfit.styledBy ? (
									<>
										Styled for you by{" "}
										<span className="caps text-foreground">
											{outfit.styledBy}
										</span>
										. It is yours: only you decide what happens to it.
									</>
								) : (
									"The pieces stay on the rack."
								)}
							</p>
							<Button variant="destructive" onClick={() => void remove()}>
								Remove this outfit
							</Button>
						</section>
					)}
				</div>
			</div>
			<ChangePiece
				outfit={outfit}
				slot={changing}
				busy={busy}
				onChange={({ price: agreedUsd, ...choice }) => {
					setChanging(null);
					take("again", { kind: "change", id, ...choice, agreedUsd });
				}}
				onClose={() => setChanging(null)}
			/>
			{dialog}
		</>
	);
}

/** An outfit laid flat: the picture it could have, its quality and its price. */
function MakeIt({
	outfit,
	busy,
	onMake,
}: {
	outfit: Outfit;
	busy: boolean;
	onMake: (quality: Quality) => void;
}) {
	const money = useMoney();
	const { usd } = useFormat();
	const [quality, setQuality] = useState(outfit.quality);
	const price = money.priceUsd[quality];
	const gone = outfit.pieces.some((p) => !p.here);
	if (!money.on) return <MakingNote price={price} />;
	return (
		<section aria-label="Make the picture" className="flex flex-col gap-3">
			<Segmented
				label="Quality"
				value={quality}
				options={QUALITIES.map((value) => ({
					value,
					label: QUALITY_LABEL[value].label,
				}))}
				onChange={setQuality}
			/>
			<Button
				size="lg"
				disabled={busy || gone || refusal(money, price) !== null}
				onClick={() => onMake(quality)}
				className="h-12 w-full pointer-coarse:h-12"
			>
				{busy ? "Starting…" : `Generate the outfit · ${usd(price)}`}
			</Button>
			{gone ? (
				<p className="text-xs text-muted-foreground">
					A piece of it left the rack, so its picture cannot be made any more.
				</p>
			) : (
				<MakingNote price={price} />
			)}
		</section>
	);
}

/** One of the outfit's actions: a large Button, filled while its state is on (liked, approved). */
function Action({
	children,
	onClick,
	active,
	disabled,
}: {
	children: React.ReactNode;
	onClick: () => void;
	active?: boolean;
	disabled?: boolean;
}) {
	return (
		<Button
			size="lg"
			variant={active ? "default" : "outline"}
			disabled={disabled}
			onClick={onClick}
			className="h-12 pointer-coarse:h-12"
		>
			{children}
		</Button>
	);
}
