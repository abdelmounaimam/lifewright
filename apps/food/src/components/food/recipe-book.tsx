// The recipe book (/recipes): every recipe of the book as one row (name, then kcal, protein and time per
// serving with the method the card shows, then quiet chips that help choosing), leading to its page. A
// meal filter and "Only what I can cook" (on by default) sit above the list; both live in the address
// (?filter=, ?all=1), so Back from a recipe returns to the same list. What they keep comes first, then
// their own recipes; "Not for me" goes last, never hidden. With the filter on All, the
// recipes are grouped under a heading per meal. No pictures: text only.

import { Button } from "@lifewright/ui/button";
import { EmptyState } from "@lifewright/ui/empty-state";
import { Link } from "@lifewright/ui/link";
import { SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { SwitchControl } from "@lifewright/ui/switch";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChefHatIcon, ChevronRightIcon } from "lucide-react";
import { useId } from "react";

import { NativeSelect } from "#/components/kit/form";
import { RowList } from "#/components/kit/ui";
import type { Equipment, RecipeCard } from "#/food/contract";
import { useFormat } from "#/lib/use-format";

import {
	aboutChips,
	type BookSearch,
	cardLine,
	groupLabel,
	groupRecipes,
	hiddenLine,
	inFilter,
	isMealFilter,
	MEAL_FILTERS,
	missingEquipment,
	needsLine,
	orderCards,
	shownFilter,
	tagChips,
} from "./recipe-logic";

/** A quiet chip: a fact that helps choosing, never a verdict on the food. */
export function Chip({ children }: { children: React.ReactNode }) {
	return (
		<span className="inline-flex h-5 shrink-0 items-center rounded-full bg-foreground/6 px-1.5 font-medium text-caption text-muted-foreground">
			{children}
		</span>
	);
}

function RecipeRow({
	card,
	equipment,
	search,
}: {
	card: RecipeCard;
	equipment: Equipment[] | null;
	search: BookSearch;
}) {
	const format = useFormat();
	const chips = [...aboutChips(card), ...tagChips(card.tags)];
	return (
		<li>
			<Link
				to="/recipes/$recipeId"
				params={{ recipeId: card.id }}
				search={{ meal: search.meal, day: search.day }}
				className="pressable flex min-h-16 items-center gap-3 py-3 pr-3 pl-4 outline-none focus-visible:bg-muted sm:pl-5"
			>
				<span className="flex min-w-0 flex-1 flex-col gap-1">
					<span className="text-pretty font-medium text-body">{card.name}</span>
					<span className="amount text-meta text-muted-foreground">
						{cardLine(format, card)}
					</span>
					{chips.length || !card.canCook ? (
						<span className="flex flex-wrap items-center gap-1.5 pt-0.5">
							{card.canCook ? null : (
								<span className="text-meta text-muted-foreground">
									{needsLine(missingEquipment(card.equipment, equipment))}
								</span>
							)}
							{chips.map((c) => (
								<Chip key={c}>{c}</Chip>
							))}
						</span>
					) : null}
				</span>
				<ChevronRightIcon
					className="size-4 shrink-0 text-subtle-foreground"
					aria-hidden="true"
				/>
			</Link>
		</li>
	);
}

function RecipeList({
	label,
	cards,
	equipment,
	search,
}: {
	label: string;
	cards: RecipeCard[];
	equipment: Equipment[] | null;
	search: BookSearch;
}) {
	return (
		<section aria-label={label} className="flex flex-col gap-2">
			<h2 className="px-1 font-semibold text-body tracking-tight">{label}</h2>
			<div className={cn(SURFACE, "overflow-hidden")}>
				<RowList inset={16} insetSm={20}>
					{cards.map((c) => (
						<RecipeRow
							key={c.id}
							card={c}
							equipment={equipment}
							search={search}
						/>
					))}
				</RowList>
			</div>
		</section>
	);
}

export function RecipeBook({
	cards,
	equipment,
	search,
}: {
	cards: RecipeCard[];
	/** their kitchen, to say what a recipe misses; null when Settings did not load */
	equipment: Equipment[] | null;
	search: BookSearch;
}) {
	const id = useId();
	const navigate = useNavigate({ from: "/recipes" });
	const filter = shownFilter(search);
	const onlyCookable = search.all !== 1;
	const inMeal = orderCards(cards).filter((c) => inFilter(c.meals, filter));
	const shown = onlyCookable ? inMeal.filter((c) => c.canCook) : inMeal;
	const hidden = onlyCookable ? inMeal.filter((c) => !c.canCook) : [];
	const hiddenText = hiddenLine(hidden, equipment);
	const setSearch = (patch: Partial<BookSearch>) =>
		void navigate({
			search: (s) => ({ ...s, ...patch }),
			replace: true,
			resetScroll: false,
		});
	const filterLabel = MEAL_FILTERS.find((f) => f.value === filter)?.label;

	return (
		<>
			<PageHeader title="Recipes" />
			<div className="flex flex-col gap-4 lg:max-w-3xl lg:gap-5">
				<div className="flex flex-col gap-1">
					<div className="flex flex-col gap-3 min-[560px]:flex-row min-[560px]:items-center min-[560px]:justify-between">
						<NativeSelect
							aria-label="Meal"
							value={filter}
							onChange={(v) => {
								if (isMealFilter(v)) setSearch({ filter: v });
							}}
							className="min-[560px]:w-56"
						>
							{MEAL_FILTERS.map((f) => (
								<option key={f.value} value={f.value}>
									{f.label}
								</option>
							))}
						</NativeSelect>
						<div className="flex min-h-11 items-center justify-between gap-3 px-1">
							<label htmlFor={`${id}-cookable`} className="text-body">
								Only what I can cook
							</label>
							<SwitchControl
								id={`${id}-cookable`}
								checked={onlyCookable}
								onCheckedChange={(on) => setSearch({ all: on ? undefined : 1 })}
							/>
						</div>
					</div>
					{hiddenText ? (
						<p className="px-1 text-pretty text-meta text-muted-foreground">
							{hiddenText}
						</p>
					) : null}
				</div>
				{shown.length === 0 ? (
					<EmptyState
						icon={ChefHatIcon}
						title="No recipes here"
						description={
							hidden.length
								? `Every ${filter === "all" ? "" : `${filterLabel?.toLowerCase()} `}recipe needs equipment your kitchen doesn’t have. Show them all, or change your kitchen in Settings.`
								: `No ${filterLabel?.toLowerCase()} recipe in the book yet.`
						}
						action={
							hidden.length ? (
								<Button
									variant="secondary"
									size="lg"
									onClick={() => setSearch({ all: 1 })}
								>
									Show all recipes
								</Button>
							) : filter !== "all" ? (
								<Button
									variant="secondary"
									size="lg"
									onClick={() => setSearch({ filter: "all" })}
								>
									Show every meal
								</Button>
							) : undefined
						}
					/>
				) : filter === "all" ? (
					groupRecipes(shown).map((g) => (
						<RecipeList
							key={g.group}
							label={groupLabel(g.group)}
							cards={g.cards}
							equipment={equipment}
							search={search}
						/>
					))
				) : (
					<RecipeList
						label={filterLabel ?? "Recipes"}
						cards={shown}
						equipment={equipment}
						search={search}
					/>
				)}
			</div>
		</>
	);
}
