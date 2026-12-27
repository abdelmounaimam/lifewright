// Today: what is left (kcal), protein first (the hardest one to reach), carbs and fat small; the week strip
// with each day's status; the four meals in their order, each with its lines and a +. On a phone the
// app's + sits in the tab bar (routes/_app.tsx), docked, so it never covers a row's kcal; it sends
// ADD_EVENT here. Desktop: meals on the left, totals and the add panel on the right; from 1280 px the
// add flow and the entry editor open in that column, not modal, taking all of it (the totals fold to
// one line). Keys (not while typing): N or / opens Add, ← and → change the day.
// The diary goes up to tomorrow: Next, the strip and the keys stop there (the server refuses later).
// A day over a year back (LOG_BOUNDS) still opens, read only: no +, no menus, rows that open nothing.
// Online, the week's days and each meal's recents are read once into the device's read cache, so
// yesterday opens offline even when it was never visited.
// Nothing here judges: over target is neutral ink, a day not logged is grey, a past day has no
// "left" (it is over), only what was eaten.

import { addDays } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { readsOwner, useViewer } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Figure } from "@lifewright/ui/figure";
import { useMedia } from "@lifewright/ui/hooks";
import { PaceMeter } from "@lifewright/ui/pace-meter";
import { CARD_PAD, CARD_PAD_X, MainAside, SURFACE } from "@lifewright/ui/page";
import {
	headerButton,
	HeaderButtonGroup,
	PageHeader,
} from "@lifewright/ui/page-header";
import { RowList } from "@lifewright/ui/rows";
import { cn } from "@lifewright/ui/utils";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	BookmarkIcon,
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CloudOffIcon,
	CopyIcon,
	EllipsisIcon,
	PlusIcon,
	RotateCcwIcon,
	ScanBarcodeIcon,
	ZapIcon,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import { lastLogDay } from "#/food/bounds";
import {
	type Day,
	type DayPoint,
	type DayView,
	type Entry,
	type FoodService,
	MEALS,
	type Meal,
	type MealBlock,
	type RecipeSuggestions,
} from "#/food/contract";
import { NBSP } from "#/food/engine";
import { ADD_EVENT } from "#/lib/add-event";
import { useFormat } from "#/lib/use-format";

import { useFood, useOffline, useWrite } from "./actions";
import { AddSheet, type AddStart } from "./add-sheet";
import { dayName, macroLine, mealWord, suggestion, weekStart } from "./bits";
import { DayMenuSheet, MealMenuSheet } from "./day-menus";
import { EntryRow } from "./entry-row";
import { EntrySheet } from "./entry-sheet";
import {
	carbsFatUnknownCount,
	copyMeals,
	dayWithin,
	orderEntries,
	readOnlyDay,
	removeEntries,
	restoreEntry,
	withoutCarbsFat,
	withoutProtein,
} from "./ops";
import { RecipeIdeas } from "./recipe-ideas";
import { showsIdeas } from "./recipe-logic";
import { TargetOffer } from "./target-offer";
import { WeekStrip } from "./week-strip";

type AddState = {
	open: boolean;
	meal: Meal;
	/** opened from a meal card's +: saved meals go to that meal too */
	mealFixed: boolean;
	day: Day;
	start: AddStart;
};

/** A key typed into a field (or a modal sheet open) is not a shortcut. */
function typing(e: KeyboardEvent) {
	const t = e.target instanceof HTMLElement ? e.target : null;
	return Boolean(
		t?.closest('input, textarea, select, [contenteditable="true"]') ||
		document.querySelector("[data-sheet]"),
	);
}

/**
 * Changes the day shown: the route's ?day= (replace). Never past
 * tomorrow: a step past it does nothing, a week swipe stops at tomorrow.
 */
function useGoDay(today: Day, current: Day, onDay?: (day: Day) => void) {
	const navigate = useNavigate();
	return (d: Day) => {
		const to = dayWithin(d, current, today);
		if (to === null || to === current) return;
		if (onDay) onDay(to);
		else
			void navigate({
				to: "/",
				search: to === today ? {} : { day: to },
				replace: true,
			});
	};
}

