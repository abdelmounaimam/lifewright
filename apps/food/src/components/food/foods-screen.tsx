// Foods: their saved meals, most used first (log in one tap to the meal they belong to, open to edit,
// make a new one from the last row), their foods (FoodsView.mine: the ones they made, gave their own units
// or keeps in a saved meal; open, edit, delete the ones they made) and the other foods they log most.
// New food from a label from the header's New food button. A search field filters every list locally, accents ignored.
// Phone: one column; desktop: saved meals on the left, their foods and the frequent ones on the right.

import { useViewer } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { MainAside, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { cn } from "@lifewright/ui/utils";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { searchFieldClass } from "#/components/kit/form";
import { ResponsiveSheet } from "#/components/kit/sheet";
import { RowList } from "#/components/kit/ui";
import type {
	Day,
	FoodHit,
	FoodsView,
	Meal,
	SavedMealView,
} from "#/food/contract";
import { useFormat } from "#/lib/use-format";

import { useFood, useWrite } from "./actions";
import { MEAL_LABEL, mealWord, suggestion } from "./bits";
import { FoodSheet, type OpenFood } from "./food-sheet";
import { asShown, byUse, filterFoods, frequentNotMine } from "./foods-order";
import { LabelForm } from "./label-form";
import { MealSheet, type OpenMeal } from "./meal-sheet";
import { plural, removeEntries } from "./ops";
import { FoodHitRow, SavedMealRow } from "./rows";

function ListCard({
	title,
	total,
	children,
	empty,
}: {
	title: string;
	total?: string;
	children: React.ReactNode;
	empty?: React.ReactNode;
}) {
	return (
		<section aria-label={title} className={cn(SURFACE, "overflow-hidden")}>
			<div className="flex min-h-12 items-center justify-between gap-3 px-4 pt-4 pb-1 sm:px-5">
				<h2 className="font-semibold text-body tracking-tight">{title}</h2>
				{total ? (
					<span className="amount text-body text-muted-foreground">
						{total}
					</span>
				) : null}
			</div>
			{empty ?? (
				<RowList inset={16} insetSm={20} className="pb-1">
					{children}
				</RowList>
			)}
		</section>
	);
}

function Empty({ children }: { children: React.ReactNode }) {
	return (
		<p className="px-4 pt-1 pb-4 text-pretty text-meta text-muted-foreground sm:px-5">
			{children}
		</p>
	);
}

export function FoodsScreen({ view, today }: { view: FoodsView; today: Day }) {
	const { fmtQuantity } = useFormat();
	const svc = useFood();
	const { run } = useWrite();
	const { timeZone } = useViewer();
	const [food, setFood] = useState<OpenFood | null>(null);
	const [meal, setMeal] = useState<OpenMeal>(null);
	const [creating, setCreating] = useState(false);
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	const [dirty, setDirty] = useState(false);

	const [query, setQuery] = useState("");
	const q = query.trim();
	const allMeals = byUse(view.savedMeals);
	const allFrequent = frequentNotMine(view.frequent, view.mine);
	const savedMeals = filterFoods(q, { meals: allMeals, foods: [] }).meals;
	// by the name the rows show (their short name when they have one)
	const mineHits = filterFoods(q, { meals: [], foods: view.mine })
		.foods.map(asShown)
		.sort((a, b) => a.name.localeCompare(b.name));
	const frequentHits = filterFoods(q, {
		meals: [],
		foods: allFrequent,
	}).foods.map(asShown);
	const nothing =
		q !== "" && savedMeals.length + mineHits.length + frequentHits.length === 0;
	/** while searching: the count of what matches, and lists with no match fold away */
	const count = (shown: number, all: number) =>
		all === 0 ? undefined : q ? `${shown} of ${all}` : String(all);
	const now = suggestion(timeZone);
	const day = now.day > today ? today : now.day;
	const logMeal = (m: SavedMealView) => {
		const target: Meal = m.defaultMeal ?? now.meal;
		return run(
			() => svc.logSavedMeal({ savedMealId: m.id, day, meal: target }),
			{
				success: (r) =>
					`Added ${m.name} to ${mealWord(target)}: ${plural(r.length, "item")}`,
				undo: (r) => removeEntries(svc, r),
				undone: `Removed ${m.name} from ${mealWord(target)}`,
			},
		);
	};
	const logFood = (h: FoodHit) => {
		const last = h.lastUse;
		if (!last) return;
		return run(
			() =>
				svc.logFood({
					day,
					meal: now.meal,
					foodId: h.id,
					quantity: last.quantity,
					unit: last.unit,
					servingId: last.servingId,
				}),
			{
				success: (e) =>
					`Added ${fmtQuantity(e.quantity, e.unit, e.servingLabel)} ${e.name} to ${mealWord(e.meal)}`,
				undo: (e) => svc.deleteEntry(e.id),
				undone: "Entry removed",
			},
		);
	};

	const meals = (
		<ListCard
			title="Saved meals"
			total={count(savedMeals.length, view.savedMeals.length)}
		>
			{view.savedMeals.length === 0 ? (
				<li className="px-4 pt-1 pb-3 text-pretty text-meta text-muted-foreground sm:px-5">
					None yet. Make one here, or on Today open a meal’s menu (•••) and
					choose Save as meal: next time it takes one tap.
				</li>
			) : null}
			{savedMeals.map((m) => (
				<SavedMealRow
					key={m.id}
					meal={m}
					pad="card"
					onOpen={() => setMeal(m)}
					onAdd={() => logMeal(m)}
					addLabel={`Add ${m.name} to ${MEAL_LABEL[m.defaultMeal ?? now.meal]}`}
				/>
			))}
			{q ? null : (
				<li>
					<ButtonBase
						type="button"
						onClick={() => setMeal("new")}
						className="pressable flex min-h-14 w-full items-center gap-3 py-2 pr-4 pl-4 text-left text-body text-primary outline-none focus-visible:bg-muted sm:pl-5 dark:text-primary-strong"
					>
						<PlusIcon
							className="size-5 shrink-0"
							strokeWidth={2.25}
							aria-hidden="true"
						/>
						New saved meal
					</ButtonBase>
				</li>
			)}
		</ListCard>
	);
	const mine = (
		<ListCard
			title="My foods"
			total={count(mineHits.length, view.mine.length)}
			empty={
				view.mine.length === 0 ? (
					<Empty>
						Foods you type from a label, give your own units or keep in a saved
						meal land here. New food above adds one from its label.
					</Empty>
				) : undefined
			}
		>
			{mineHits.map((h) => (
				<FoodHitRow
					key={h.id}
					hit={h}
					pad="card"
					onOpen={() =>
						setFood({
							id: h.id,
							name: h.aka ?? h.name,
							mine: h.source === "custom",
						})
					}
				/>
			))}
		</ListCard>
	);
	const frequent = (
		<ListCard
			title="Most logged"
			empty={
				frequentHits.length === 0 ? (
					<Empty>
						The foods you log most in the last 60 days show up here.
					</Empty>
				) : undefined
			}
		>
			{frequentHits.map((h) => (
				<FoodHitRow
					key={h.id}
					hit={h}
					pad="card"
					showSource
					onOpen={() =>
						setFood({
							id: h.id,
							name: h.aka ?? h.name,
							mine: h.source === "custom",
						})
					}
					onAdd={() => logFood(h)}
				/>
			))}
		</ListCard>
	);

	return (
		<>
			<PageHeader
				title="Foods"
				actions={
					// words, not a +: the tab bar's + logs food, this one makes a food from its label
					<Button
						variant="quiet"
						size="sm"
						className="-mr-2.5 min-h-11 pointer-coarse:-mr-3.5"
						title="New food from a label"
						onClick={() => setCreating(true)}
					>
						New food
					</Button>
				}
			/>
			<div className="relative mb-4 lg:mb-5 lg:max-w-md">
				<SearchIcon
					className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
					aria-hidden="true"
				/>
				<InputBase
					type="search"
					aria-label="Search your meals and foods"
					placeholder="Search your meals and foods"
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					enterKeyHint="search"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Escape" && query) {
							e.preventDefault();
							setQuery("");
						}
					}}
					className={cn(searchFieldClass, query && "pr-11")}
				/>
				{query ? (
					<ButtonBase
						type="button"
						aria-label="Clear search"
						onClick={() => setQuery("")}
						className="-translate-y-1/2 absolute top-1/2 right-0 grid size-11 place-items-center rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
					>
						<XIcon className="size-4" aria-hidden="true" />
					</ButtonBase>
				) : null}
			</div>
			{nothing ? (
				<section
					className={cn(SURFACE, "px-4 py-4 sm:px-5")}
					aria-live="polite"
				>
					<p className="text-pretty text-body">
						Nothing matches “{q}” in your meals or foods.
					</p>
					<p className="mt-1 text-pretty text-meta text-muted-foreground">
						To log it, search from Today’s +. To make it, New food above adds
						one from its label.
					</p>
				</section>
			) : (
				<MainAside
					main={
						q && savedMeals.length === 0 ? (
							<>
								{mineHits.length ? mine : null}
								{frequentHits.length ? frequent : null}
							</>
						) : (
							meals
						)
					}
					aside={
						q && savedMeals.length === 0 ? null : (
							<>
								{q && mineHits.length === 0 ? null : mine}
								{q && frequentHits.length === 0 ? null : frequent}
							</>
						)
					}
				/>
			)}
			<FoodSheet food={food} onClose={() => setFood(null)} today={today} />
			<MealSheet meal={meal} onClose={() => setMeal(null)} today={today} />
			<ResponsiveSheet
				open={creating}
				onOpenChange={setCreating}
				title="New food"
				description="From the label, per 100 g or 100 ml"
				dirty={dirty}
				footer={<div ref={setFooter} />}
			>
				{creating ? (
					<LabelForm
						prefill={{}}
						footer={footer}
						onDirty={setDirty}
						onSaved={(f) => {
							setDirty(false);
							setCreating(false);
							setFood({ id: f.id, name: f.name, mine: true });
						}}
					/>
				) : null}
			</ResponsiveSheet>
		</>
	);
}
