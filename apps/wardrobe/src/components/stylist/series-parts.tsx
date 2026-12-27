import { Anchor } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import { ArrowUpRightIcon } from "lucide-react";

import { CloseIcon, HeartIcon } from "#/components/icons";
import { PieceImage } from "#/components/piece-image";
import { METAL, NUMBER, STEP_LABEL } from "#/components/share/podium";
import { NoPhoto } from "#/components/slot-icons";
import {
	type Outfit,
	type OutfitPiece,
	type PodiumStep,
	type SeriesResult,
	SLOTS,
	type StylistLook,
} from "#/lib/contract";
import { fullName, sumOf, useFormat } from "#/lib/format";
import { SIZES } from "#/lib/images";

/*
 * Small pieces the series board, its viewer, the vote receipt and the pick card share: an outfit's pieces as rows, the
 * podium medals and the heart and cross marks (in the colours of the public vote page).
 */

export const LIKE = "#12a150";
export const NOPE = "#e5322d";

type Row = Pick<
	OutfitPiece,
	"slot" | "brand" | "name" | "price" | "currency" | "owned" | "url" | "photo"
> & { colour: string };
export const rowsOf = (outfit: Outfit): Row[] =>
	outfit.pieces.map((p) => ({ ...p, colour: p.colour.name }));
export const rowsOfLook = (look: StylistLook): Row[] =>
	look.items.map((p) => ({ ...p, colour: p.colourName }));

/** The pieces as rows (thumbnail, slot and brand, name, colour, price with its page), then the total. */
export function PieceList({
	pieces,
	className,
}: {
	pieces: Row[];
	className?: string;
}) {
	const { money, price } = useFormat();
	const total = sumOf(pieces, money);
	return (
		<div className={cn("flex min-w-0 flex-col", className)}>
			<ul className="flex flex-col divide-y divide-foreground/10">
				{pieces.map((p) => (
					<li key={p.slot} className="flex items-center gap-3 py-2">
						<span className="size-14 shrink-0 bg-tile">
							{p.photo ? (
								<PieceImage
									photo={p.photo}
									sizes={SIZES.thumb}
									className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
								/>
							) : (
								<NoPhoto slot={p.slot} />
							)}
						</span>
						<span className="min-w-0 flex-1">
							<span className="caps block truncate text-muted-foreground">
								{[SLOTS[p.slot].label, p.brand].filter(Boolean).join(" · ")}
							</span>
							<span className="block truncate text-sm">{p.name}</span>
							<span className="block truncate text-xs text-muted-foreground">
								{p.colour}
							</span>
						</span>
						{p.url ? (
							<Anchor
								href={p.url}
								target="_blank"
								rel="noreferrer"
								aria-label={`Open the page of ${fullName(p)}`}
								className="flex shrink-0 items-center gap-1 text-sm tabular-nums underline-offset-2 hover:underline"
							>
								{price(p.price, p.currency, p.owned)}
								<ArrowUpRightIcon className="size-3.5" />
							</Anchor>
						) : (
							<span className="shrink-0 text-sm tabular-nums">
								{price(p.price, p.currency, p.owned)}
							</span>
						)}
					</li>
				))}
			</ul>
			{pieces.length > 0 && total && (
				<p className="flex justify-between gap-3 border-t border-foreground pt-2 text-sm tabular-nums">
					<span className="caps">Total</span>
					<span className="text-right">{total}</span>
				</p>
			)}
		</div>
	);
}

const STEPS: Record<string, PodiumStep> = {
	gold: "gold",
	silver: "silver",
	bronze: "bronze",
};

/** A podium place on a photo: the black step of the Podium, its metal line on top, the number in the wordmark face. */
export function Medal({
	step,
	className,
}: {
	step: PodiumStep;
	className?: string;
}) {
	return (
		<span
			role="img"
			aria-label={STEP_LABEL[step]}
			className={cn(
				"flex size-6 items-center justify-center bg-primary pt-0.5 text-primary-foreground",
				className,
			)}
			style={{ boxShadow: `inset 0 2px 0 ${METAL[step]}` }}
		>
			<span className="wordmark text-[15px] leading-none">{NUMBER[step]}</span>
		</span>
	);
}

/** How a tile came out, as a mark on its photo: a medal, a heart, a cross; nothing when skipped. */
export function ResultMark({
	result,
	className,
}: {
	result: SeriesResult;
	className?: string;
}) {
	const step = STEPS[result];
	if (step) return <Medal step={step} className={className} />;
	if (result === "liked")
		return (
			<span
				role="img"
				aria-label="Liked"
				className={cn(
					"flex size-6 items-center justify-center bg-card",
					className,
				)}
			>
				<HeartIcon className="size-4" style={{ color: LIKE }} strokeWidth={2} />
			</span>
		);
	if (result === "disliked")
		return (
			<span
				role="img"
				aria-label="Not for me"
				className={cn(
					"flex size-6 items-center justify-center bg-card",
					className,
				)}
			>
				<CloseIcon className="size-4" style={{ color: NOPE }} strokeWidth={2} />
			</span>
		);
	return null;
}