/** Reads kept for offline: each (key, time) read here in this page's life, so a visit reads once. */
const warmed = new Map<string, number>();
const WARM_AGAIN_MS = 10 * 60_000;

/**
 * Online, a moment after Today shows: the last 7 days and the shown week (up to today), their foods and
 * the recents of the four meals go through the service once, so the device's read cache holds them
 * (food-live.ts) and they open offline later, yesterday included. One read at a time, in the
 * background; errors are ignored (it is only a head start).
 */
function useWarmReads(svc: FoodService, day: Day, today: Day) {
	const offline = useOffline();
	const { weekStartsOn } = useViewer();
	useEffect(() => {
		if (offline) return;
		const days = new Set<Day>();
		for (let i = 0; i <= 7; i++) days.add(addDays(today, -i));
		const first = weekStart(day, weekStartsOn);
		for (let i = 0; i < 7; i++) {
			const d = addDays(first, i);
			if (d <= today) days.add(d);
		}
		days.delete(day); // the day shown was just read
		const jobs: [string, () => Promise<unknown>][] = [
			...[...days].map((d): [string, () => Promise<unknown>] => [
				`day:${d}`,
				() => svc.day(d),
			]),
			...MEALS.map((m): [string, () => Promise<unknown>] => [
				`recents:${m.id}`,
				() => svc.recents({ meal: m.id, limit: 10 }),
			]),
			["foods", () => svc.foods()],
		];
		let stop = false;
		const t = setTimeout(async () => {
			for (const [key, read] of jobs) {
				if (stop || !navigator.onLine) return;
				// per owner: someone else signed in on this page still gets their copies made
				const k = `${readsOwner() ?? ""}|${key}`;
				const at = warmed.get(k);
				if (at && Date.now() - at < WARM_AGAIN_MS) continue;
				warmed.set(k, Date.now());
				await read().catch(() => {});
			}
		}, 2000);
		return () => {
			stop = true;
			clearTimeout(t);
		};
	}, [svc, day, today, offline, weekStartsOn]);
}

/** ← and → change the day (not while typing, not inside the add panel's list; never past tomorrow). */
function useDayKeys(day: Day, goDay: (d: Day) => void) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
			if (typing(e)) return;
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
			const panel = document.querySelector<HTMLElement>("[data-add-panel]");
			if (panel?.contains(e.target as Node)) return;
			e.preventDefault();
			goDay(addDays(day, e.key === "ArrowLeft" ? -1 : 1));
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [day, goDay]);
}

/**
 * The day's title, the previous and next day pair, and the day menu. One date only: "Today" (or
 * Yesterday, Tomorrow) with its date under it; another day's title is its date ("Mon 23 Nov").
 */
function DayHeader({
	day,
	today,
	goDay,
	onMenu,
	offlineNote,
}: {
	day: Day;
	today: Day;
	goDay: (d: Day) => void;
	/** absent offline: the menu's actions need the day's data */
	onMenu?: () => void;
	/** false when the screen says "offline" itself */
	offlineNote?: boolean;
}) {
	const format = useFormat();
	const { fmtLongDay } = format;
	const title = dayName(format, day, today);
	const relative = /^(Today|Yesterday|Tomorrow)$/.test(title);
	const atLast = day >= lastLogDay(today);
	return (
		<PageHeader
			title={title}
			description={
				relative
					? fmtLongDay(day)
					: readOnlyDay(day, today)
						? `${day.slice(0, 4)} · Over a year ago, read only`
						: undefined
			}
			offlineNote={offlineNote}
			actions={
				<>
					<HeaderButtonGroup label="Day">
						<ButtonBase
							type="button"
							className={headerButton}
							aria-label="Previous day"
							aria-keyshortcuts="ArrowLeft"
							onClick={() => goDay(addDays(day, -1))}
						>
							<ChevronLeftIcon aria-hidden="true" />
						</ButtonBase>
						<ButtonBase
							type="button"
							className={headerButton}
							aria-label="Next day"
							aria-keyshortcuts="ArrowRight"
							// the diary stops at tomorrow
							disabled={atLast}
							onClick={() => goDay(addDays(day, 1))}
						>
							<ChevronRightIcon aria-hidden="true" />
						</ButtonBase>
					</HeaderButtonGroup>
					{onMenu ? (
						<ButtonBase
							type="button"
							className={headerButton}
							aria-label="Day menu"
							onClick={onMenu}
						>
							<EllipsisIcon aria-hidden="true" />
						</ButtonBase>
					) : null}
				</>
			}
		/>
	);
}

