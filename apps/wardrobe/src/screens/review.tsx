import { Button, ButtonBase } from "@lifewright/ui/button";
import { PageHeader } from "@lifewright/ui/page-header";
import { Skeleton } from "@lifewright/ui/skeleton";
import { useNavigate } from "@tanstack/react-router";

import { Dock } from "#/components/dock";
import { AddIcon, CloseIcon } from "#/components/icons";
import { OutfitOptions } from "#/components/outfit-options";
import { PieceImage } from "#/components/piece-image";
import { PersonModeNote } from "#/components/profile/person-mode-note";
import {
	ItemRowSkeleton,
	LoadingLabel,
	SkeletonBar,
	SkeletonLine,
} from "#/components/skeletons";
import { NoPhoto } from "#/components/slot-icons";
import { missingLabel, SLOT_IDS, SLOTS, type SlotId } from "#/lib/contract";
import { useProfile, useRoom } from "#/lib/data";
import {
	type Chosen,
	chosenPieces,
	missingSlots,
	outfitOf,
	useDraft,
} from "#/lib/draft";
import { fullName, sumOf, useFormat } from "#/lib/format";
import { SIZES } from "#/lib/images";
import { MakingNote, refusal, useMaking } from "#/lib/making";
import { useTabNavigate } from "#/lib/navigation";
import { useIsDesktop } from "#/lib/shell";
import { createOutfit, keepOutfit } from "#/outfits/outfits.functions";
import { SlotThumb } from "#/screens/fitting-room";

const UPPER: SlotId[] = ["outer", "knit", "base"];
const LOWER: SlotId[] = ["bottom", "shoes"];

