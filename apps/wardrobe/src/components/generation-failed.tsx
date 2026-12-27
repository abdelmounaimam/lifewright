import { Alert } from "@lifewright/ui/alert";
import { Button } from "@lifewright/ui/button";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ImageOffIcon, RotateCwIcon } from "lucide-react";

import {
	FAILURE_TEXT,
	type FailureKind,
	type Outfit,
	SLOT_IDS,
} from "#/lib/contract";
import { loadDraft, saveDraft } from "#/lib/draft";
import { useFormat } from "#/lib/format";
import { MakingNote } from "#/lib/making";

/*
 * A picture that failed, said plainly (src/pictures/failures.ts): a title and a sentence for the kind of failure, what
 * it was billed, and what to do next. The service's own message never shows here.
 */

/** The service may have billed it: another try can be a second bill, so the button says that it pays again. */
export const maybeBilled = (kind: FailureKind) =>
	kind === "uncertain" || kind === "cut";

const textOf = (outfit: Outfit) =>
	outfit.failure ?? { kind: "unknown" as const, ...FAILURE_TEXT.unknown };

/** Puts the pieces of an outfit back in the draft of the fitting room. */
export function draftFrom(outfit: Outfit) {
	const next = {
		...loadDraft(),
		outerOpen: outfit.slots.outerOpen,
		colours: { ...outfit.slots.colours },
	};
	for (const slot of SLOT_IDS) next[slot] = outfit.slots[slot] ?? undefined;
	saveDraft(next);
}

/** The page of an outfit: in place of the picture, the reason and the next steps. */
export function GenerationFailed({
	outfit,
	onRetry,
	retrying = false,
	canEdit = true,
	className,
}: {
	outfit: Outfit;
	/** Asks for this picture again; left out: no such button. */
	onRetry?: { ask: () => void; price: number; off: boolean };
	retrying?: boolean;
	/** "Change the pieces" puts them back in the Fitting Room; off for an outfit made for someone else. */
	canEdit?: boolean;
	className?: string;
}) {
	const navigate = useNavigate();
	const { kind, title, message } = textOf(outfit);
	// A refusal is about the pieces or the photo: changing them comes first. Otherwise trying again comes first.
	const editFirst = kind === "refused" || kind === "not_drawn";
	const unsure = maybeBilled(kind);

	const { usd } = useFormat();
	const edit = () => {
		draftFrom(outfit);
		void navigate({ to: "/" });
	};

	const retry = onRetry && kind !== "not_drawn" && (
		<Button
			size="lg"
			variant={editFirst ? "outline" : "default"}
			onClick={onRetry.ask}
			disabled={retrying || onRetry.off}
			className="h-11 px-5"
		>
			{retrying ? (
				<Spinner aria-hidden />
			) : (
				<RotateCwIcon aria-hidden className="size-4" strokeWidth={1.5} />
			)}
			{retrying
				? "Starting…"
				: unsure
					? `Pay for a second one · ${usd(onRetry.price)}`
					: `Try again · ${usd(onRetry.price)}`}
		</Button>
	);
	const change = canEdit && (
		<Button
			size="lg"
			variant={editFirst ? "default" : "outline"}
			onClick={edit}
			className="h-11 px-5"
		>
			Change the pieces
		</Button>
	);

	return (
		<Alert
			className={cn(
				"flex aspect-[2/3] max-h-[70svh] w-full flex-col items-center justify-center gap-5 rounded-none border-0 bg-tile px-8 text-center text-foreground",
				className,
			)}
		>
			<ImageOffIcon
				aria-hidden
				className="size-8 text-foreground/40"
				strokeWidth={1.25}
			/>
			<div className="flex max-w-80 flex-col gap-2">
				<h2 className="caps">{title}</h2>
				<p className="text-sm text-balance text-muted-foreground">{message}</p>
				{/* a bill that is known is in the sentence already; one that someone else paid is not said */}
				{unsure && outfit.costUsd > 0 ? (
					<p className="text-sm">
						Counted in your month: {usd(outfit.costUsd)}.
					</p>
				) : (
					!unsure &&
					kind !== "not_drawn" &&
					outfit.costUsd < 0.001 &&
					!outfit.styledBy && <p className="text-sm">It cost nothing.</p>
				)}
			</div>
			{(retry || change) && (
				<div className="flex w-full max-w-72 flex-col gap-2">
					{editFirst ? (
						<>
							{change}
							{retry}
						</>
					) : (
						<>
							{retry}
							{change}
						</>
					)}
				</div>
			)}
			{onRetry?.off && retry && <MakingNote price={onRetry.price} />}
		</Alert>
	);
}

/** A card in a grid (Outfits, the people they dress, a look of the stylist): the short version, no buttons. */
export function GenerationFailedMini({
	outfit,
	className,
}: {
	outfit: Outfit;
	className?: string;
}) {
	const { kind, title } = textOf(outfit);
	const { usd } = useFormat();
	return (
		<div
			className={cn(
				"flex size-full flex-col items-center justify-center gap-2 bg-tile p-4 text-center",
				className,
			)}
		>
			<ImageOffIcon
				aria-hidden
				className="size-6 text-foreground/40"
				strokeWidth={1.25}
			/>
			<span className="caps text-balance">{title}</span>
			{outfit.costUsd > 0 && (
				<span className="text-xs text-muted-foreground">
					{maybeBilled(kind) ? "Perhaps billed" : "Billed"}{" "}
					{usd(outfit.costUsd)}
				</span>
			)}
		</div>
	);
}
