import { cn } from "@lifewright/ui/utils";
import { useEffect, useMemo, useState } from "react";

import { PieceImage } from "#/components/piece-image";
import { NoPhoto } from "#/components/slot-icons";
import type { Outfit, SlotId } from "#/lib/contract";
import { fullName } from "#/lib/format";
import { SIZES } from "#/lib/images";

/** Rough times by quality, in seconds, used to pace the bar. */
const EXPECTED_SECONDS: Record<Outfit["quality"], number> = {
	low: 20,
	medium: 45,
	high: 90,
};
const STEP_MS = 2600;

const VERB: Record<SlotId, string> = {
	shoes: "Lacing up the",
	bottom: "Fitting the",
	base: "Putting on the",
	knit: "Layering the",
	outer: "Layering the",
};

function steps(outfit: Outfit) {
	const list: { text: string; itemIndex: number }[] = [
		{
			text: outfit.styledFor
				? `Reading the photos of ${outfit.styledFor.name}`
				: "Reading your photos",
			itemIndex: -1,
		},
	];
	if (outfit.angle !== "front")
		list.push({
			text:
				outfit.angle === "back" ? "Turning around" : "Turning three-quarter",
			itemIndex: -1,
		});
	outfit.pieces.forEach((piece, i) => {
		const { slot } = piece;
		const open =
			slot === "outer" ? (outfit.slots.outerOpen ? ", open" : ", closed") : "";
		list.push({
			text: `${VERB[slot]} ${fullName(piece)}${open}`,
			itemIndex: i,
		});
	});
	list.push({
		text:
			outfit.setting === "street"
				? "Setting the scene: a street"
				: "Setting up the studio light",
		itemIndex: outfit.pieces.length,
	});
	list.push({ text: "Developing the photo", itemIndex: outfit.pieces.length });
	return list;
}

/** A coat hanger drawing itself stroke by stroke (its animation is in styles.css). */
export function HangerMark({ className }: { className?: string }) {
	return (
		<svg
			viewBox="0 0 64 64"
			className={cn("hanger-draw", className)}
			aria-hidden
		>
			<g fill="none" stroke="currentColor">
				<path
					pathLength={1}
					className="hanger-hook"
					d="M32 25.5v-4.6c0-2.9 6-3.8 6-9.2 0-3.6-2.7-6.4-6.2-6.4-3.3 0-6 2.5-6.2 5.7"
					strokeWidth={2.4}
					strokeLinecap="round"
				/>
				<path
					pathLength={1}
					className="hanger-arms"
					d="M32 25.5 7.5 45M32 25.5 56.5 45"
					strokeWidth={1.6}
				/>
				<path
					pathLength={1}
					className="hanger-bar"
					d="M5.5 46.8h53"
					strokeWidth={4.4}
				/>
			</g>
		</svg>
	);
}

/**
 * The bar fills along the time expected for this quality and slows near the end: it never says done before the
 * picture is there. A negative delay puts it where it should be when the page is opened halfway.
 */
function ProgressBar({ outfit }: { outfit: Outfit }) {
	const since = outfit.startedAt ?? outfit.createdAt;
	// how far it was when the bar came on screen: from there it moves by itself
	const elapsed = useMemo(
		() => Math.max(0, (Date.now() - new Date(since).getTime()) / 1000),
		[since],
	);
	// waiting: nothing is drawn yet, the bar stays empty
	if (outfit.status === "queued")
		return <div className="h-px w-full bg-foreground/10" />;
	return (
		<div className="h-px w-full bg-foreground/10">
			<div
				className="gen-progress h-full bg-primary"
				// the server drew it a moment before the browser did
				suppressHydrationWarning
				style={{
					animationDuration: `${EXPECTED_SECONDS[outfit.quality] * 1.6}s`,
					animationDelay: `-${elapsed}s`,
				}}
			/>
		</div>
	);
}

/** Where a waiting picture stands; everyone on this copy shares one line. Null when it is not waiting. */
export function queueText(outfit: Outfit, short = false) {
	if (outfit.status !== "queued") return null;
	const p = outfit.place;
	if (p === null) return short ? "Sending…" : "Sending the request";
	if (p === 1) return "Next in line";
	return short
		? `In line · ${p}`
		: `${p - 1} outfit${p > 2 ? "s" : ""} ahead of yours`;
}

/** The page of an outfit while its picture is made: hanger, the chosen pieces put on one by one, the current step, the bar. */
export function GeneratingLoader({ outfit }: { outfit: Outfit }) {
	const list = steps(outfit);
	const [tick, setTick] = useState(0);
	// only the pace of the captions: the outfit itself comes by the live screen
	useEffect(() => {
		const id = window.setInterval(() => setTick((t) => t + 1), STEP_MS);
		return () => window.clearInterval(id);
	}, []);
	const waiting = queueText(outfit);
	// In the queue the pieces wait too: none is being put on.
	const step = waiting
		? { text: waiting, itemIndex: -1 }
		: (list[tick % list.length] as (typeof list)[number]);

	return (
		<div className="relative flex aspect-[2/3] flex-col items-center justify-between overflow-hidden bg-tile px-6 pt-10 pb-6 text-center sm:px-10">
			<span className="caps text-muted-foreground">
				{waiting ? "In the queue" : "Generating the outfit"}
			</span>

			<HangerMark className="w-28 text-foreground sm:w-36" />

			<div className="flex w-full flex-col items-center gap-5">
				<div className="flex justify-center gap-2">
					{outfit.pieces.map((piece, i) => (
						<div
							key={piece.slot}
							className={cn(
								"size-11 bg-card transition-all duration-500 sm:size-14",
								i < step.itemIndex
									? "translate-y-0 opacity-60"
									: i === step.itemIndex
										? "-translate-y-1 opacity-100 ring-1 ring-foreground"
										: "translate-y-1 opacity-15",
							)}
						>
							{piece.photo ? (
								<PieceImage
									photo={piece.photo}
									sizes={SIZES.thumb}
									className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
								/>
							) : (
								<NoPhoto slot={piece.slot} />
							)}
						</div>
					))}
				</div>
				<p
					key={waiting ?? tick}
					className="gen-caption caps min-h-8 max-w-xs text-balance"
				>
					{step.text}
					{waiting ? "" : "…"}
				</p>
				<ProgressBar outfit={outfit} />
				<span className="text-xs text-muted-foreground">
					You can leave this page, it keeps going.
				</span>
			</div>
		</div>
	);
}

/** Light version for gallery cards: the hanger and the bar. */
export function GeneratingMini({ outfit }: { outfit: Outfit }) {
	return (
		<div className="flex size-full flex-col items-center justify-center gap-3 px-4 text-center">
			<HangerMark className="w-14 text-foreground" />
			<span className="caps">{queueText(outfit, true) ?? "Generating…"}</span>
			<div className="w-2/3">
				<ProgressBar outfit={outfit} />
			</div>
		</div>
	);
}
