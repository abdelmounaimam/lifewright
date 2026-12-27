import { ButtonBase } from "@lifewright/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { Link } from "@lifewright/ui/link";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { useEffect } from "react";

import { CheckIcon, ChevronDownIcon } from "#/components/icons";
import { useDressingFor, useStyling } from "#/lib/data";
import { setDressingFor, useStoredDressingFor } from "#/lib/dressing";

const ITEM = "justify-between gap-3 px-2";

/**
 * "You" or "For Noor": whom the fitting room dresses, in the header of the pages it changes. Only someone who dresses
 * another person has it. Dressing someone, it turns ink so the mode is never missed. It ends once the server no longer
 * gives the person.
 */
export function DressingSwitch() {
	const styling = useStyling();
	const stored = useStoredDressingFor();
	const person = useDressingFor();

	// The server's list is the truth: a person who withdrew is dropped from this device too (an external store, no fetch).
	useEffect(() => {
		if (!stored || styling.dressing.some((p) => p.id === stored)) return;
		setDressingFor(null);
		// The page starts over on the person's own fitting room: say why, so nobody generates for themselves by mistake.
		toast("You no longer dress this person", {
			description:
				"They ended it, or you did. The fitting room is yours again.",
		});
	}, [stored, styling]);

	if (!styling.dressing.length) return null;
	const label = person ? `For ${person.name}` : "You";

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={
					person
						? `Dressing ${person.name}. Change whom you dress`
						: "Dressing yourself. Dress someone else"
				}
				className={cn(
					"caps flex h-9 max-w-36 shrink-0 items-center gap-1.5 rounded-full px-3 ring-1 ring-inset outline-none transition focus-visible:ring-2 focus-visible:ring-ring",
					"lg:h-10 lg:max-w-none lg:justify-between lg:px-3",
					person
						? "bg-primary text-primary-foreground ring-primary"
						: "text-foreground ring-border hover:bg-accent data-open:bg-muted",
				)}
			>
				<span className="truncate">{label}</span>
				<ChevronDownIcon className="size-3.5 shrink-0" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" sideOffset={10} className="w-64">
				<div className="border-b px-2 py-2 text-xs font-normal text-muted-foreground">
					Whom the fitting room dresses. An outfit for someone else is theirs,
					and its picture is on your key.
				</div>
				<DropdownMenuItem
					className={ITEM}
					onSelect={() => setDressingFor(null)}
				>
					<span className="caps">You</span>
					{!person && <CheckIcon className="size-4" />}
				</DropdownMenuItem>
				{styling.dressing.map((p) => (
					<DropdownMenuItem
						key={p.id}
						className={ITEM}
						onSelect={() => setDressingFor(p.id)}
					>
						<span className="caps truncate">For {p.name}</span>
						{person?.id === p.id && <CheckIcon className="size-4" />}
					</DropdownMenuItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuItem
					className={ITEM}
					render={<Link to="/friends/stylists" />}
				>
					Who dresses whom
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Over the page while dressing someone: whose sizes and side the fitting room shows, and the way back. */
export function DressingStrip() {
	const person = useDressingFor();
	if (!person) return null;
	return (
		<div
			role="status"
			className="rounded-2xl bg-primary text-primary-foreground"
		>
			<div className="flex items-center justify-between gap-3 px-4 py-2 text-xs">
				<p className="min-w-0">
					<span className="caps">For {person.name}</span>
					<span className="opacity-60"> · their rack and sizes, your key</span>
				</p>
				<ButtonBase
					onClick={() => setDressingFor(null)}
					className="caps shrink-0 underline underline-offset-4 hover:opacity-70"
				>
					Back to you
				</ButtonBase>
			</div>
		</div>
	);
}
