// What several screens show the same way: where an application stands, the words of a company.

import { type Status, StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import {
	BanIcon,
	CheckIcon,
	CircleDashedIcon,
	ClockIcon,
	type LucideIcon,
	MessagesSquareIcon,
	MoonIcon,
} from "lucide-react";

import type { Standing } from "#/jobs/contract";
import { stateOf } from "#/jobs/words";

const STANDS: Record<Standing["state"], { status: Status; icon: LucideIcon }> =
	{
		to_send: { status: "neutral", icon: CircleDashedIcon },
		waiting: { status: "neutral", icon: ClockIcon },
		talking: { status: "info", icon: MessagesSquareIcon },
		offer: { status: "good", icon: CheckIcon },
		// a no is how most applications end: it is said, without an alarm
		silent: { status: "neutral", icon: MoonIcon },
		refused: { status: "neutral", icon: BanIcon },
		closed: { status: "neutral", icon: BanIcon },
		withdrawn: { status: "neutral", icon: BanIcon },
	};

export const StatePill = ({ standing }: { standing: Standing }) => (
	<StatusPill {...STANDS[standing.state]}>{stateOf(standing)}</StatusPill>
);

/** Words as they were written, with their line breaks. */
export const Words = ({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) => (
	<div
		className={cn(
			"whitespace-pre-wrap break-words text-body leading-relaxed",
			className,
		)}
	>
		{children}
	</div>
);
