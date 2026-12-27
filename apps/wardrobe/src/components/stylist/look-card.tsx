import { Button } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { Link } from "@lifewright/ui/link";
import { Skeleton } from "@lifewright/ui/skeleton";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { SparklesIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { ArrowRightIcon } from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { OUTFIT_SIZES } from "#/components/outfit-photo";
import { CardPhoto } from "#/components/stylist/item-carousel";
import {
	type Outfit,
	SLOT_IDS,
	type SlotId,
	type StylistLook,
} from "#/lib/contract";
import { useOutfitById } from "#/lib/data";
import { loadDraft, saveDraft } from "#/lib/draft";
import { setDressingFor } from "#/lib/dressing";
import { fullName, sumOf, useFormat } from "#/lib/format";
import { MakingNote, refusal, useMaking } from "#/lib/making";
import { removeOutfit } from "#/outfits/outfits.functions";
import { keepLook, tryLook } from "#/stylist/stylist.functions";

/** The cards' actions: a large Button, 44 px high, that may shrink in a grid column. */
export const ACTION = "h-11 min-w-0 px-3 pointer-coarse:h-11";

/** The outfit a tried look made: on its way, then its picture, or laid flat. */
function TriedOutfit({ outfit }: { outfit: Outfit }) {
	return (
		<div className="flex flex-col gap-2">
			<Link
				to="/outfits/$id"
				params={{ id: outfit.id }}
				className="relative block aspect-[2/3] w-full max-w-[260px] overflow-hidden bg-tile"
				aria-label="Open the outfit"
			>
				<OutfitImage outfit={outfit} sizes={OUTFIT_SIZES.card} />
			</Link>
			<Link
				to="/outfits/$id"
				params={{ id: outfit.id }}
				className="caps flex w-fit items-center gap-1.5 hover:underline"
			>
				Open the outfit
				<ArrowRightIcon className="size-4" />
			</Link>
		</div>
	);
}

/**
 * propose_outfit: the look card. The pieces per slot, the total and the stylist's reason, then "Try it on" with its
 * price, the only tap that spends, "Lay it flat", which is free, and "Edit in the fitting room", which writes the look
 * into the browser's draft.
 */
export function LookCard({
	look,
	onVariations,
	locked = false,
}: {
	look: StylistLook;
	/** "Variations": asks the stylist for a series around this look. */
	onVariations?: (look: StylistLook) => void;
	/** No new message can go now (a run is going, the conversation is full). */
	locked?: boolean;
}) {
	const { money, busy, make, once, dialog, priceOf } = useMaking();
	const { usd, money: amount } = useFormat();
	const navigate = useNavigate();
	// none: not tried yet, or they removed the outfit it made, and the look can be tried again
	const made = useOutfitById(look.outfitId);
	const cost = priceOf("medium");
	const can = refusal(money, cost) === null;

	const items = SLOT_IDS.flatMap((slot) =>
		look.items.filter((i) => i.slot === slot),
	);
	const toBuy = items.filter((i) => !i.owned);

	const edit = () => {
		// the stylist dresses the signed-in person only: the look lands in their own draft, never in the draft of someone
		// they dress
		setDressingFor(null);
		const next = {
			...loadDraft(),
			outerOpen: look.outerOpen,
			colours: {} as Partial<Record<SlotId, string>>,
		};
		for (const slot of SLOT_IDS) {
			const item = items.find((i) => i.slot === slot);
			next[slot] = item?.pieceId;
			if (item) next.colours[slot] = item.colour;
		}
		saveDraft(next);
		void navigate({ to: "/" });
	};
	const tryIt = () =>
		make(() =>
			tryLook({ data: { id: look.id, quality: "medium", agreedUsd: cost } }),
		);
	const flat = () =>
		void once(() => keepLook({ data: { id: look.id } }), {
			success: "Laid flat, and kept with your outfits",
			undo: (outfit) => removeOutfit({ data: { id: outfit.id } }),
		});

	return (
		<Card
			as="div"
			className="w-full min-w-0 gap-0 rounded-none border border-foreground py-0 ring-0"
			bodyClassName="p-0"
		>
			<div className="flex items-baseline justify-between gap-3 border-b border-foreground/10 px-4 py-3">
				<p className="caps shrink-0">The look · {items.length} pieces</p>
				<p className="text-right text-sm tabular-nums">
					{toBuy.length === 0
						? "All yours already"
						: look.total
							? amount(look.total.amount, look.total.currency)
							: sumOf(toBuy, amount)}
				</p>
			</div>

			{/* One column per piece, never wider than the card (minmax(0, 1fr)): five thumbnails fit a 390 px phone. From
			    640 px they stop at 120 px, so a look of three does not fill a desktop column with three big photos. */}
			<ul
				className="grid grid-cols-[repeat(var(--pieces),minmax(0,1fr))] gap-2 px-4 pt-4 sm:grid-cols-[repeat(var(--pieces),minmax(0,120px))]"
				style={{ "--pieces": Math.max(items.length, 3) } as CSSProperties}
			>
				{items.map((item) => (
					<li key={item.slot} className="flex min-w-0 flex-col gap-1">
						<CardPhoto item={item} sizes={SIZES_THUMB} />
						<p className="caps truncate text-[10px] text-muted-foreground">
							{SLOT_SHORT[item.slot]}
						</p>
						<p
							className="truncate text-xs leading-tight"
							title={fullName(item)}
						>
							{item.brand || item.name}
						</p>
						<p className="truncate text-xs tabular-nums">
							{item.owned
								? "Owned"
								: item.price !== null && amount(item.price, item.currency)}
						</p>
					</li>
				))}
			</ul>

			<div className="flex flex-col gap-4 p-4">
				<p className="text-sm leading-relaxed">{look.why}</p>

				{made ? (
					<>
						<TriedOutfit outfit={made} />
						<Button
							size="lg"
							variant="outline"
							onClick={edit}
							className={cn(ACTION, "sm:w-fit")}
						>
							Edit in the fitting room
						</Button>
					</>
				) : (
					<div className="flex flex-col gap-2">
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{can && (
								<Button
									size="lg"
									onClick={tryIt}
									disabled={busy}
									className={cn(ACTION, "sm:col-span-2")}
								>
									{busy && <Spinner aria-hidden />}
									Try it on · {usd(cost)}
								</Button>
							)}
							<Button
								size="lg"
								variant={can ? "outline" : "default"}
								onClick={flat}
								disabled={busy}
								className={ACTION}
							>
								Lay it flat
							</Button>
							<Button
								size="lg"
								variant="outline"
								onClick={edit}
								disabled={busy}
								className={ACTION}
							>
								Edit in the fitting room
							</Button>
						</div>
						<MakingNote price={cost} />
					</div>
				)}
				{onVariations && (
					<Button
						variant="ghost"
						onClick={() => onVariations(look)}
						disabled={locked}
						className="w-fit"
					>
						<SparklesIcon className="size-4" strokeWidth={1.5} />
						Variations
					</Button>
				)}
			</div>
			{dialog}
		</Card>
	);
}

/** The slot under a thumbnail, short enough for five across a phone. */
const SLOT_SHORT: Record<SlotId, string> = {
	shoes: "Shoes",
	bottom: "Bottom",
	base: "Base",
	knit: "Knit",
	outer: "Outer",
};

const SIZES_THUMB = "(min-width: 640px) 120px, 20vw";

/** While the thread is there but this look is not yet (a look event lost before a refetch). */
export function LookCardSkeleton() {
	return <Skeleton className="h-64 w-full" />;
}
