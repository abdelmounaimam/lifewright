// "Ideas for dinner" on Today: three recipes for the next meal with nothing logged, under that meal's
// card, each with its figures and why it is proposed (engine/suggest.ts, the same answer as the
// connector's). A row opens the recipe, ready to log to this meal. "Other ideas" asks for recipes not
// shown yet, and comes back to the first ones after the last. A help, never in the way: no idea, no
// section.

import { endSessionIf } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { CARD_PAD_X, SURFACE } from "@lifewright/ui/page";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { RowList } from "#/components/kit/ui";
import type { RecipeSuggestions } from "#/food/contract";
import { useFormat } from "#/lib/use-format";

import { errorText, useFood, useOffline } from "./actions";
import { mealWord } from "./bits";
import { cardLine, reasonsLine } from "./recipe-logic";

export function RecipeIdeas({ first }: { first: RecipeSuggestions }) {
	const format = useFormat();
	const svc = useFood();
	const offline = useOffline();
	const [busy, setBusy] = useState(false);
	// the ideas asked for after the first ones, and every recipe shown so far
	const [later, setLater] = useState<RecipeSuggestions | null>(null);
	const [seen, setSeen] = useState<string[]>([]);
	// other first ideas (a write, another day): back to them. The same ones read again change nothing
	const key = [
		first.day,
		first.meal,
		...first.picks.map((p) => p.card.id),
	].join();
	const [from, setFrom] = useState(key);
	if (from !== key) {
		setFrom(key);
		setLater(null);
		setSeen([]);
	}
	const shown = later ?? first;
	const title = `Ideas for ${mealWord(first.meal)}`;
	const others = async () => {
		if (!shown.more) {
			setLater(null);
			setSeen([]);
			return;
		}
		const exclude = [...seen, ...shown.picks.map((p) => p.card.id)];
		setBusy(true);
		try {
			const { day, meal } = first;
			const next = await svc.suggestRecipes({ day, meal, exclude });
			if (next.picks.length === 0) return;
			setSeen(exclude);
			setLater(next);
		} catch (e) {
			if (!endSessionIf(e)) toast.error(errorText(e));
		} finally {
			setBusy(false);
		}
	};
	if (first.picks.length === 0) return null;
	return (
		<section aria-label={title} className={cn(SURFACE, "overflow-hidden")}>
			<h2
				className={cn(
					"pt-3.5 pb-1 font-medium text-meta text-muted-foreground",
					CARD_PAD_X,
				)}
			>
				{title}
			</h2>
			<RowList inset={16} insetSm={20}>
				{shown.picks.map(({ card, reasons }) => (
					<li key={card.id}>
						<Link
							to="/recipes/$recipeId"
							params={{ recipeId: card.id }}
							search={{ meal: first.meal, day: first.day }}
							state={{ from: "Today" }}
							className="pressable flex min-h-14 items-center gap-3 py-2.5 pr-3 pl-4 outline-none focus-visible:bg-muted sm:pl-5"
						>
							<span className="flex min-w-0 flex-1 flex-col gap-0.5">
								<span className="text-pretty font-medium text-body">
									{card.name}
								</span>
								<span className="amount text-meta text-muted-foreground">
									{cardLine(format, card)}
								</span>
								{reasonsLine(reasons) ? (
									<span className="amount text-pretty text-meta text-muted-foreground">
										{reasonsLine(reasons)}
									</span>
								) : null}
							</span>
							<ChevronRightIcon
								className="size-4 shrink-0 text-subtle-foreground"
								aria-hidden="true"
							/>
						</Link>
					</li>
				))}
			</RowList>
			{first.more ? (
				<div className={cn("border-border border-t py-1.5", CARD_PAD_X)}>
					<Button
						variant="quiet"
						size="sm"
						className="-ml-2.5 pointer-coarse:-ml-3.5"
						disabled={busy || offline}
						onClick={() => void others()}
					>
						{shown.more ? "Other ideas" : "Back to the first ideas"}
					</Button>
				</div>
			) : null}
		</section>
	);
}
