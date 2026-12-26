// A saved meal (Foods tab), or a new one: its name, the meal it usually goes to, and its lines with
// their quantities, editable. "Add a food" swaps a search in place (‹ back to the meal), then the
// chosen food's quantity, and the line joins the meal. One live total, in the sheet's subtitle. The
// footer adds the meal to today (the meal suggested) or, once something changed, saves it. Delete at
// the end (the toast offers Undo).

import { useViewer } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import {
	fieldClass,
	NativeSelect,
	NumberInput,
	searchFieldClass,
} from "#/components/kit/form";
import { FormField, ResponsiveSheet } from "#/components/kit/sheet";
import { RowList } from "#/components/kit/ui";
import type {
	Day,
	Food,
	FoodDetail,
	FoodHit,
	Meal,
	Nutrients,
	SavedMealItem,
	SavedMealView,
} from "#/food/contract";
import {
	baseUnit,
	entryNutrients,
	NBSP,
	scaleNutrients,
	sumNutrients,
} from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { useFood, useLoad, useOffline, useWrite } from "./actions";
import {
	MacroColumns,
	MEAL_LABEL,
	MealPicker,
	macroLine,
	mealWord,
	StateChip,
	suggestion,
} from "./bits";
import { asShown } from "./foods-order";
import { plural, removeEntries } from "./ops";
import { FoodHitRow, ListLabel } from "./rows";
import { HiddenSubmit, SheetFooter } from "./sheet-footer";
import { LoadError, SheetSkeleton } from "./sheet-states";

/** What the sheet shows: a saved meal, a new one, or nothing (closed). */
export type OpenMeal = SavedMealView | "new" | null;

export function MealSheet({
	meal,
	onClose,
	today,
}: {
	meal: OpenMeal;
	onClose: () => void;
	today: Day;
}) {
	// the last meal stays shown while the sheet slides away; each opening starts a fresh editor
	const [shown, setShown] = useState<Exclude<OpenMeal, null>>(meal ?? "new");
	const [session, setSession] = useState(0);
	useEffect(() => {
		if (meal === null) return;
		setShown(meal);
		setSession((s) => s + 1);
	}, [meal]);
	return (
		<MealEditor
			key={session}
			meal={shown}
			open={meal !== null}
			onClose={onClose}
			today={today}
		/>
	);
}

type Line = {
	item: SavedMealItem;
	food: FoodHit;
	/** a custom food they deleted since: the meal keeps it with its values */
	deleted?: boolean;
	/** the nutrients of item.quantity: a typed quantity scales them */
	nutrients: Nutrients;
	qty: string;
	removed: boolean;
};

type View = { k: "form" } | { k: "search" } | { k: "quantity"; hit: FoodHit };

