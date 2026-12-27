import { Button } from "@lifewright/ui/button";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { SparklesIcon } from "lucide-react";

import type { StylistContext } from "#/lib/contract";
import { useStartConversation, useStylist } from "#/lib/stylist";

/**
 * Opens a conversation from somewhere else in the app: "Ask the stylist to rework this" on an outfit, "What goes with
 * this?" on a piece. The first message and what it is about go with it; the thread opens on the answer. Without a key,
 * the tap leads to the Stylist, which says how to turn it on.
 */
export function AskStylistButton({
	label,
	text,
	context,
	className,
}: {
	label: string;
	/** The first message, as if the person typed it. */
	text: string;
	context: StylistContext;
	className?: string;
}) {
	const { start, busy } = useStartConversation();
	const { on } = useStylist();
	const navigate = useNavigate();
	return (
		<Button
			variant="outline"
			size="lg"
			disabled={busy}
			onClick={() =>
				on ? void start(text, context) : void navigate({ to: "/stylist" })
			}
			className={cn("h-12 w-full px-4 pointer-coarse:h-12", className)}
		>
			{busy ? (
				<Spinner aria-hidden />
			) : (
				<SparklesIcon className="size-4" strokeWidth={1.5} />
			)}
			{label}
		</Button>
	);
}
