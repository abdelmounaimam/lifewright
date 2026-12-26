// Under an advice, whose it is: one quiet line (who, when) that opens what they said, their exact words and
// the link to that second or page. The app gives it `await me.knowledge.statement("yt-abc#4")`; when a new
// version of the knowledge no longer has that statement, nothing is shown.

import type { Cited, Said } from "@lifewright/core/knowledge/search";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@lifewright/ui/collapsible";
import { Anchor } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import { ChevronDownIcon, ExternalLinkIcon, QuoteIcon } from "lucide-react";
import { useState } from "react";

import { formatDay } from "../dates";
import { useViewer } from "./viewer";

const WORDS = {
	source: "Source",
	/** not one of the voices the person chose */
	guest: "guest",
	noDate: "no date",
	holdsFor: "Holds for",
	/** the same person said otherwise later */
	changed: "changed since",
	later: "Said later",
};
export type SourceWords = typeof WORDS;

/** As precise as what is known: a year, a month, a day. */
function whenSaid(date: string, locale: string, noDate: string) {
	if (date === "unknown") return noDate;
	const [year, month, day] = date.split("-");
	if (!month) return String(Number(year));
	return formatDay(`${year}-${month}-${day ?? "01"}`, locale, {
		year: "numeric",
		month: "short",
		...(day && { day: "numeric" }),
	});
}

function Proof({ said, words }: { said: Said; words: SourceWords }) {
	const where = `${said.title}, ${said.place}`;
	return (
		<>
			<p lang={said.language} dir="auto" className="text-pretty">
				{said.says}
			</p>
			{said.for ? (
				<p dir="auto" className="text-muted-foreground">
					{words.holdsFor}: <span lang={said.language}>{said.for}</span>
				</p>
			) : null}
			<blockquote
				dir="auto"
				className="border-s-2 border-border ps-3 text-pretty text-muted-foreground"
			>
				“{said.quote}”
			</blockquote>
			{said.link ? (
				<Anchor
					href={said.link}
					target="_blank"
					rel="noopener noreferrer"
					className="flex min-h-11 items-center gap-1.5 self-start rounded-lg font-medium text-primary-strong hover:underline"
				>
					<span dir="auto" className="min-w-0 break-words">
						{where}
					</span>
					<ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden="true" />
				</Anchor>
			) : (
				<p dir="auto" className="text-muted-foreground">
					{where}
				</p>
			)}
		</>
	);
}

export function Source({
	source,
	words: given,
	className,
}: {
	source: Cited | null | undefined;
	/** the few words of the line, in the language of the app */
	words?: Partial<SourceWords>;
	className?: string;
}) {
	const { locale } = useViewer();
	const [open, setOpen] = useState(false);
	if (!source) return null;
	const words = { ...WORDS, ...given };
	const { latest } = source;
	const when = (said: Said) => whenSaid(said.date, locale, words.noDate);
	return (
		<Collapsible
			open={open}
			onOpenChange={setOpen}
			className={cn("flex flex-col text-meta", className)}
		>
			<CollapsibleTrigger className="pressable -mx-2 flex min-h-11 max-w-full items-center gap-1.5 self-start rounded-lg px-2 text-start text-muted-foreground transition-colors hover:text-foreground">
				<QuoteIcon aria-hidden="true" className="size-3.5 shrink-0" />
				<span className="min-w-0">
					<span className="sr-only">{words.source}:</span>{" "}
					{[
						source.voice,
						source.guest && words.guest,
						when(source),
						source.replacedBy && words.changed,
					]
						.filter(Boolean)
						.join(", ")}
				</span>
				<ChevronDownIcon
					aria-hidden="true"
					className={cn(
						"size-4 shrink-0 transition-transform duration-200",
						open && "rotate-180",
					)}
				/>
			</CollapsibleTrigger>
			<CollapsibleContent>
				{open ? (
					<div className="mb-2 flex flex-col gap-2 rounded-lg bg-muted px-3 pt-3 pb-1">
						<Proof said={source} words={words} />
						{latest ? (
							<div className="flex flex-col gap-2 border-t border-border pt-3">
								<p className="font-medium text-caution">
									{words.later}, {when(latest)}
								</p>
								<Proof said={latest} words={words} />
							</div>
						) : null}
					</div>
				) : null}
			</CollapsibleContent>
		</Collapsible>
	);
}
