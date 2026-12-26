import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@lifewright/ui/collapsible";
import { cn } from "@lifewright/ui/utils";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

/** What explains a card, one tap away: a quiet toggle and the details under it. */
export function Disclosure({
	children,
	label = "Details",
	className,
}: {
	children: React.ReactNode;
	label?: string;
	className?: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Collapsible
			open={open}
			onOpenChange={setOpen}
			className={cn("flex flex-col", className)}
		>
			<CollapsibleTrigger className="pressable -mx-2 flex min-h-11 items-center gap-1.5 self-start rounded-lg px-2 font-medium text-meta text-muted-foreground transition-colors hover:text-foreground">
				{open ? `Hide ${label.toLowerCase()}` : label}
				<ChevronDownIcon
					aria-hidden="true"
					className={cn(
						"size-4 transition-transform duration-200",
						open && "rotate-180",
					)}
				/>
			</CollapsibleTrigger>
			<CollapsibleContent className="pt-1">
				{open ? children : null}
			</CollapsibleContent>
		</Collapsible>
	);
}
