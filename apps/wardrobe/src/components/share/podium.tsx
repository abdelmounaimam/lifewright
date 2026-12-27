import { cn } from "@lifewright/ui/utils";
import type { ReactNode, Ref } from "react";

import { PODIUM_STEPS, type PodiumStep } from "#/lib/contract";

/*
 * The podium: silver, gold, bronze side by side, gold in the middle and tallest. Each step carries a 2:3 slot above it
 * for an outfit photo. Used by the visitor's podium (the slots are drop targets) and by the owner's results.
 */

const ORDER: PodiumStep[] = ["silver", "gold", "bronze"];
const STEP_H: Record<PodiumStep, string> = {
	gold: "h-16",
	silver: "h-11",
	bronze: "h-8",
};
export const NUMBER: Record<PodiumStep, string> = {
	gold: "1",
	silver: "2",
	bronze: "3",
};
export const STEP_LABEL: Record<PodiumStep, string> = {
	gold: "Gold",
	silver: "Silver",
	bronze: "Bronze",
};
/** The thin line on top of each step (and of the medals of a stylist series). */
export const METAL: Record<PodiumStep, string> = {
	gold: "#c9a227",
	silver: "#a8a8a8",
	bronze: "#a8673a",
};

export interface PodiumPlace {
	step: PodiumStep;
	/** The photo (or an empty slot) above the step. */
	content: ReactNode;
	/** A line under the step: the score, a hint. */
	caption?: ReactNode;
}

export function Podium({
	places,
	steps = [...PODIUM_STEPS],
	slotRef,
	highlight,
	className,
}: {
	places: PodiumPlace[];
	/** Which steps exist (two when only two outfits were liked). */
	steps?: PodiumStep[];
	slotRef?: (step: PodiumStep) => Ref<HTMLDivElement>;
	/** A step under a dragged photo. */
	highlight?: PodiumStep | null;
	className?: string;
}) {
	const byStep = new Map(places.map((p) => [p.step, p]));
	return (
		// Two steps (two liked outfits): silver and gold only, the pair centred at two thirds of the width.
		<div
			className={cn(
				"grid items-end gap-2",
				steps.length < 3 && "mx-auto w-2/3",
				className,
			)}
			style={{
				gridTemplateColumns: `repeat(${ORDER.filter((s) => steps.includes(s)).length}, minmax(0, 1fr))`,
			}}
		>
			{ORDER.filter((s) => steps.includes(s)).map((step) => {
				const place = byStep.get(step);
				return (
					<div key={step} className="flex min-w-0 flex-col items-stretch">
						<div
							ref={slotRef?.(step)}
							data-step={step}
							className={cn(
								"relative aspect-[2/3] w-full transition-[outline-color] duration-150",
								step !== "gold" && "mx-auto w-[86%]",
								highlight === step
									? "outline-2 outline-offset-2 outline-foreground"
									: "outline-2 outline-offset-2 outline-transparent",
							)}
						>
							{place?.content}
						</div>
						<div
							className={cn(
								"mt-2 flex items-start justify-center bg-primary pt-1.5 text-primary-foreground",
								STEP_H[step],
							)}
							style={{ boxShadow: `inset 0 3px 0 ${METAL[step]}` }}
						>
							<span className="wordmark text-[22px] leading-none">
								{NUMBER[step]}
							</span>
						</div>
						{place?.caption && (
							<div className="mt-1.5 text-center">{place.caption}</div>
						)}
					</div>
				);
			})}
		</div>
	);
}
