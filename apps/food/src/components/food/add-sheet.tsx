// The add sheet, the heart of the app. It opens on the meal the clock
// suggests (switchable in one tap) and, before anything is typed, on what they usually eat at that
// meal: each recent with its last quantity and a one tap + (2 taps from Today), then their saved meals
// (one tap + adds the whole meal). Four fixed buttons, two by two so each label fits at 320 px: Scan,
// Quick add, Saved meals, and Recipes (leaves for the recipe book, carrying the sheet's meal and day,
// so a recipe's log sheet opens on them). Typing searches
// their foods, Ciqual and the products already cached at once; Open Food Facts is asked on demand, or by
// itself when few local results come back (it allows 10 searches a minute).
//
// Everything opens inside the sheet, content swapped in place with "‹ Back" (the product, the scanner,
// the label form, quick add, a saved meal): one sheet, never a second one stacked on it. After an add
// the sheet comes back to its list, ready for the next food, and the toast offers Undo.
//
// A saved meal goes to its own meal (porridge to Breakfast) when the sheet was opened from the floating +
// and the meal was not changed by hand; opened from a meal card's +, it goes to that meal.
//
// From 1280 px the same content can sit inline in Today's right column (`inline`): not modal, so the
// totals above it stay visible and update as they add.
//
// Keyboard: ArrowDown from the search field walks the results (ArrowUp back), Enter opens the focused
// row (Enter in the field opens the first one), Esc closes.