/**
 * A day that could not be read (offline, never seen on this device): the header and the week strip
 * stay, so the arrows and the strip still move to a day kept on the device, and the note says why the
 * meals are missing.
 */
export function TodayOffline({
	day,
	week,
	today,
	onDay,
}: {
	day: Day;
	week: DayPoint[];
	today: Day;
	onDay?: (day: Day) => void;
}) {
	const router = useRouter();
	const goDay = useGoDay(today, day, onDay);
	useDayKeys(day, goDay);
	const [retrying, setRetrying] = useState(false);
	return (
		<>
			{/* the card below says offline: the header's own "Offline" line would stack on it */}
			<DayHeader day={day} today={today} goDay={goDay} offlineNote={false} />
			<MainAside
				main={
					<>
						<WeekStrip day={day} today={today} points={week} onDay={goDay} />
						<section
							aria-live="polite"
							aria-label="Offline"
							className={cn(SURFACE, CARD_PAD, "flex flex-col gap-3")}
						>
							<div className="flex items-start gap-3">
								<CloudOffIcon
									className="mt-0.5 size-5 shrink-0 text-muted-foreground"
									aria-hidden="true"
								/>
								<div className="flex flex-col gap-0.5">
									<h2 className="font-semibold text-body">
										Offline, and this day isn’t on this device
									</h2>
									<p className="text-pretty text-meta text-muted-foreground">
										This day shows once you’re back online. Nothing is lost.
									</p>
								</div>
							</div>
							<Button
								variant="outline"
								size="lg"
								className="self-start"
								disabled={retrying}
								onClick={async () => {
									setRetrying(true);
									await router.invalidate().catch(() => {});
									setRetrying(false);
								}}
							>
								<RotateCcwIcon data-icon="inline-start" />
								Try again
							</Button>
						</section>
					</>
				}
				aside={null}
			/>
		</>
	);
}

