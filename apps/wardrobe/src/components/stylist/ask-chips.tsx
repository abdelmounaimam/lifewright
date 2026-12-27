import { Button } from "@lifewright/ui/button";
import { RadioGroup, RadioGroupItem } from "@lifewright/ui/radio-group";
import {
	ToggleGroupItem,
	ToggleGroupMultiple,
} from "@lifewright/ui/toggle-group";
import { cn } from "@lifewright/ui/utils";
import { useState } from "react";

import { CheckIcon } from "#/components/icons";
import type { StylistBlock } from "#/lib/contract";

type Ask = Extract<StylistBlock, { type: "ask" }>;

/**
 * Several answers: the library's toggle buttons laid out as separate chips (not a joined bar). One answer: the
 * library's radio group with the same chip look (a radio sends at once). A chosen answer stays filled.
 */
const CHIPS = "flex w-full flex-wrap gap-2 shadow-none";
const CHIP =
	"caps not-first:ml-0 min-w-0 shrink rounded-lg px-3 text-xs tracking-[0.1em] first:rounded-lg last:rounded-lg disabled:opacity-100 disabled:not-data-pressed:text-muted-foreground data-disabled:opacity-100 data-disabled:not-data-pressed:text-muted-foreground";
const RADIO_CHIP =
	"caps inline-flex h-9 min-w-0 shrink items-center justify-center rounded-lg border border-input bg-background px-3 text-xs font-medium tracking-[0.1em] outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-disabled:pointer-events-none data-disabled:not-data-checked:border-foreground/10 data-disabled:not-data-checked:text-muted-foreground pointer-coarse:h-10 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground";

/**
 * ask: one question with chips. One choice sends at once; several are picked then sent. The composer
 * stays open for the person's own words. Once answered, or when the thread moved on, the chips are disabled and show
 * the answer.
 */
export function AskChips({
	block,
	open,
	onAnswer,
}: {
	block: Ask;
	/** This is the ask the next message answers (lib/stylist-events openAsk). */
	open: boolean;
	onAnswer: (answers: string[]) => void;
}) {
	const [picked, setPicked] = useState<string[]>([]);
	const answered = block.answer ?? [];
	const enabled = open && block.answer === null;
	const value = enabled ? picked : answered;

	return (
		<div className="flex min-w-0 flex-col gap-2.5">
			<p className="text-sm font-medium">{block.question}</p>
			{block.multiple ? (
				<ToggleGroupMultiple
					label={block.question}
					value={value}
					onChange={setPicked}
					disabled={!enabled}
					className={CHIPS}
				>
					{block.choices.map((c) => (
						<ToggleGroupItem key={c} value={c} className={CHIP}>
							<span className="truncate">{c}</span>
						</ToggleGroupItem>
					))}
				</ToggleGroupMultiple>
			) : (
				<RadioGroup
					aria-label={block.question}
					value={value[0] ?? null}
					onValueChange={(v) => v && onAnswer([v])}
					disabled={!enabled}
					className={CHIPS}
				>
					{block.choices.map((c) => (
						<RadioGroupItem key={c} value={c} className={RADIO_CHIP}>
							<span className="truncate">{c}</span>
						</RadioGroupItem>
					))}
				</RadioGroup>
			)}
			{block.multiple && enabled && (
				<Button
					disabled={picked.length === 0}
					onClick={() => onAnswer(picked)}
					className="w-fit"
				>
					Send {picked.length > 0 && `· ${picked.length}`}
				</Button>
			)}
			{block.answer !== null && (
				<p
					className={cn(
						"flex items-center gap-1.5 text-xs text-muted-foreground",
					)}
				>
					<CheckIcon className="size-3.5" />
					Answered
				</p>
			)}
		</div>
	);
}