function MealEditor({
	meal,
	open,
	onClose,
	today,
}: {
	meal: SavedMealView | "new";
	open: boolean;
	onClose: () => void;
	today: Day;
}) {
	const format = useFormat();
	const { fmtAmount, parseDecimal, fmtEnergy, energyUnit } = format;
	const { timeZone } = useViewer();
	const lineNutrients = (l: Line) =>
		scaleNutrients(
			l.nutrients,
			l.item.quantity ? (parseDecimal(l.qty) ?? 0) / l.item.quantity : 0,
		);
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const base = meal === "new" ? null : meal;
	const s = suggestion(timeZone);
	// "Add to" goes to the meal it usually is, else the one the clock suggests, today
	const target: Meal = base?.defaultMeal ?? s.meal;
	const targetDay = s.day > today ? today : s.day;

	const [view, setView] = useState<View>({ k: "form" });
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	const [name, setName] = useState(base?.name ?? "");
	const [defaultMeal, setDefaultMeal] = useState<Meal | null>(
		base ? base.defaultMeal : s.meal,
	);
	const [lines, setLines] = useState<Line[]>(
		(base?.lines ?? []).map((l) => ({
			...l,
			qty: fmtAmount(l.item.quantity),
			removed: false,
		})),
	);
	const kept = lines.filter((l) => !l.removed);
	const dirty = base
		? name.trim() !== base.name ||
			defaultMeal !== base.defaultMeal ||
			lines.length !== base.lines.length ||
			lines.some((l) => l.removed || parseDecimal(l.qty) !== l.item.quantity)
		: name.trim() !== "" || lines.length > 0;
	const valid =
		name.trim() !== "" &&
		kept.length > 0 &&
		kept.every((l) => (parseDecimal(l.qty) ?? 0) > 0);
	const totals = sumNutrients(kept.map(lineNutrients));
	const title = name.trim() || base?.name || "New saved meal";

	const save = async () => {
		if (!valid) return;
		const r = await run(
			() =>
				svc.saveMeal({
					id: base?.id,
					name: name.trim(),
					defaultMeal,
					items: kept.map((l) => ({
						...l.item,
						quantity: parseDecimal(l.qty) as number,
					})),
				}),
			{ success: (m) => `Saved ${m.name}` },
		);
		if (r) onClose();
	};
	const add = async () => {
		if (!base) return;
		onClose();
		await run(
			() =>
				svc.logSavedMeal({
					savedMealId: base.id,
					day: targetDay,
					meal: target,
				}),
			{
				success: (r) =>
					`Added ${base.name} to ${mealWord(target)}: ${plural(r.length, "item")}`,
				undo: (r) => removeEntries(svc, r),
				undone: `Removed ${base.name} from ${mealWord(target)}`,
			},
		);
	};
	const remove = async () => {
		if (!base) return;
		onClose();
		await run(() => svc.deleteMeal(base.id), {
			success: `Deleted ${base.name}`,
			// the same saved meal (same id, its uses kept), not a copy
			undo: () => svc.restoreMeal(base.id),
			undone: "Meal restored",
		});
	};

	const sheetTitle =
		view.k === "form"
			? title
			: view.k === "search"
				? "Add a food"
				: (view.hit.aka ?? view.hit.name);
	const description =
		view.k === "form"
			? kept.length
				? `${plural(kept.length, "item")} · ${macroLine(format, totals)}`
				: "No foods yet"
			: view.k === "search"
				? `To ${title}`
				: undefined;

	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			title={sheetTitle}
			description={description}
			// the meal's edits are what is worth guarding, from any step
			dirty={dirty}
			// back from the search or quantity step returns to the meal's form, edits kept
			guardBack={false}
			onBack={
				view.k === "search"
					? () => setView({ k: "form" })
					: view.k === "quantity"
						? () => setView({ k: "search" })
						: undefined
			}
			backLabel={view.k === "search" ? title : "Search"}
			bodyKey={view.k === "quantity" ? `q:${view.hit.id}` : view.k}
			// the search has no main button: no empty footer band under it
			footer={view.k === "search" ? undefined : <div ref={setFooter} />}
		>
			{view.k === "search" ? (
				<FoodSearch onPick={(hit) => setView({ k: "quantity", hit })} />
			) : view.k === "quantity" ? (
				<QuantityStep
					hit={view.hit}
					footer={footer}
					onAdd={(line) => {
						setLines((ls) => [...ls, line]);
						setView({ k: "form" });
					}}
				/>
			) : (
				<div className="flex flex-col gap-5">
					{base ? <TitleFocus /> : null}
					<FormField label="Name" htmlFor={`${id}-name`}>
						<InputBase
							id={`${id}-name`}
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={60}
							placeholder={base ? undefined : "Breakfast usual"}
							className={fieldClass}
						/>
					</FormField>
					<div className="flex flex-col gap-1.5">
						<p className="font-medium text-body">Usually eaten at</p>
						<MealPicker
							value={defaultMeal ?? target}
							onChange={setDefaultMeal}
							name="meal-default"
						/>
					</div>
					<section className="flex flex-col" aria-label="Foods">
						<h3 className="pb-1 font-semibold text-body">Foods</h3>
						<RowList inset={20} className="-mx-5 lg:-mx-6">
							{lines.map((l, i) => (
								<li
									// a meal may hold a food twice
									key={`${l.item.foodId}-${i}`}
									className="flex min-h-14 items-center gap-2 py-2 pr-2 pl-5 lg:pl-6"
								>
									<span className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span
											className={cn(
												"line-clamp-2 text-body",
												l.removed && "text-muted-foreground line-through",
											)}
										>
											{l.food.aka ?? l.food.name}
										</span>
										<span className="flex items-center gap-1.5 text-meta text-muted-foreground">
											{l.deleted ? null : <StateChip state={l.food.state} />}
											<span className="amount">
												{fmtEnergy(lineNutrients(l).kcal)}
												{NBSP}
												{energyUnit}
											</span>
										</span>
										{l.deleted ? (
											<span className="text-pretty text-meta text-muted-foreground">
												Deleted food, kept with its values
											</span>
										) : null}
									</span>
									{l.removed ? (
										<Button
											variant="quiet"
											size="sm"
											className="min-h-11"
											onClick={() =>
												setLines((ls) =>
													ls.map((x, j) =>
														j === i ? { ...x, removed: false } : x,
													),
												)
											}
										>
											Undo
										</Button>
									) : (
										<>
											<label htmlFor={`${id}-q${i}`} className="sr-only">
												Quantity of {l.food.aka ?? l.food.name}
											</label>
											<NumberInput
												id={`${id}-q${i}`}
												value={l.qty}
												onChange={(v) =>
													setLines((ls) =>
														ls.map((x, j) => (j === i ? { ...x, qty: v } : x)),
													)
												}
												unit={l.item.unit === "serving" ? "×" : l.item.unit}
												className="w-28 shrink-0"
											/>
											<ButtonBase
												type="button"
												aria-label={`Remove ${l.food.aka ?? l.food.name}`}
												onClick={() =>
													setLines((ls) =>
														ls.map((x, j) =>
															j === i ? { ...x, removed: true } : x,
														),
													)
												}
												className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
											>
												<XIcon className="size-4" aria-hidden="true" />
											</ButtonBase>
										</>
									)}
								</li>
							))}
							<li>
								<ButtonBase
									type="button"
									onClick={() => setView({ k: "search" })}
									className="pressable flex min-h-14 w-full items-center gap-3 py-2 pr-5 pl-5 text-left text-body text-primary outline-none focus-visible:bg-muted lg:pl-6 dark:text-primary-strong"
								>
									<PlusIcon
										className="size-5 shrink-0"
										strokeWidth={2.25}
										aria-hidden="true"
									/>
									Add a food
								</ButtonBase>
							</li>
						</RowList>
					</section>
					{base ? (
						<div>
							<Button
								variant="quiet"
								size="sm"
								disabled={busy || offline}
								className="-ml-2.5 min-h-11 text-destructive hover:bg-destructive/8 active:bg-destructive/10 pointer-coarse:-ml-3.5 dark:text-destructive"
								onClick={() => void remove()}
							>
								Delete meal
							</Button>
						</div>
					) : null}
					<SheetFooter el={footer}>
						{dirty || !base ? (
							<Button
								size="lg"
								className="h-11 w-full"
								disabled={!valid || busy || offline}
								onClick={() => void save()}
							>
								{base ? "Save changes" : "Save meal"}
							</Button>
						) : (
							<Button
								size="lg"
								className="h-11 w-full"
								disabled={busy || offline}
								onClick={() => void add()}
							>
								Add to {MEAL_LABEL[target]}
								{targetDay !== today ? ", yesterday" : ""}
							</Button>
						)}
					</SheetFooter>
				</div>
			)}
		</ResponsiveSheet>
	);
}