/** The outfit before its picture: laid flat, the pieces with their colour, the options, the price and the button. */
export function Review() {
	const navigate = useNavigate();
	const go = useTabNavigate();
	const [draft, setDraft, read] = useDraft();
	const { rack, byId, person } = useRoom();
	const loading = !rack || !read;
	const { money: amount, price, usd } = useFormat();

	const chosen = chosenPieces(draft, byId);
	const bySlot = Object.fromEntries(
		SLOT_IDS.map((s, i) => [s, chosen[i]]),
	) as Record<SlotId, Chosen | undefined>;
	const missing = missingSlots(draft, byId);
	const ready = !loading && missing.length === 0;
	const desktop = useIsDesktop();

	const clear = (slot: SlotId) =>
		setDraft((d) => ({
			...d,
			[slot]: undefined,
			colours: { ...d.colours, [slot]: undefined },
		}));
	const change = (slot: SlotId) => go({ to: "/", search: { slot } });
	const { money, busy, once, make, dialog, priceOf } = useMaking();
	const cost = priceOf(draft.quality);
	const why = refusal(money, cost);
	const outfit = outfitOf(draft, person?.id);
	const open = (made: { id: string }) =>
		void navigate({ to: "/outfits/$id", params: { id: made.id } });
	const generate = () =>
		make(() => createOutfit({ data: { ...outfit, agreedUsd: cost } }), open);
	const keep = () => {
		const { quality: _, ...flat } = outfit;
		void once(() => keepOutfit({ data: flat })).then((o) => o && open(o));
	};
	// How the picture will be made from the photos there are (one's own only: who dresses someone never learns which
	// photos that person has). Said unless it is from all of them.
	const { mode } = useProfile();

	const pieces = [...UPPER, ...LOWER].filter((s) => bySlot[s]);
	// the draft already says how many pieces there are, while the rack is on its way
	const drafted = [...UPPER, ...LOWER].filter((s) => draft[s]);

	const makes = why === null;
	const total = sumOf(
		chosen.flatMap((c) =>
			c
				? [
						{
							price: c.colour.price,
							currency: c.piece.currency,
							owned: c.piece.owned,
						},
					]
				: [],
		),
		amount,
	);
	const footer = (
		<>
			{(loading || total) && (
				<div className="flex justify-between text-sm tabular-nums">
					<span className="caps">Total</span>
					<span>{loading ? <SkeletonBar className="w-14" /> : total}</span>
				</div>
			)}
			{money.on && (
				<div className="flex justify-between text-xs tabular-nums text-muted-foreground">
					<span className="caps">Picture</span>
					<span>about {usd(cost)}</span>
				</div>
			)}
			{money.on && !person && mode !== "full" && <PersonModeNote mode={mode} />}
			{money.on && (
				<Button
					size="lg"
					disabled={!ready || busy || !makes}
					onClick={generate}
					className="h-12 w-full pointer-coarse:h-12"
				>
					{busy ? "Starting…" : `Generate the outfit · ${usd(cost)}`}
				</Button>
			)}
			<Button
				size="lg"
				variant={money.on ? "outline" : "default"}
				disabled={!ready || busy}
				onClick={keep}
				className="h-12 w-full pointer-coarse:h-12"
			>
				{money.on ? "Keep it without a picture" : "Keep this outfit"}
			</Button>
			{!loading && !ready ? (
				<p className="text-xs text-muted-foreground">
					Still needed: {missing.map(missingLabel).join(", ")}.
				</p>
			) : (
				<MakingNote price={cost} />
			)}
		</>
	);

	return (
		<>
			<PageHeader
				title="The outfit"
				back="always"
				onBack={() => go({ to: "/" })}
				backLabel="Back to the fitting room"
				description={person && <span className="caps">For {person.name}</span>}
			/>
			<div
				aria-busy={loading || undefined}
				className="flex w-full max-w-xl flex-col gap-8"
			>
				{loading && <LoadingLabel>Loading the outfit</LoadingLabel>}

				{/* Flat-lay: outerwear, knit and top first, then trousers and shoes, three to a row. */}
				{loading && drafted.length > 0 ? (
					<div aria-hidden="true" className="grid grid-cols-3 gap-1.5">
						{drafted.map((s) => (
							<Skeleton key={s} className="aspect-square" />
						))}
					</div>
				) : pieces.length > 0 ? (
					<div className="grid grid-cols-3 gap-1.5">
						{pieces.map((s) => (
							<FlatLayTile key={s} chosen={bySlot[s] as Chosen} />
						))}
					</div>
				) : (
					<p className="text-sm text-muted-foreground">
						Nothing picked yet. Go back to the fitting room to choose the
						pieces.
					</p>
				)}

				<ul className="flex flex-col">
					{SLOT_IDS.map((slot) => {
						const at = bySlot[slot];
						if (!at && loading && draft[slot])
							return (
								<ItemRowSkeleton
									key={slot}
									thumb="size-14"
									gap="gap-3"
									className="border-b border-foreground/10 py-3"
									trailing={
										<>
											<div className="flex shrink-0 flex-col items-end gap-1">
												<SkeletonLine
													as="span"
													className="text-sm"
													bar="w-12"
												/>
												<SkeletonLine as="span" className="caps" bar="w-12" />
											</div>
											<span className="size-6 shrink-0" />
										</>
									}
								/>
							);
						if (!at)
							return (
								<li key={slot} className="border-b border-foreground/10">
									<ButtonBase
										onClick={() => change(slot)}
										className="flex w-full items-center gap-3 py-3 text-left"
									>
										<SlotThumb
											item={undefined}
											slot={slot}
											className="size-14"
											inverted={false}
										/>
										<span className="caps">
											{SLOTS[slot].required ? "Choose" : "Add"}{" "}
											{SLOTS[slot].label.toLowerCase()}
											{!SLOTS[slot].required && (
												<span className="text-muted-foreground">
													{" "}
													· optional
												</span>
											)}
										</span>
										<AddIcon className="ml-auto size-4 text-muted-foreground" />
									</ButtonBase>
								</li>
							);
						const { piece, colour } = at;
						const { hex } = colour;
						return (
							<li
								key={slot}
								className="flex items-center gap-3 border-b border-foreground/10 py-3"
							>
								<SlotThumb
									item={at}
									slot={slot}
									className="size-14"
									inverted={false}
								/>
								<div className="min-w-0 flex-1">
									<p className="caps text-muted-foreground">
										{SLOTS[slot].label}
										{slot === "outer" &&
											(draft.outerOpen ? " · open" : " · closed")}
									</p>
									<p className="truncate text-sm">{fullName(piece)}</p>
									<p className="flex items-center gap-1.5 text-xs text-muted-foreground">
										{hex && (
											<span
												className="inline-block size-2.5 ring-1 ring-foreground/15"
												style={{ backgroundColor: hex }}
											/>
										)}
										<span className="truncate">{colour.name}</span>
									</p>
								</div>
								<div className="flex shrink-0 flex-col items-end gap-1">
									<span className="text-sm tabular-nums">
										{price(colour.price, piece.currency, piece.owned)}
									</span>
									<Button
										variant="link"
										size="xs"
										onClick={() => change(slot)}
										className="h-auto px-0"
									>
										Change
									</Button>
								</div>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={`Remove ${piece.name}`}
									onClick={() => clear(slot)}
								>
									<CloseIcon className="size-4" />
								</Button>
							</li>
						);
					})}
				</ul>

				<div className="flex flex-col gap-6">
					<OutfitOptions draft={draft} setDraft={setDraft} />
				</div>

				{/* Desktop: at the end of the column. Phones: in the shell's dock row, on the tab bar. */}
				{desktop ? (
					<div className="flex flex-col gap-2">{footer}</div>
				) : (
					<Dock>
						<div className="dock bar flex flex-col gap-2 px-4 pt-3 pb-3">
							{footer}
						</div>
					</Dock>
				)}
			</div>
			{dialog}
		</>
	);
}

function FlatLayTile({ chosen: { slot, piece, colour } }: { chosen: Chosen }) {
	const photo = colour.photos[colour.ref];
	return (
		<div className="aspect-square bg-tile">
			{photo ? (
				<PieceImage
					photo={photo}
					sizes={SIZES.flatLay}
					alt={fullName(piece)}
					className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
				/>
			) : (
				<NoPhoto slot={slot} />
			)}
		</div>
	);
}
