import { cn } from "@lifewright/ui/utils";

import { useFormat } from "#/lib/format";
import { useStylist } from "#/lib/stylist";

/** What asking the stylist costs, said beside whatever asks: each answer is billed on the person's own key. */
export function AnswerCost({ className }: { className?: string }) {
	const { on, fake, turnUsd } = useStylist();
	const { usd } = useFormat();
	if (!on) return null;
	return (
		<p className={cn("text-xs text-balance text-muted-foreground", className)}>
			{fake
				? "Answers written by the app for trying the screens, nothing is billed"
				: `Each answer is billed on your Anthropic key: a few cents most of the time, ${usd(turnUsd)} at most`}
		</p>
	);
}