export function TodayScreen({
	view,
	week,
	today,
	ideas = null,
	offer = null,
	onDay,
	addOnArrival = false,
}: {
	view: DayView;
	/** the points of the week holding the day (statuses for the strip); may be empty */
	week: DayPoint[];
	today: Day;
	/** recipes for the next meal with nothing logged (today only) */
	ideas?: RecipeSuggestions | null;
	/** a first target in kcal, for someone who has none (engine/start.ts, today only) */
	offer?: number | null;
	/** changes the day shown (the route's ?day=) */
	onDay?: (day: Day) => void;
	/** the tab bar's + was tapped on another screen: the add flow opens on arrival */
	addOnArrival?: boolean;
}) {
	const goDay = useGoDay(today, view.day, onDay);
	// over a year back: shown, never written (the server refuses it)
	const readOnly = readOnlyDay(view.day, today);
	const [add, setAdd] = useState<AddState>({
		open: false,
		meal: "breakfast",
		mealFixed: false,
		day: view.day,
		start: "home",
	});
	// from 1280 px the add sheet sits in the right column, under the totals, instead of over them
	const wide = useMedia("(min-width: 1280px)");
	const [entry, setEntry] = useState<Entry | null>(null);
	const [mealMenu, setMealMenu] = useState<MealBlock | null>(null);
	const [dayMenu, setDayMenu] = useState(false);
	const svc = useFood();
	const { run } = useWrite();
	const { timeZone } = useViewer();
	useWarmReads(svc, view.day, today);

	/** + opens on the meal the clock suggests (on the day shown; a screen
	 * left open since yesterday adds to today). */
	const openAdd = useCallback(
		(meal?: Meal, start: AddStart = "home") => {
			const s = suggestion(timeZone);
			// the right column holds one panel at a time (xl): adding replaces an entry being looked at
			setEntry(null);
			setAdd({
				open: true,
				meal: meal ?? s.meal,
				mealFixed: Boolean(meal),
				// a read only day (over a year back) never takes an add: the tab bar's + goes to today
				day: (view.isToday && !meal) || readOnly ? s.day : view.day,
				start,
			});
		},
		[view.isToday, view.day, readOnly, timeZone],
	);
	const openEntry = useCallback(
		(e: Entry) => {
			if (wide) setAdd((a) => ({ ...a, open: false }));
			setEntry(e);
		},
		[wide],
	);

	// the tab bar's + (phone): while Today shows it sends an event; from another screen it arrives here
	// with ?add=1
	useEffect(() => {
		const on = () => openAdd();
		window.addEventListener(ADD_EVENT, on);
		return () => window.removeEventListener(ADD_EVENT, on);
	}, [openAdd]);
	const arrived = useRef(false);
	useEffect(() => {
		if (addOnArrival && !arrived.current) {
			arrived.current = true;
			openAdd();
		}
	}, [addOnArrival, openAdd]);

	// keys: N or / opens Add (or goes to its search when the panel is already open), ← → the day
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
			if (typing(e)) return;
			if (e.key !== "/" && e.key !== "n" && e.key !== "N") return;
			e.preventDefault();
			const panel = document.querySelector<HTMLElement>("[data-add-panel]");
			const field = panel?.querySelector<HTMLInputElement>(
				'input[type="search"]',
			);
			// the add panel open: to its search; nothing or the entry panel: Add
			if (field) field.focus();
			else openAdd();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [openAdd]);
	useDayKeys(view.day, goDay);

	// a panel in the right column (xl): the add flow or the entry editor
	const panelOpen = wide && (add.open || entry !== null);
	// the inline panel closed (Esc, X, an add done): focus goes back to "Add food", not to the page
	const addButton = useRef<HTMLButtonElement>(null);
	const wasOpen = useRef(false);
	useEffect(() => {
		const was = wasOpen.current;
		wasOpen.current = panelOpen;
		if (!wide || !was || panelOpen) return;
		const active = document.activeElement;
		if (active && active !== document.body && active.isConnected) return;
		addButton.current?.focus({ preventScroll: true });
	}, [panelOpen, wide]);

	const yesterday = addDays(view.day, -1);
	const copyYesterday = (meals: readonly Meal[]) =>
		run(() => copyMeals(svc, yesterday, view.day, meals), {
			success: (r) =>
				meals.length === 1
					? `Copied yesterday’s ${mealWord(meals[0])}: ${plural(r.length, "item")}`
					: `Copied yesterday: ${plural(r.length, "item")}`,
			undo: (r) => removeEntries(svc, r),
			undone: "Copy undone",
		});
	const deleteEntry = (e: Entry) =>
		run(() => svc.deleteEntry(e.id), {
			success: `Deleted ${e.name}`,
			undo: () => restoreEntry(svc, e),
			undone: "Entry restored",
		});

	const meals = (
		<div className="flex flex-col gap-4">
			{view.entryCount === 0 ? (
				<EmptyDay
					isToday={view.isToday}
					readOnly={readOnly}
					canCopy={view.copyableFromYesterday.length > 0}
					onCopy={() => void copyYesterday(view.copyableFromYesterday)}
					onAdd={() => openAdd()}
				/>
			) : null}
			{/* read only: an empty meal has nothing to show and nothing to offer */}
			{view.meals
				.filter((m) => !readOnly || m.entries.length > 0)
				.map((m) => (
					<Fragment key={m.meal}>
						<MealCard
							block={m}
							readOnly={readOnly}
							editing={wide ? (entry?.id ?? null) : null}
							copyable={
								!readOnly &&
								view.entryCount > 0 &&
								view.copyableFromYesterday.includes(m.meal)
							}
							hasMenu={
								!readOnly &&
								(m.entries.length > 0 ||
									view.copyableFromYesterday.includes(m.meal))
							}
							onAdd={() => openAdd(m.meal)}
							onCopy={() => void copyYesterday([m.meal])}
							onMenu={() => setMealMenu(m)}
							onOpen={openEntry}
							onDelete={(e) => void deleteEntry(e)}
						/>
						{ideas?.meal === m.meal && showsIdeas(ideas, view) ? (
							<RecipeIdeas first={ideas} />
						) : null}
					</Fragment>
				))}
		</div>
	);

	return (
		<>
			<DayHeader
				day={view.day}
				today={today}
				goDay={goDay}
				onMenu={readOnly ? undefined : () => setDayMenu(true)}
			/>
			<MainAside
				main={
					<>
						<WeekStrip
							day={view.day}
							today={today}
							points={week}
							current={view}
							onDay={goDay}
						/>
						<div className="lg:hidden">
							<Totals view={view} today={today} />
						</div>
						{offer !== null ? <TargetOffer kcal={offer} /> : null}
						{meals}
					</>
				}
				aside={
					<div
						className={cn(
							"hidden flex-col gap-4 lg:sticky lg:top-24 lg:flex",
							// a panel open (xl): the column's whole height, fixed, whatever the results; only the
							// list inside scrolls (the totals fold to one line above it)
							panelOpen && "h-[calc(100dvh-9.5rem)] gap-3",
						)}
					>
						{panelOpen ? (
							<TotalsLine view={view} today={today} />
						) : (
							<Totals view={view} today={today} />
						)}
						{wide && add.open ? (
							<AddSheet
								inline
								open
								onOpenChange={(o) => setAdd((a) => ({ ...a, open: o }))}
								day={add.day}
								meal={add.meal}
								mealFixed={add.mealFixed}
								start={add.start}
								today={today}
							/>
						) : wide && entry ? (
							<EntrySheet
								inline
								entry={entry}
								onClose={() => setEntry(null)}
								today={today}
							/>
						) : readOnly ? null : (
							<AddPanel onAdd={openAdd} buttonRef={addButton} />
						)}
					</div>
				}
			/>

			{wide ? null : (
				<AddSheet
					open={add.open}
					onOpenChange={(o) => setAdd((a) => ({ ...a, open: o }))}
					day={add.day}
					meal={add.meal}
					mealFixed={add.mealFixed}
					start={add.start}
					today={today}
				/>
			)}
			{wide ? null : (
				<EntrySheet
					entry={entry}
					onClose={() => setEntry(null)}
					today={today}
				/>
			)}
			<MealMenuSheet
				block={mealMenu}
				day={view.day}
				today={today}
				onClose={() => setMealMenu(null)}
				copyable={
					mealMenu !== null &&
					view.copyableFromYesterday.includes(mealMenu.meal)
				}
				onCopyYesterday={() => {
					if (mealMenu) void copyYesterday([mealMenu.meal]);
				}}
				onAdd={() => {
					if (mealMenu) openAdd(mealMenu.meal);
				}}
			/>
			<DayMenuSheet
				open={dayMenu}
				onClose={() => setDayMenu(false)}
				view={view}
				today={today}
			/>
		</>
	);
}

