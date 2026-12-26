import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@lifewright/ui/dialog";
import { ScrollArea } from "@lifewright/ui/scroll-area";
import { Separator } from "@lifewright/ui/separator";
import {
	HistoryIcon,
	InfoIcon,
	QuoteIcon,
	ShieldCheckIcon,
	SquarePlayIcon,
} from "lucide-react";
import { useRef } from "react";

import { useCoach } from "#/lib/coach";

const steps = (name: string) => [
	{
		icon: SquarePlayIcon,
		title: "Built from what they really said",
		body: `The videos, articles or pages of ${name} that were read on your own computer, organized by topic and by date. Nothing else.`,
	},
	{
		icon: HistoryIcon,
		title: "Their current view comes first",
		body: "Where they changed their mind over the years, you get where they stand today.",
	},
	{
		icon: QuoteIcon,
		title: "Every answer shows its sources",
		body: "Each reference opens the video at the moment it is said, or the page.",
	},
	{
		icon: ShieldCheckIcon,
		title: "It says when they don’t cover something",
		body: `If ${name} never addressed your question, you’ll be told, and anything that isn’t from them is labeled as such.`,
	},
];

/** The same questions, when the app holds nobody. */
const WITHOUT = [
	{
		icon: QuoteIcon,
		title: "Your coach can be anyone you trust",
		body: "On your computer, ask your assistant to read the videos, articles or book of a coach you follow, and to give them to this app. Its answers then come from them, with the date and the link.",
	},
	{
		icon: ShieldCheckIcon,
		title: "Until then, nobody is quoted",
		body: "Your log, your plan and your progress work the same. Nothing here pretends to be someone’s advice.",
	},
];

export function HowItWorks({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	const title = useRef<HTMLHeadingElement>(null);
	const { held, name } = useCoach();
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				initialFocus={title}
				className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-lg"
			>
				<DialogHeader>
					<div className="flex items-center gap-2">
						<DialogTitle
							ref={title}
							tabIndex={-1}
							className="font-semibold text-lg tracking-tight outline-none"
						>
							How it works
						</DialogTitle>
						<span className="rounded-full bg-primary/8 px-1.5 py-px font-semibold text-[10px] text-primary-strong uppercase tracking-wide">
							beta
						</span>
					</div>
					<DialogDescription>
						{held
							? `Answers that come only from what ${name} said, with the moment to watch or the page to read.`
							: "Advice comes from a coach you choose, or from nobody."}
					</DialogDescription>
				</DialogHeader>
				<ScrollArea className="-mx-4 min-h-0 flex-1" viewportClassName="px-4">
					<div className="flex flex-col gap-4">
						<ol className="flex flex-col gap-4">
							{(held ? steps(name) : WITHOUT).map((s) => (
								<li key={s.title} className="flex gap-3">
									<span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
										<s.icon className="size-4" />
									</span>
									<div className="flex flex-col gap-0.5">
										<p className="font-semibold text-[15px] text-foreground leading-snug">
											{s.title}
										</p>
										<p className="text-muted-foreground text-sm leading-relaxed">
											{s.body}
										</p>
									</div>
								</li>
							))}
						</ol>
						<Separator />
						<div className="flex items-start gap-3 text-muted-foreground text-xs leading-relaxed">
							<InfoIcon className="mt-0.5 size-4 shrink-0" />
							<p>
								{held
									? `${name} ${held.names.length > 1 ? "have" : "has"} no part in this app and did not approve it. Not medical advice.`
									: "Not medical advice."}
							</p>
						</div>
					</div>
				</ScrollArea>
			</DialogContent>
		</Dialog>
	);
}
