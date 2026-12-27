import { Button } from "@lifewright/ui/button";
import { cn } from "@lifewright/ui/utils";
import { useInView } from "motion/react";
import { useRef } from "react";

import { ArrowRightIcon, HeartIcon, ShareIcon } from "#/components/icons";
import {
	OUTFIT_SIZES,
	OutfitPhoto,
	isPictured,
} from "#/components/outfit-photo";
import { type Outfit, VOTE_LIMITS } from "#/lib/contract";
import { groupViews } from "#/lib/outfits";

/*
 * The sharing showcase: how Friends › Votes sells the feature before the first share.
 *
 * ShareHero: a display line, the big black "Share outfits" button that opens Outfits in select mode, and ShareStage, a
 * small looping picture of the mechanic made from the person's own outfits.
 *
 * The stage moves with CSS keyframes on transform and opacity only (styles.css, "Share showcase"), runs only while on
 * screen (useInView) and holds its podium pose with "reduce motion".
 */

/** The front views of the person's latest finished outfits: the stage's cards. */
export function stageOutfits(outfits: Outfit[], n = 3): Outfit[] {
	return groupViews(outfits.filter((o) => !o.styledFor))
		.flatMap((views) => views.find(isPictured) ?? [])
		.slice(0, n);
}

/** What a share looks like, in about six seconds: three cards fan out, one gets a ♥, they land on the podium. */
export function ShareStage({
	outfits,
	className,
}: {
	outfits: Outfit[];
	className?: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const play = useInView(ref, { amount: 0.4 });
	// Silver on the left, gold in the middle (on top while they fly), bronze on the right.
	const cards: { key: "a" | "b" | "c"; outfit: Outfit | undefined }[] = [
		{ key: "a", outfit: outfits[1] },
		{ key: "c", outfit: outfits[2] },
		{ key: "b", outfit: outfits[0] },
	];
	return (
		<div
			ref={ref}
			aria-hidden
			data-play={play ? "" : undefined}
			className={cn("share-stage", className)}
		>
			<div className="share-step share-step-silver">
				<span>2</span>
			</div>
			<div className="share-step share-step-gold">
				<span>1</span>
			</div>
			<div className="share-step share-step-bronze">
				<span>3</span>
			</div>
			{cards.map(({ key, outfit }) => (
				<div
					key={key}
					className={cn("share-card share-anim", `share-card-${key}`)}
				>
					{outfit && isPictured(outfit) ? (
						<OutfitPhoto
							outfit={outfit}
							sizes={OUTFIT_SIZES.thumb}
							className="object-cover"
						/>
					) : (
						<span className="block size-full bg-border" />
					)}
					{key === "b" && (
						<span className="share-stamp share-anim">
							<HeartIcon className="size-full" strokeWidth={2.5} />
						</span>
					)}
				</div>
			))}
			{[0, 1, 2, 3, 4, 5].map((i) => (
				<span
					key={i}
					className={cn("share-confetti share-anim", `share-confetti-${i}`)}
				/>
			))}
		</div>
	);
}

/** The full hero: what sharing does, in one glance, and the way in. */
export function ShareHero({
	outfits,
	onStart,
	eyebrow = "Share & vote",
	steps = false,
	className,
}: {
	outfits: Outfit[];
	onStart: () => void;
	eyebrow?: string;
	/** The three steps on phones too (the empty Votes view has the room). */
	steps?: boolean;
	className?: string;
}) {
	return (
		<section
			aria-labelledby="share-hero-title"
			className={cn(
				"grid border border-foreground sm:grid-cols-[minmax(0,1fr)_minmax(0,300px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]",
				className,
			)}
		>
			<div className="grid grid-cols-[minmax(0,1fr)_minmax(0,42%)] sm:contents">
				<div className="flex flex-col gap-2 py-4 pr-2 pl-4 sm:justify-center sm:gap-3 sm:p-8 lg:px-12">
					<p className="caps flex items-center gap-2 text-muted-foreground">
						<span className="inline-block size-1.5 bg-primary" />
						{eyebrow}
					</p>
					<h2
						id="share-hero-title"
						className="wordmark text-[24px] leading-[1.04] sm:text-4xl lg:text-5xl"
					>
						Which one should I&nbsp;wear?
					</h2>
					<p className="font-[family-name:var(--font-display)] text-[17px] leading-snug sm:text-xl">
						Let your friends decide.
					</p>
					<ol className="caps mt-2 hidden flex-wrap gap-x-5 gap-y-1 text-muted-foreground sm:flex">
						<li>
							<b className="text-foreground">1</b> Pick up to{" "}
							{VOTE_LIMITS.outfits}
						</li>
						<li>
							<b className="text-foreground">2</b> Send the link
						</li>
						<li>
							<b className="text-foreground">3</b> Friends swipe and crown a top
							3
						</li>
					</ol>
					<StartButton
						onStart={onStart}
						className="mt-4 hidden self-start px-8 sm:flex"
					/>
				</div>
				<div className="flex items-center justify-center overflow-hidden bg-tile px-2 py-3 sm:order-last sm:px-8 sm:py-8">
					<ShareStage
						outfits={outfits}
						className="w-full max-w-[170px] sm:max-w-[230px] lg:max-w-[240px]"
					/>
				</div>
			</div>
			{/* Phones, where the steps do not fit next to the stage: on the empty Votes view, a row of three under it. */}
			{steps && (
				<ol className="grid grid-cols-3 border-t border-foreground sm:hidden">
					{STEPS.map(([n, text]) => (
						<li
							key={n}
							className="flex flex-col gap-1 border-r border-foreground px-3 py-3 last:border-r-0"
						>
							<span className="wordmark text-2xl leading-none">{n}</span>
							<span className="caps leading-snug">{text}</span>
						</li>
					))}
				</ol>
			)}
			<StartButton onStart={onStart} className="w-full sm:hidden" />
		</section>
	);
}

const STEPS: [string, string][] = [
	["1", `Pick up to ${VOTE_LIMITS.outfits}`],
	["2", "Send the link"],
	["3", "Friends swipe and vote"],
];

function StartButton({
	onStart,
	className,
	label = "Share outfits",
}: {
	onStart: () => void;
	className?: string;
	label?: string;
}) {
	return (
		<Button
			size="lg"
			onClick={onStart}
			className={cn("group h-12 gap-2.5 pointer-coarse:h-12", className)}
		>
			<ShareIcon className="size-4" />
			{label}
			<ArrowRightIcon className="size-4 transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none" />
		</Button>
	);
}