/** An existing meal opens on its title, on a desktop too (a desktop sheet otherwise lands on its
 *  first field, and typing would rename the meal or change a quantity). The sheet focuses the element
 *  marked data-autofocus; this one hands the focus on to the sheet's title. A new meal has none: it
 *  opens on its name, the first thing to type. */
function TitleFocus() {
	return (
		<span
			data-autofocus
			tabIndex={-1}
			aria-hidden="true"
			className="sr-only"
			onFocus={(e) =>
				e.currentTarget
					.closest<HTMLElement>("[role='dialog']")
					?.querySelector<HTMLElement>("h2[tabindex='-1']")
					?.focus({ preventScroll: true })
			}
		/>
	);
}

// ------------------------------------------------------------------ search, then the quantity

const DEBOUNCE_MS = 150;

/** Search their foods, the generic list and the packaged products cache; packaged products online on
 *  demand. With nothing typed, their recent foods. */
function FoodSearch({ onPick }: { onPick: (h: FoodHit) => void }) {
	const svc = useFood();
	const offline = useOffline();
	const [query, setQuery] = useState("");
	const q = query.trim();
	const [debounced, setDebounced] = useState(q);
	useEffect(() => {
		const t = setTimeout(() => setDebounced(q), DEBOUNCE_MS);
		return () => clearTimeout(t);
	}, [q]);
	const recents = useLoad(q ? null : "recents", () =>
		svc.recents({ limit: 12 }),
	);
	const local = useLoad(debounced ? `search:${debounced}` : null, () =>
		svc.search({ query: debounced, remote: false, limit: 25 }),
	);
	const [remoteQ, setRemoteQ] = useState<string | null>(null);
	const remote = useLoad(remoteQ ? `remote:${remoteQ}` : null, () =>
		svc.search({ query: remoteQ ?? "", remote: true, limit: 25 }),
	);
	const localHits = debounced === q ? (local.data ?? []) : [];
	const seen = new Set(localHits.map((h) => h.id));
	const remoteHits =
		remoteQ === q ? (remote.data ?? []).filter((h) => !seen.has(h.id)) : [];
	const hits = q ? [...localHits, ...remoteHits] : (recents.data ?? []);
	const loading = q ? debounced !== q || local.loading : recents.loading;
	const error = q ? local.error : recents.error;
	return (
		<div className="flex flex-col gap-3">
			<div className="relative" data-autofocus>
				<SearchIcon
					className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
					aria-hidden="true"
				/>
				<InputBase
					type="search"
					aria-label="Search foods"
					placeholder="Search foods"
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					enterKeyHint="search"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					className={cn(searchFieldClass, q && "pr-11")}
				/>
				{q ? (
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
			<div className="flex flex-col" aria-live="polite" aria-busy={loading}>
				{error ? (
					<LoadError error={error} onRetry={q ? local.retry : recents.retry} />
				) : loading && hits.length === 0 ? (
					<div className="py-2">
						<SheetSkeleton rows={4} />
					</div>
				) : null}
				{hits.length ? (
					<>
						<ListLabel>{q ? "Results" : "Recent"}</ListLabel>
						<RowList inset={20} className="-mx-5 lg:-mx-6">
							{hits.map((h) => (
								<FoodHitRow
									key={h.id}
									hit={asShown(h)}
									showSource={Boolean(q)}
									onOpen={() => onPick(h)}
								/>
							))}
						</RowList>
					</>
				) : !loading && !error ? (
					<p className="py-2 text-meta text-muted-foreground">
						{q
							? `Nothing matches “${q}” in your foods or the generic list.`
							: "Type a food’s name."}
					</p>
				) : null}
				{q.length >= 3 && !loading ? (
					remoteQ === q && remote.loading ? (
						<p className="flex min-h-11 items-center gap-2 text-meta text-muted-foreground">
							<Spinner className="size-4" />
							Searching packaged products…
						</p>
					) : remoteQ === q && remote.error ? (
						<LoadError
							error={remote.error}
							onRetry={remote.retry}
							message="Open Food Facts is not answering. Try again later."
						/>
					) : remoteQ !== q ? (
						<Button
							variant="quiet"
							size="sm"
							disabled={offline}
							className="-ml-2.5 min-h-11 self-start pointer-coarse:-ml-3.5"
							onClick={() => setRemoteQ(q)}
						>
							Search packaged products
						</Button>
					) : null
				) : null}
			</div>
		</div>
	);
}

/** "g", "ml" or "serving:<id>": the unit select's value. */
const unitKey = (unit: SavedMealItem["unit"], servingId: string | null) =>
	unit === "serving" ? `serving:${servingId}` : unit;

function QuantityStep({
	hit,
	footer,
	onAdd,
}: {
	hit: FoodHit;
	footer: HTMLElement | null;
	onAdd: (line: Line) => void;
}) {
	const svc = useFood();
	const detail = useLoad(`food:${hit.id}`, () => svc.food(hit.id));
	if (detail.error)
		return <LoadError error={detail.error} onRetry={detail.retry} />;
	if (!detail.data) return <SheetSkeleton rows={1} />;
	return (
		<QuantityForm
			hit={hit}
			detail={detail.data}
			footer={footer}
			onAdd={onAdd}
		/>
	);
}

function QuantityForm({
	hit,
	detail,
	footer,
	onAdd,
}: {
	hit: FoodHit;
	detail: FoodDetail;
	footer: HTMLElement | null;
	onAdd: (line: Line) => void;
}) {
	const { fmtAmount, parseDecimal, fmtEnergy, energyUnit } = useFormat();
	const id = useId();
	const food: Food = detail.food;
	const base = baseUnit(food.basis);
	const known = (sid: string | null) => food.servings.some((x) => x.id === sid);
	const start =
		detail.suggestion.unit === "serving" && !known(detail.suggestion.servingId)
			? { quantity: 100, unit: base, servingId: null }
			: detail.suggestion;
	const [qty, setQty] = useState(fmtAmount(start.quantity));
	const [unit, setUnit] = useState(unitKey(start.unit, start.servingId));
	const servingId = unit.startsWith("serving:") ? unit.slice(8) : null;
	const q = parseDecimal(qty);
	const result = useMemo(() => {
		if (q === null || q <= 0) return null;
		try {
			return entryNutrients(food, q, servingId ? "serving" : base, servingId);
		} catch {
			return null;
		}
	}, [food, q, servingId, base]);
	const changeUnit = (next: string) => {
		// the amount carried over: a serving starts at 1, back to grams the serving's weight
		if (next.startsWith("serving:")) setQty("1");
		else if (result) setQty(fmtAmount(Math.round(result.amount)));
		setUnit(next);
	};
	const add = () => {
		if (!result || q === null) return;
		onAdd({
			item: {
				foodId: food.id,
				quantity: q,
				unit: servingId ? "serving" : base,
				servingId,
			},
			food: hit,
			nutrients: result.nutrients,
			qty: fmtAmount(q),
			removed: false,
		});
	};
	if (!food.complete)
		return (
			<p className="text-body text-muted-foreground">
				This food is missing values. Complete it from Today’s add sheet first,
				then add it here.
			</p>
		);
	return (
		<form
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				add();
			}}
		>
			<div className="flex items-end gap-2">
				<FormField
					label="Quantity"
					htmlFor={`${id}-qty`}
					className="min-w-0 flex-1"
				>
					<div data-autofocus>
						<NumberInput
							id={`${id}-qty`}
							value={qty}
							onChange={setQty}
							unit={servingId ? "×" : base}
							large
						/>
					</div>
				</FormField>
				{food.servings.length ? (
					<NativeSelect
						aria-label="Unit"
						value={unit}
						onChange={changeUnit}
						className="w-40 shrink-0"
					>
						<option value={base}>{base}</option>
						{food.servings.map((x) => (
							<option key={x.id} value={`serving:${x.id}`}>
								{x.label}
							</option>
						))}
					</NativeSelect>
				) : null}
			</div>
			<div className="flex flex-col gap-2">
				<p className="amount font-semibold text-title">
					{fmtEnergy(result?.nutrients.kcal ?? 0)}
					<span className="font-medium text-body text-muted-foreground">
						{NBSP}
						{energyUnit}
					</span>
				</p>
				<MacroColumns
					n={result?.nutrients ?? { protein: 0, carbs: 0, fat: 0 }}
				/>
			</div>
			<HiddenSubmit />
			<SheetFooter el={footer}>
				<Button
					size="lg"
					className="h-11 w-full"
					disabled={!result}
					onClick={add}
				>
					Add to meal
				</Button>
			</SheetFooter>
		</form>
	);
}