import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { ButtonLink } from "@lifewright/ui/link";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import {
	BookmarkIcon,
	ChefHatIcon,
	CloudOffIcon,
	ScanBarcodeIcon,
	SearchIcon,
	XIcon,
	ZapIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { searchFieldClass } from "#/components/kit/form";
import { InlinePanel } from "#/components/kit/inline-panel";
import { ResponsiveSheet } from "#/components/kit/sheet";
import { RowList, Well } from "#/components/kit/ui";
import type {
	BarcodeResult,
	Day,
	FoodDetail,
	FoodHit,
	Meal,
	SavedMealView,
} from "#/food/contract";
import { isImpossible, NBSP } from "#/food/engine";
import { useFormat } from "#/lib/use-format";
import { useDesktop } from "#/lib/use-media";

import { useFood, useLoad, useOffline, useWrite } from "./actions";
import {
	dayName,
	MEAL_LABEL,
	MealPicker,
	macroLine,
	mealWord,
	StateChip,
} from "./bits";
import { FoodPanel, type LabelPrefill, prefillFrom } from "./food-panel";
import { LabelForm } from "./label-form";
import {
	plural,
	removeEntries,
	savedForMeal,
	savedMealTarget,
	scanSuggestion,
	searchGroups,
	splitRecents,
} from "./ops";
import { QuickAdd } from "./quick-add";
import { FoodHitRow, ListLabel, SavedMealRow } from "./rows";
import { Scanner } from "./scanner";
import { SheetFooter } from "./sheet-footer";
import { LoadError, SheetSkeleton } from "./sheet-states";

export type AddStart = "home" | "scan" | "quick" | "saved";

type View =
	| { k: "home" }
	| { k: "scan" }
	| { k: "quick" }
	| { k: "saved" }
	| {
			k: "food";
			id: string;
			name: string;
			initial?: FoodDetail;
			/** listed under "My foods" (origin "mine") */
			mine?: boolean;
	  }
	| { k: "label"; prefill: LabelPrefill }
	| { k: "meal"; id: string; name: string; initial?: SavedMealView };

const LOCAL_DEBOUNCE_MS = 200;
const REMOTE_IDLE_MS = 600;
const REMOTE_MIN_CHARS = 3;
const FEW_LOCAL = 5;

/**
 * What the list keeps while something opens on top of it: ‹ Back returns to the same search,
 * its results (local and packaged, never asked twice) and its scroll. Cleared on opening and after an add.
 */
type ListMemory = {
	local?: { q: string; hits: FoodHit[] };
	remote?: Remote | null;
	asked?: string | null;
	scrollTop?: number;
};

/** Empties the list memory in place (the list may hold the same object). */
function forget(m: ListMemory) {
	m.local = undefined;
	m.remote = undefined;
	m.asked = undefined;
	m.scrollTop = undefined;
}

/** The element that scrolls the sheet's (or the inline panel's) body. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
	for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
		const o = getComputedStyle(p).overflowY;
		if (o === "auto" || o === "scroll") return p;
	}
	return null;
}

function viewTitle(v: View, meal: Meal): string {
	switch (v.k) {
		case "home":
			return `Add to ${MEAL_LABEL[meal]}`;
		case "scan":
			return "Scan a barcode";
		case "quick":
			return "Quick add";
		case "saved":
			return "Saved meals";
		case "food":
			return v.name;
		case "label":
			return "From the label";
		case "meal":
			return v.name;
	}
}

/** The short name of a view for the back button of the next one. */
function backName(v: View, meal: Meal): string {
	if (v.k === "home") return MEAL_LABEL[meal];
	if (v.k === "scan") return "Scan";
	return viewTitle(v, meal);
}

const HAS_FOOTER: Record<View["k"], boolean> = {
	home: false,
	scan: false,
	saved: false,
	quick: true,
	food: true,
	label: true,
	meal: true,
};

/** The meal a saved meal goes to: its own, unless the sheet is bound to a meal or they picked one. */
type MealFor = (m: SavedMealView) => Meal;

export function AddSheet({
	open,
	onOpenChange,
	day: initialDay,
	meal: initialMeal,
	mealFixed = false,
	start = "home",
	today,
	inline = false,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	day: Day;
	meal: Meal;
	/** opened from a meal card's +: everything goes to that meal, saved meals included */
	mealFixed?: boolean;
	start?: AddStart;
	today: Day;
	/** Today's right column from 1280 px: a panel in the page instead of a modal sheet */
	inline?: boolean;
}) {
	const format = useFormat();
	const [stack, setStack] = useState<View[]>([{ k: "home" }]);
	const [meal, setMealState] = useState<Meal>(initialMeal);
	// the meal segment was changed by hand in this opening
	const [touched, setTouched] = useState(false);
	const [day, setDay] = useState<Day>(initialDay);
	const [dirty, setDirty] = useState(false);
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	// the search lives here, next to the stack: a food opened from the results and ‹ Back keep it
	const [query, setQuery] = useState("");
	const memory = useRef<ListMemory>({});
	const homeBox = useRef<HTMLDivElement | null>(null);
	// each opening starts fresh, on the meal and the view it was opened for
	useEffect(() => {
		if (!open) return;
		setStack(
			start === "home" ? [{ k: "home" }] : [{ k: "home" }, { k: start }],
		);
		setMealState(initialMeal);
		setTouched(false);
		setDay(initialDay);
		setDirty(false);
		setQuery("");
		forget(memory.current);
	}, [open, start, initialMeal, initialDay]);
	// warm the scanner while online: its module and wasm land in the service worker's cache
	useEffect(() => {
		if (!open || !navigator.onLine) return;
		const t = setTimeout(() => {
			void import("./scan-engine")
				.then((m) => fetch(m.wasmUrl))
				.catch(() => {});
		}, 1500);
		return () => clearTimeout(t);
	}, [open]);

	const setMeal = useCallback((m: Meal) => {
		setMealState(m);
		setTouched(true);
	}, []);
	const mealFor: MealFor = (m) =>
		savedMealTarget(m, meal, mealFixed || touched);

	const view = stack[stack.length - 1];
	const prev = stack.length > 1 ? stack[stack.length - 2] : null;
	const push = (v: View) => {
		setDirty(false);
		// the list's scroll, for ‹ Back
		if (view.k === "home")
			memory.current.scrollTop = scrollParent(homeBox.current)?.scrollTop;
		setStack((s) => [...s, v]);
	};
	const back = () => {
		setDirty(false);
		setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
	};
	const home = () => {
		setDirty(false);
		setStack([{ k: "home" }]);
	};
	// after a successful add the list comes back empty, ready for the next food
	const added = () => {
		setQuery("");
		forget(memory.current);
		home();
	};
	const onDirty = useCallback((d: boolean) => setDirty(d), []);

	const openFood = (
		hit: Pick<FoodHit, "id" | "name" | "aka"> & {
			origin?: FoodHit["origin"];
		},
		initial?: FoodDetail,
	) =>
		push({
			k: "food",
			id: hit.id,
			// their short name when they have one; the source name shows under it in the panel
			name: hit.aka || hit.name,
			initial,
			mine: hit.origin === "mine",
		});
	const openMeal = (m: SavedMealView) =>
		push({ k: "meal", id: m.id, name: m.name, initial: m });

	// a scan result goes on top of the scanner, found or not: back always returns to Scan
	const onScan = (r: BarcodeResult) => {
		if (r.status === "found")
			push({
				k: "food",
				id: r.food.id,
				name: r.food.aka || r.food.name,
				initial: {
					food: r.food,
					lastUse: r.lastUse,
					suggestion: scanSuggestion(r),
				},
			});
		else if (r.status === "incomplete")
			push({
				k: "label",
				prefill: prefillFrom(
					r.food,
					isImpossible(r.food.per100)
						? "The values Open Food Facts has for this product are not possible. Correct them from the label."
						: "This product has no nutrition values yet. Type them from the label.",
				),
			});
		else if (r.status === "not_found")
			push({
				k: "label",
				prefill: {
					barcode: r.barcode,
					reason: "Product not found. Add it from the label.",
				},
			});
	};

	const Frame = inline ? InlinePanel : ResponsiveSheet;
	return (
		<Frame
			open={open}
			onOpenChange={onOpenChange}
			title={viewTitle(view, meal)}
			description={
				view.k === "home" && day !== today
					? dayName(format, day, today, true)
					: undefined
			}
			onBack={prev ? back : undefined}
			backLabel={prev ? backName(prev, meal) : undefined}
			bodyKey={`${stack.length}:${view.k}`}
			// a quantity typed on a food not yet added is not worth a question: Back and close leave it
			// silently; the label form and quick add still ask
			dirty={dirty && view.k !== "food"}
			// one height from the moment it opens: typing never moves the search field
			fill
			footer={HAS_FOOTER[view.k] ? <div ref={setFooter} /> : undefined}
		>
			{view.k === "home" ? (
				<Home
					boxRef={homeBox}
					query={query}
					onQuery={setQuery}
					memory={memory.current}
					day={day}
					meal={meal}
					mealFor={mealFor}
					onMeal={setMeal}
					onOpenFood={openFood}
					onOpenMeal={openMeal}
					onScan={() => push({ k: "scan" })}
					onQuick={() => push({ k: "quick" })}
					onSaved={() => push({ k: "saved" })}
					onRecipes={() => onOpenChange(false)}
					onLabel={(name) => push({ k: "label", prefill: { name } })}
				/>
			) : view.k === "scan" ? (
				<Scanner
					onResult={onScan}
					onSearch={home}
					onQuick={() => push({ k: "quick" })}
					onLabel={(barcode) =>
						push({
							k: "label",
							prefill: { barcode, reason: "Type the values from the pack." },
						})
					}
				/>
			) : view.k === "quick" ? (
				<QuickAdd
					day={day}
					meal={meal}
					onMeal={setMeal}
					footer={footer}
					onAdded={added}
					onDirty={onDirty}
				/>
			) : view.k === "saved" ? (
				<SavedList day={day} meal={meal} mealFor={mealFor} onOpen={openMeal} />
			) : view.k === "food" ? (
				<FoodPanel
					id={view.id}
					initial={view.initial}
					mine={view.mine}
					day={day}
					meal={meal}
					today={today}
					onDay={setDay}
					onMeal={setMeal}
					footer={footer}
					onAdded={added}
					onEdit={(prefill) => push({ k: "label", prefill })}
					onDirty={onDirty}
				/>
			) : view.k === "label" ? (
				<LabelForm
					prefill={view.prefill}
					footer={footer}
					onDirty={onDirty}
					onSaved={(f) => {
						// the new food opens at once, ready to add; back goes to the list
						setDirty(false);
						setStack((s) => [
							...s.filter((v) => v.k === "home"),
							{ k: "food", id: f.id, name: f.aka || f.name },
						]);
					}}
				/>
			) : view.k === "meal" ? (
				<SavedMealDetail
					id={view.id}
					initial={view.initial}
					day={day}
					mealFor={mealFor}
					onMeal={setMeal}
					footer={footer}
					onAdded={added}
				/>
			) : null}
		</Frame>
	);
}

// ------------------------------------------------------------------ home: recents, saved, search

/** Moves focus through the list rows with the arrows; ArrowUp from the first row goes back to the field. */
function onListKeys(e: React.KeyboardEvent<HTMLElement>) {
	if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
	const t = e.target as HTMLElement;
	const field = e.currentTarget.querySelector<HTMLInputElement>(
		'input[type="search"]',
	);
	const rows = [
		...e.currentTarget.querySelectorAll<HTMLElement>("[data-nav-row]"),
	];
	const inField = t === field;
	if (e.key === "Enter") {
		// Enter in the field opens the first result
		if (inField && rows[0]) {
			e.preventDefault();
			rows[0].click();
		}
		return;
	}
	const at = rows.indexOf(t);
	if (!inField && at < 0) return;
	e.preventDefault();
	if (e.key === "ArrowDown") rows[inField ? 0 : at + 1]?.focus();
	else if (at === 0) field?.focus();
	else if (at > 0) rows[at - 1].focus();
}

function Home({
	boxRef,
	query,
	onQuery,
	memory,
	day,
	meal,
	mealFor,
	onMeal,
	onOpenFood,
	onOpenMeal,
	onScan,
	onQuick,
	onSaved,
	onRecipes,
	onLabel,
}: {
	boxRef: React.RefObject<HTMLDivElement | null>;
	query: string;
	onQuery: (q: string) => void;
	memory: ListMemory;
	day: Day;
	meal: Meal;
	mealFor: MealFor;
	onMeal: (m: Meal) => void;
	onOpenFood: (h: FoodHit) => void;
	onOpenMeal: (m: SavedMealView) => void;
	onScan: () => void;
	onQuick: () => void;
	onSaved: () => void;
	/** the Recipes link was followed: the sheet closes as the book opens */
	onRecipes: () => void;
	onLabel: (name: string) => void;
}) {
	const desktop = useDesktop();
	const offline = useOffline();
	const q = query.trim();
	const setQuery = (v: string) => {
		memory.scrollTop = undefined;
		onQuery(v);
	};
	// back from a food: the list where it was (suggestions render at once; search results restore below)
	useEffect(() => {
		if (!q) restoreScroll(boxRef.current, memory);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- on arrival only: back from a food, the list scrolls to where it was
	}, []);
	return (
		// arrow keys between the field and the rows
		<div ref={boxRef} className="flex flex-col gap-3" onKeyDown={onListKeys}>
			<MealPicker value={meal} onChange={onMeal} name="add-meal" />
			<div className="relative" data-autofocus={desktop || undefined}>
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
			<div className="grid grid-cols-2 gap-2">
				<Button
					variant="secondary"
					size="lg"
					className="h-11"
					disabled={offline}
					onClick={onScan}
				>
					<ScanBarcodeIcon data-icon="inline-start" />
					Scan
				</Button>
				<Button
					variant="secondary"
					size="lg"
					className="h-11"
					disabled={offline}
					onClick={onQuick}
				>
					<ZapIcon data-icon="inline-start" />
					Quick add
				</Button>
				<Button
					variant="secondary"
					size="lg"
					className="h-11"
					onClick={onSaved}
				>
					<BookmarkIcon data-icon="inline-start" />
					Meals
				</Button>
				<ButtonLink
					variant="secondary"
					size="lg"
					className="h-11"
					to="/recipes"
					search={{ meal, day }}
					onClick={onRecipes}
				>
					<ChefHatIcon data-icon="inline-start" />
					Recipes
				</ButtonLink>
			</div>
			{q ? (
				<SearchResults
					query={q}
					memory={memory}
					boxRef={boxRef}
					day={day}
					meal={meal}
					onOpen={onOpenFood}
					onLabel={() => onLabel(q)}
				/>
			) : (
				<Suggestions
					day={day}
					meal={meal}
					mealFor={mealFor}
					onOpenFood={onOpenFood}
					onOpenMeal={onOpenMeal}
					onSaved={onSaved}
				/>
			)}
		</div>
	);
}

/** The add sheet's one offline line: an icon and a sentence, no box. */
function OfflineLine({ children }: { children: React.ReactNode }) {
	return (
		<p className="flex items-start gap-2 py-1 text-pretty text-meta text-muted-foreground">
			<CloudOffIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			<span>{children}</span>
		</p>
	);
}

/** Adds a food at once with its last quantity (the one tap +). */
function useQuickLog(day: Day, meal: Meal) {
	const { fmtQuantity } = useFormat();
	const svc = useFood();
	const { run } = useWrite();
	return (hit: FoodHit) => {
		const last = hit.lastUse;
		if (!last) return;
		return run(
			() =>
				svc.logFood({
					day,
					meal,
					foodId: hit.id,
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
}

/** Adds a saved meal whole, to the meal `mealFor` gives it. */
function useMealLog(day: Day, mealFor: MealFor) {
	const svc = useFood();
	const { run } = useWrite();
	return (m: SavedMealView, meal: Meal = mealFor(m)) =>
		run(() => svc.logSavedMeal({ savedMealId: m.id, day, meal }), {
			success: (r) =>
				`Added ${m.name} to ${mealWord(meal)}: ${plural(r.length, "item")}`,
			undo: (r) => removeEntries(svc, r),
			// the lines just logged went, not the saved meal
			undone: `Removed ${m.name} from ${mealWord(meal)}`,
		});
}

function Suggestions({
	day,
	meal,
	mealFor,
	onOpenFood,
	onOpenMeal,
	onSaved,
}: {
	day: Day;
	meal: Meal;
	mealFor: MealFor;
	onOpenFood: (h: FoodHit) => void;
	onOpenMeal: (m: SavedMealView) => void;
	onSaved: () => void;
}) {
	const svc = useFood();
	const offline = useOffline();
	const recents = useLoad(`recents:${meal}`, () =>
		svc.recents({ meal, limit: 10 }),
	);
	const foods = useLoad("foods", () => svc.foods());
	const quickLog = useQuickLog(day, meal);
	const mealLog = useMealLog(day, mealFor);
	const saved = savedForMeal(foods.data?.savedMeals ?? [], meal, new Date());
	const shownSaved = saved.slice(0, 4);
	const split = splitRecents(recents.data ?? []);
	// offline: one line says it all (what shows, and that adding waits), never a second message under it
	const offlineLine = offline ? (
		<OfflineLine>
			{recents.error
				? `Offline. Your ${mealWord(meal)} recents aren’t on this device yet. Adding needs a connection.`
				: "Offline. Showing what’s saved on this device. Adding needs a connection."}
		</OfflineLine>
	) : null;
	const list = (hits: FoodHit[]) => (
		<RowList inset={20} className="-mx-5 lg:-mx-6">
			{hits.map((h) => (
				<FoodHitRow
					key={h.id}
					hit={h}
					onOpen={() => onOpenFood(h)}
					onAdd={() => quickLog(h)}
					addDisabled={offline}
				/>
			))}
		</RowList>
	);
	return (
		<div className="flex flex-col">
			{offlineLine}
			{recents.error ? (
				offline ? null : (
					<LoadError error={recents.error} onRetry={recents.retry} />
				)
			) : !recents.data ? (
				<div className="py-2">
					<SheetSkeleton rows={3} />
				</div>
			) : recents.data.length === 0 ? (
				foods.data?.savedMeals.length === 0 ? (
					<p className="py-2 text-meta text-muted-foreground">
						Search or scan a food. What you add shows up here next time, with
						its quantity.
					</p>
				) : null
			) : (
				<>
					{split.atMeal.length > 0 ? (
						<>
							<ListLabel>Recent at {mealWord(meal)}</ListLabel>
							{list(split.atMeal)}
						</>
					) : null}
					{split.other.length > 0 ? (
						<>
							<ListLabel className={split.atMeal.length > 0 ? "mt-3" : ""}>
								Recent
							</ListLabel>
							{list(split.other)}
						</>
					) : null}
				</>
			)}
			{foods.error ? null : !foods.data ? null : saved.length === 0 ? null : (
				<>
					<ListLabel
						className="mt-3"
						action={
							saved.length > shownSaved.length ? (
								<Button
									variant="quiet"
									size="sm"
									className="-mr-2.5 pointer-coarse:-mr-3.5"
									onClick={onSaved}
								>
									All {saved.length}
								</Button>
							) : null
						}
					>
						Saved meals
					</ListLabel>
					<RowList inset={20} className="-mx-5 lg:-mx-6">
						{shownSaved.map((m) => (
							<SavedMealRow
								key={m.id}
								meal={m}
								onOpen={() => onOpenMeal(m)}
								onAdd={() => mealLog(m)}
								addDisabled={offline}
								addLabel={`Add ${m.name} to ${MEAL_LABEL[mealFor(m)]}`}
							/>
						))}
					</RowList>
				</>
			)}
		</div>
	);
}

type Remote =
	| { q: string; status: "loading" }
	| { q: string; status: "done"; hits: FoodHit[] }
	| { q: string; status: "error"; message: string };

/** Puts the list back where it was before a food opened on top of it, once. */
function restoreScroll(box: HTMLElement | null, memory: ListMemory) {
	const top = memory.scrollTop;
	if (top === undefined) return;
	memory.scrollTop = undefined;
	const scroller = scrollParent(box);
	if (scroller) scroller.scrollTop = top;
}

function SearchResults({
	query,
	memory,
	boxRef,
	day,
	meal,
	onOpen,
	onLabel,
}: {
	query: string;
	memory: ListMemory;
	boxRef: React.RefObject<HTMLDivElement | null>;
	day: Day;
	meal: Meal;
	onOpen: (h: FoodHit) => void;
	onLabel: () => void;
}) {
	const svc = useFood();
	const offline = useOffline();
	const quickLog = useQuickLog(day, meal);
	// local results a moment after each keystroke
	const [debounced, setDebounced] = useState(query);
	useEffect(() => {
		const t = setTimeout(() => setDebounced(query), LOCAL_DEBOUNCE_MS);
		return () => clearTimeout(t);
	}, [query]);
	const local = useLoad(`search:${debounced}`, () =>
		svc.search({ query: debounced, remote: false, limit: 25 }),
	);
	// back from a food: the results it left, at once (the read still refreshes them)
	const { set: setLocal } = local;
	useEffect(() => {
		if (memory.local?.q === query) setLocal(memory.local.hits);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- on arrival only: the results kept from before the food was opened
	}, []);
	useEffect(() => {
		if (local.data && debounced === query)
			memory.local = { q: query, hits: local.data };
	}, [local.data, debounced, query, memory]);
	// once the results are there, the scroll it left
	const ready = local.data !== undefined;
	useEffect(() => {
		if (ready) restoreScroll(boxRef.current, memory);
	}, [ready, boxRef, memory]);
	// Open Food Facts: on demand, or by itself after a pause when local results are few
	// an answer still on its way when the food opened is asked again (its callback went with the old list)
	const kept =
		memory.remote?.q === query && memory.remote.status !== "loading"
			? memory.remote
			: null;
	const [remote, setRemoteState] = useState<Remote | null>(kept);
	const setRemote = useCallback(
		(r: Remote) => {
			memory.remote = r;
			setRemoteState(r);
		},
		[memory],
	);
	const asked = useRef<string | null>(kept ? query : null);
	const askRemote = useCallback(
		(q: string) => {
			asked.current = q;
			memory.asked = q;
			setRemote({ q, status: "loading" });
			svc.search({ query: q, remote: true, limit: 25 }).then(
				(hits) => {
					if (asked.current === q) setRemote({ q, status: "done", hits });
				},
				(e) => {
					if (asked.current !== q) return;
					const offline = typeof navigator !== "undefined" && !navigator.onLine;
					const m = e instanceof Error ? e.message : "";
					setRemote({
						q,
						status: "error",
						message: offline
							? "Offline. Packaged products need a connection."
							: /open food facts/i.test(m) && m.length < 160
								? m
								: "Open Food Facts is not answering. Try again or add it from the label.",
					});
				},
			);
		},
		[svc, memory, setRemote],
	);
	const localDone = local.data !== undefined && debounced === query;
	const few = (local.data?.length ?? 0) < FEW_LOCAL;
	useEffect(() => {
		if (offline || !localDone || !few || query.length < REMOTE_MIN_CHARS)
			return;
		if (asked.current === query) return;
		const t = setTimeout(() => askRemote(query), REMOTE_IDLE_MS);
		return () => clearTimeout(t);
	}, [offline, localDone, few, query, askRemote]);

	const localHits = local.data ?? [];
	const seen = new Set(localHits.map((h) => h.id));
	const remoteHits =
		remote?.q === query && remote.status === "done"
			? remote.hits.filter(
					(h) =>
						!seen.has(h.id) &&
						(h.origin === "off_remote" || h.origin === "off_cache"),
				)
			: [];
	const groups = searchGroups(localHits, remoteHits);
	const packaged = groups[groups.length - 1];
	const remoteState = remote?.q === query ? remote : null;
	const nothing =
		localDone &&
		localHits.length === 0 &&
		remoteState?.status !== "loading" &&
		remoteHits.length === 0;

	return (
		<div className="flex flex-col" aria-live="polite" aria-busy={!localDone}>
			{local.error ? (
				offline ? (
					<OfflineLine>
						Offline. Search needs a connection. Clear the search to see your
						recents.
					</OfflineLine>
				) : (
					<LoadError error={local.error} onRetry={local.retry} />
				)
			) : !local.data ? (
				<div className="py-2">
					<SheetSkeleton rows={4} />
				</div>
			) : null}
			{groups.map((g) =>
				g.hits.length === 0 ? null : (
					<div key={g.label} className="flex flex-col">
						<ListLabel>{g.label}</ListLabel>
						<RowList inset={20} className="-mx-5 lg:-mx-6">
							{g.hits.map((h) => (
								<FoodHitRow
									key={h.id}
									hit={h}
									onOpen={() => onOpen(h)}
									onAdd={h.lastUse ? () => quickLog(h) : undefined}
									addDisabled={offline}
								/>
							))}
						</RowList>
					</div>
				),
			)}
			{nothing ? (
				<p className="py-2 text-meta text-muted-foreground">
					Nothing matches “{query}” in your foods or the generic list.
				</p>
			) : null}
			{/* the packaged products row: ask, asking, failed */}
			{remoteState?.status === "loading" ? (
				<p className="flex min-h-11 items-center gap-2 text-meta text-muted-foreground">
					<Spinner className="size-4" />
					Searching packaged products…
				</p>
			) : remoteState?.status === "error" ? (
				<Well className="mt-2 flex flex-col items-start gap-2">
					<p className="text-meta">{remoteState.message}</p>
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" onClick={() => askRemote(query)}>
							Try again
						</Button>
						<Button variant="quiet" onClick={onLabel}>
							From the label
						</Button>
					</div>
				</Well>
			) : remoteState?.status === "done" ? (
				remoteHits.length === 0 && packaged.hits.length === 0 ? (
					<p className="py-2 text-meta text-muted-foreground">
						No packaged product found.
					</p>
				) : null
			) : localDone && query.length >= 2 && !offline ? (
				<Button
					variant="quiet"
					className="-ml-3 mt-1 self-start"
					onClick={() => askRemote(query)}
				>
					<SearchIcon data-icon="inline-start" />
					Search packaged products
				</Button>
			) : null}
			{localDone && !offline ? (
				<Button variant="quiet" className="-ml-3 self-start" onClick={onLabel}>
					New food from a label
				</Button>
			) : null}
		</div>
	);
}

// ------------------------------------------------------------------ saved meals

function SavedList({
	day,
	meal,
	mealFor,
	onOpen,
}: {
	day: Day;
	meal: Meal;
	mealFor: MealFor;
	onOpen: (m: SavedMealView) => void;
}) {
	const svc = useFood();
	const offline = useOffline();
	const foods = useLoad("foods", () => svc.foods());
	const mealLog = useMealLog(day, mealFor);
	if (foods.error)
		return <LoadError error={foods.error} onRetry={foods.retry} />;
	if (!foods.data) return <SheetSkeleton rows={5} />;
	const list = savedForMeal(foods.data.savedMeals, meal, new Date());
	if (list.length === 0)
		return (
			<p className="text-body text-muted-foreground">
				No saved meals yet. On Today, open a meal’s menu and choose Save as
				meal.
			</p>
		);
	return (
		<div className="flex flex-col">
			<p className="pb-1 text-pretty text-meta text-muted-foreground">
				{offline
					? "Offline. Adding a meal needs a connection."
					: "+ adds the whole meal. Adjust a line on Today afterwards."}
			</p>
			<RowList inset={20} className="-mx-5 lg:-mx-6">
				{list.map((m) => (
					<SavedMealRow
						key={m.id}
						meal={m}
						onOpen={() => onOpen(m)}
						onAdd={() => mealLog(m)}
						addDisabled={offline}
						addLabel={`Add ${m.name} to ${MEAL_LABEL[mealFor(m)]}`}
					/>
				))}
			</RowList>
		</div>
	);
}

function SavedMealDetail({
	id,
	initial,
	day,
	mealFor,
	onMeal,
	footer,
	onAdded,
}: {
	id: string;
	/** the row it was opened from: shown at once (and offline) */
	initial?: SavedMealView;
	day: Day;
	mealFor: MealFor;
	onMeal: (m: Meal) => void;
	footer: HTMLElement | null;
	onAdded: () => void;
}) {
	const format = useFormat();
	const { fmtQuantity, fmtEnergy, energyUnit } = format;
	const svc = useFood();
	const offline = useOffline();
	const load = useLoad(`meal:${id}`, () => svc.savedMeal(id));
	const mealLog = useMealLog(day, mealFor);
	const [busy, setBusy] = useState(false);
	const m = load.data ?? (initial?.id === id ? initial : undefined);
	if (!m) {
		if (load.error)
			return <LoadError error={load.error} onRetry={load.retry} />;
		return <SheetSkeleton rows={5} />;
	}
	const meal = mealFor(m);
	return (
		<div className="flex flex-col gap-4">
			<MealPicker value={meal} onChange={onMeal} name="saved-meal" />
			<p className="text-body">
				<span className="amount">{macroLine(format, m.totals)}</span>
				<span className="text-muted-foreground">
					{" "}
					· {plural(m.lines.length, "item")}
				</span>
			</p>
			<RowList as="ul" inset={20} className="-mx-5 lg:-mx-6">
				{m.lines.map((l, i) => (
					<li
						// a meal may hold a food twice
						key={`${l.item.foodId}-${i}`}
						className="flex min-h-12 items-center gap-3 px-5 py-2 lg:px-6"
					>
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="line-clamp-2 text-body">
								{l.food.aka || l.food.name}
							</span>
							<span className="flex items-center gap-1.5 text-meta text-muted-foreground">
								<StateChip state={l.food.state} />
								<span className="amount">
									{fmtQuantity(l.item.quantity, l.item.unit)}
								</span>
							</span>
						</span>
						<span className="amount shrink-0 text-body">
							{fmtEnergy(l.nutrients.kcal)}
							<span className="text-meta text-muted-foreground">
								{NBSP}
								{energyUnit}
							</span>
						</span>
					</li>
				))}
			</RowList>
			<SheetFooter el={footer}>
				<Button
					size="lg"
					className="h-11 w-full"
					disabled={busy || offline}
					onClick={async () => {
						setBusy(true);
						const r = await mealLog(m, meal);
						setBusy(false);
						if (r) onAdded();
					}}
				>
					{offline ? "Offline" : `Add to ${MEAL_LABEL[meal]}`}
				</Button>
			</SheetFooter>
		</div>
	);
}