/**
 * The totals card: energy left (or eaten), protein first with its bar, carbs and fat small, the weight.
 * A past day is over: it says what was eaten against the target, never "left" or "to go"; a past day
 * with nothing logged shows only its target (the meals' card says it is empty).
 */
export function Totals({ view, today }: { view: DayView; today: Day }) {
	const { fmtEnergy, energyUnit, fmtGrams, fmtKg, fmtKcal, fmtInt, energyOf } =
		useFormat();
	const { totals, targets, trackOnly } = view;
	const past = view.day < today;
	const kcalTarget = trackOnly ? null : targets.kcal;
	const proteinTarget = trackOnly ? null : targets.protein;
	const kLeft =
		kcalTarget === null
			? null
			: Math.round(energyOf(kcalTarget)) - Math.round(energyOf(totals.kcal));
	const pLeft =
		proteinTarget === null
			? null
			: Math.round(proteinTarget) - Math.round(totals.protein);
	const carbsFatUnknown = carbsFatUnknownCount(
		view.meals.flatMap((m) => m.entries),
	);
	// a past day with nothing logged: the card below says "Nothing logged"; the hero only says the
	// target of that day (and its weight), never a second "Not logged"
	if (past && view.entryCount === 0) {
		if (kcalTarget === null && !view.weight) return null;
		return (
			<section
				aria-label="Totals"
				className={cn(SURFACE, CARD_PAD, "flex flex-col gap-1")}
			>
				{kcalTarget !== null ? (
					<p className="amount text-body text-muted-foreground">
						Target {fmtEnergy(kcalTarget)}
						{NBSP}
						{energyUnit}
						{proteinTarget !== null
							? ` · ${fmtGrams(proteinTarget)} protein`
							: ""}
					</p>
				) : null}
				{view.weight ? (
					<p className="amount text-meta text-muted-foreground">
						Weight {fmtKg(view.weight.kg)}
					</p>
				) : null}
			</section>
		);
	}
	return (
		<section
			aria-label="Totals"
			className={cn(SURFACE, CARD_PAD, "flex flex-col gap-5")}
		>
			<div className="flex flex-col gap-1">
				{kLeft === null || past ? (
					<Figure
						label="Eaten"
						value={fmtEnergy(totals.kcal)}
						unit={energyUnit}
					/>
				) : kLeft >= 0 ? (
					<Figure
						label={view.isToday ? "Left today" : "Left"}
						value={fmtInt(kLeft)}
						unit={energyUnit}
					/>
				) : (
					// over target: neutral ink, never red
					<Figure
						label="Over target"
						value={fmtInt(-kLeft)}
						unit={energyUnit}
					/>
				)}
				{kcalTarget !== null ? (
					<p className="amount text-meta text-muted-foreground">
						{past
							? `Target ${fmtKcal(kcalTarget)}`
							: `${fmtEnergy(totals.kcal)} of ${fmtKcal(kcalTarget)} eaten`}
					</p>
				) : null}
			</div>
			<div className="flex flex-col gap-2">
				<div className="flex items-baseline justify-between gap-3">
					<p className="font-medium text-body">Protein</p>
					<p className="amount text-body">
						{fmtInt(totals.protein)}
						{proteinTarget !== null ? (
							<span className="text-muted-foreground">
								{" "}
								/ {fmtInt(proteinTarget)}
							</span>
						) : null}
						<span className="text-meta text-muted-foreground">{NBSP}g</span>
					</p>
				</div>
				{proteinTarget !== null ? (
					<>
						<PaceMeter
							value={totals.protein / proteinTarget}
							label={`Protein ${fmtInt(totals.protein)} of ${fmtInt(proteinTarget)} g`}
							size="hero"
						/>
						{pLeft !== null && pLeft <= 0 ? (
							<p className="flex items-center gap-1 text-meta text-positive">
								<CheckIcon
									className="size-3.5"
									strokeWidth={2.5}
									aria-hidden="true"
								/>
								Protein target reached
							</p>
						) : pLeft !== null && !past ? (
							<p className="amount text-meta text-muted-foreground">
								{fmtGrams(pLeft)} protein to go
							</p>
						) : null}
					</>
				) : null}
				{/* a quick add typed without protein counts as 0 g: say so, so the bar is read right */}
				{view.proteinUnknownCount > 0 ? (
					<p className="text-meta text-muted-foreground">
						{withoutProtein(view.proteinUnknownCount)}
					</p>
				) : null}
			</div>
			<dl className="flex flex-wrap gap-x-5 gap-y-1 text-meta">
				<div className="flex gap-1.5">
					<dt className="text-muted-foreground">Carbs</dt>
					<dd className="amount">{fmtGrams(totals.carbs)}</dd>
				</div>
				<div className="flex gap-1.5">
					<dt className="text-muted-foreground">Fat</dt>
					<dd className="amount">{fmtGrams(totals.fat)}</dd>
				</div>
				{view.weight ? (
					<div className="flex gap-1.5">
						<dt className="text-muted-foreground">Weight</dt>
						<dd className="amount">{fmtKg(view.weight.kg)}</dd>
					</div>
				) : null}
			</dl>
			{/* quick adds typed without carbs and fat count as 0 g in these two figures: say so */}
			{carbsFatUnknown > 0 ? (
				<p className="-mt-4 text-meta text-muted-foreground">
					{withoutCarbsFat(carbsFatUnknown)}
				</p>
			) : null}
		</section>
	);
}

/**
 * The totals folded to one line while a panel takes the right column (xl): what is left (or eaten),
 * and protein against its target.
 */
function TotalsLine({ view, today }: { view: DayView; today: Day }) {
	const { fmtKcal, fmtInt, energyOf, energyUnit } = useFormat();
	const { totals, targets, trackOnly } = view;
	const past = view.day < today;
	const kcalTarget = trackOnly ? null : targets.kcal;
	const proteinTarget = trackOnly ? null : targets.protein;
	const kLeft =
		kcalTarget === null
			? null
			: Math.round(energyOf(kcalTarget)) - Math.round(energyOf(totals.kcal));
	const kcal =
		kLeft === null || past
			? `${fmtKcal(totals.kcal)} eaten`
			: kLeft >= 0
				? `${fmtInt(kLeft)}${NBSP}${energyUnit} left`
				: `${fmtInt(-kLeft)}${NBSP}${energyUnit} over`;
	const protein = `${fmtInt(totals.protein)}${proteinTarget !== null ? ` / ${fmtInt(proteinTarget)}` : ""}${NBSP}g protein`;
	return (
		<section
			aria-label="Totals"
			className={cn(
				SURFACE,
				"flex shrink-0 items-baseline justify-between gap-3 px-5 py-3",
			)}
		>
			<p className="amount font-semibold text-body">{kcal}</p>
			<p className="amount text-meta text-muted-foreground">{protein}</p>
		</section>
	);
}

/** Desktop: the ways to add, beside the totals. */
function AddPanel({
	onAdd,
	buttonRef,
}: {
	onAdd: (meal?: Meal, start?: AddStart) => void;
	buttonRef?: React.Ref<HTMLButtonElement>;
}) {
	return (
		<section
			aria-label="Add"
			className={cn(SURFACE, CARD_PAD, "flex flex-col gap-3")}
		>
			<Button
				ref={buttonRef}
				size="lg"
				aria-keyshortcuts="N /"
				onClick={() => onAdd()}
			>
				<PlusIcon data-icon="inline-start" />
				Add food
			</Button>
			{/* the 21 rem column (1024 to 1279 px) has no room for the icons beside "Quick add" */}
			<div className="grid grid-cols-3 gap-2 max-xl:[&_svg]:hidden">
				<Button variant="outline" onClick={() => onAdd(undefined, "scan")}>
					<ScanBarcodeIcon data-icon="inline-start" />
					Scan
				</Button>
				<Button
					variant="outline"
					className="px-2"
					onClick={() => onAdd(undefined, "quick")}
				>
					<ZapIcon data-icon="inline-start" />
					Quick add
				</Button>
				<Button variant="outline" onClick={() => onAdd(undefined, "saved")}>
					<BookmarkIcon data-icon="inline-start" />
					Meals
				</Button>
			</div>
			<p className="flex flex-wrap items-center gap-x-1 gap-y-1 text-caption text-muted-foreground">
				Keys: <Kbd>N</Kbd> or <Kbd>/</Kbd> add ·
				<Kbd label="Left arrow">
					<ArrowLeftIcon className="size-3.5" strokeWidth={2.25} />
				</Kbd>
				<Kbd label="Right arrow">
					<ArrowRightIcon className="size-3.5" strokeWidth={2.25} />
				</Kbd>
				day
			</p>
		</section>
	);
}

function Kbd({
	children,
	label,
}: {
	children: React.ReactNode;
	/** said instead of a glyph that has no text */
	label?: string;
}) {
	return (
		<kbd
			aria-label={label}
			className="inline-grid h-5 min-w-5 place-items-center rounded-md bg-muted px-1 font-medium font-sans text-caption text-foreground"
		>
			{children}
		</kbd>
	);
}

function EmptyDay({
	isToday,
	readOnly,
	canCopy,
	onCopy,
	onAdd,
}: {
	isToday: boolean;
	/** over a year back: nothing to add or copy */
	readOnly: boolean;
	canCopy: boolean;
	onCopy: () => void;
	onAdd: () => void;
}) {
	return (
		<section
			aria-label="Nothing logged"
			className={cn(SURFACE, CARD_PAD, "flex flex-col gap-3")}
		>
			<div className="flex flex-col gap-0.5">
				<h2 className="font-semibold text-body">
					{isToday ? "Nothing logged yet today" : "Nothing logged"}
				</h2>
				{readOnly ? null : (
					<p className="text-meta text-muted-foreground">
						{canCopy
							? "Same as yesterday? Copy it, then adjust a line."
							: "Add what you ate, or leave the day empty."}
					</p>
				)}
			</div>
			<div className={cn("flex gap-2", readOnly && "hidden")}>
				{canCopy ? (
					<Button size="lg" className="flex-1" onClick={onCopy}>
						<CopyIcon data-icon="inline-start" />
						Copy yesterday
					</Button>
				) : null}
				<Button
					size="lg"
					variant="outline"
					className={canCopy ? "flex-1" : "self-start"}
					onClick={onAdd}
				>
					<PlusIcon data-icon="inline-start" />
					Add food
				</Button>
			</div>
		</section>
	);
}

function MealCard({
	block,
	readOnly,
	editing,
	copyable,
	hasMenu,
	onAdd,
	onCopy,
	onMenu,
	onOpen,
	onDelete,
}: {
	block: MealBlock;
	/** over a year back: no +, rows that open nothing */
	readOnly: boolean;
	/** the line open in the desktop editor (marked in the list) */
	editing: string | null;
	copyable: boolean;
	/** an empty meal with nothing to copy has no menu: ⋯ would open a dead end */
	hasMenu: boolean;
	onAdd: () => void;
	onCopy: () => void;
	onMenu: () => void;
	onOpen: (e: Entry) => void;
	onDelete: (e: Entry) => void;
}) {
	const format = useFormat();
	const empty = block.entries.length === 0;
	return (
		<section
			aria-label={block.label}
			className={cn(SURFACE, "overflow-hidden")}
		>
			<div
				className={cn(
					"flex items-center gap-2 py-2",
					CARD_PAD_X,
					"pr-2 sm:pr-3",
				)}
			>
				<div className="flex min-w-0 flex-1 flex-col">
					<h2 className="font-semibold text-body tracking-tight">
						{block.label}
					</h2>
					{empty ? null : (
						<p className="amount text-meta text-muted-foreground">
							{macroLine(format, block.totals)}
						</p>
					)}
				</div>
				{hasMenu ? (
					<ButtonBase
						type="button"
						aria-label={`${block.label} menu`}
						onClick={onMenu}
						className={cn(headerButton, "text-muted-foreground")}
					>
						<EllipsisIcon aria-hidden="true" />
					</ButtonBase>
				) : null}
				{readOnly ? null : (
					<ButtonBase
						type="button"
						aria-label={`Add to ${block.label}`}
						onClick={onAdd}
						className={cn(
							headerButton,
							"text-primary dark:text-primary-strong",
						)}
					>
						<PlusIcon strokeWidth={2.25} aria-hidden="true" />
					</ButtonBase>
				)}
			</div>
			{empty ? (
				copyable ? (
					<div className={cn("pb-2", CARD_PAD_X)}>
						<Button
							variant="quiet"
							size="sm"
							className="-ml-2.5 pointer-coarse:-ml-3.5"
							onClick={onCopy}
						>
							Copy yesterday’s {block.label.toLowerCase()}
						</Button>
					</div>
				) : null
			) : (
				<RowList inset={16} insetSm={20} className="pb-1">
					{orderEntries(block.entries).map((e) => (
						<EntryRow
							key={e.id}
							entry={e}
							readOnly={readOnly}
							selected={editing === e.id}
							onOpen={() => onOpen(e)}
							onDelete={() => onDelete(e)}
						/>
					))}
				</RowList>
			)}
		</section>
	);
}
