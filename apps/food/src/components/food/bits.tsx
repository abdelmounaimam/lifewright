// Small pieces shared by the food screens: the state chip (raw, cooked...), day names, the meal
// and day pickers, the one line of a food's nutrients, and the sizes every number uses.

import { addDays } from "@lifewright/app/dates";
import { Segmented } from "@lifewright/ui/segmented";
import { SelectField } from "@lifewright/ui/select-field";
import { cn } from "@lifewright/ui/utils";
import { useState } from "react";

import {
	type Day,
	type FoodState,
	MEALS,
	type Meal,
	type Nutrients,
} from "#/food/contract";
import { type FoodFormat, diaryDay, suggestMeal } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { logDays } from "./ops";

export { sourceWord } from "./ops";

export const MEAL_LABEL: Record<Meal, string> = Object.fromEntries(
	MEALS.map((m) => [m.id, m.label]),
) as Record<Meal, string>;

/** The meal inside a sentence: "Copied yesterday’s lunch", "Moved 4 items to lunch". Labels that
 * start a phrase or name a control keep MEAL_LABEL ("Lunch", "Add to Lunch"). */
export const mealWord = (m: Meal) => MEAL_LABEL[m].toLowerCase();

/** What a new entry proposes right now: the meal by the clock where they are, the day of the diary
 * (it lasts until 04:00). */
export function suggestion(
	timeZone: string,
	now = new Date(),
): { day: Day; meal: Meal } {
	return { day: diaryDay(now, timeZone), meal: suggestMeal(now, timeZone) };
}

const STATE_LABEL: Record<NonNullable<FoodState>, string> = {
	raw: "raw",
	dry: "dry",
	cooked: "cooked",
	frozen: "frozen",
	drained: "drained",
};

/**
 * The preparation state of a food, always visible. A neutral
 * filled chip, never a status colour; cooked gets the ink so it stands out when they weigh raw.
 */
export function StateChip({
	state,
	className,
}: {
	state: FoodState;
	className?: string;
}) {
	if (!state) return null;
	return (
		<span
			className={cn(
				"inline-flex h-5 shrink-0 items-center rounded-full px-1.5 font-medium text-caption",
				state === "cooked"
					? "bg-foreground/10 text-foreground"
					: "bg-foreground/6 text-muted-foreground",
				className,
			)}
		>
			{STATE_LABEL[state]}
		</span>
	);
}

/** "Today", "Yesterday", "Tomorrow", else "Thu 19 Nov". */
export function dayName(
	{ fmtWeekday }: FoodFormat,
	day: Day,
	today: Day,
	long = false,
): string {
	if (day === today) return "Today";
	if (day === addDays(today, -1)) return "Yesterday";
	if (day === addDays(today, 1)) return "Tomorrow";
	return fmtWeekday(day, long);
}

/** The first day of the week holding `day`; a week starts on `startsOn` (0 Sunday, 1 Monday). */
export function weekStart(day: Day, startsOn = 1): Day {
	const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
	return addDays(day, -((weekday - startsOn + 7) % 7));
}

/** "120 kcal · 24 g protein": the line of a food or a list total. */
export function macroLine(
	{ fmtKcal, fmtGrams }: FoodFormat,
	n: Pick<Nutrients, "kcal" | "protein">,
): string {
	return `${fmtKcal(n.kcal)} · ${fmtGrams(n.protein)} protein`;
}

/** The four meals as a segmented control, short enough for 360 px. */
export function MealPicker({
	value,
	onChange,
	name = "meal",
	className,
}: {
	value: Meal;
	onChange: (m: Meal) => void;
	name?: string;
	className?: string;
}) {
	return (
		<Segmented
			name={name}
			label="Meal"
			size="sm"
			value={value}
			onChange={onChange}
			className={className}
			options={MEALS.map((m) => ({ value: m.id, label: m.label }))}
		/>
	);
}

/** The day select of the add, edit and move sheets: one list everywhere (ops logDays), "Tomorrow",
 * "Today", "Yesterday", then weekday and date. */
export function DaySelect({
	value,
	onChange,
	today,
	id,
	className,
}: {
	value: Day;
	onChange: (d: Day) => void;
	today: Day;
	/** with a visible label (FormField): the select's id, and no aria-label of its own */
	id?: string;
	className?: string;
}) {
	const format = useFormat();
	return (
		<SelectField
			id={id}
			aria-label={id ? undefined : "Day"}
			value={value}
			onChange={onChange}
			className={className}
			options={logDays(today, value).map((d) => ({
				value: d,
				label: dayName(format, d, today, true),
			}))}
		/>
	);
}

/** Macros of a quantity, live, as three small columns under the kcal: "P 24 g · C 0 g · F 3 g". */
export function MacroColumns({
	n,
	className,
}: {
	n: Pick<Nutrients, "protein" | "carbs" | "fat">;
	className?: string;
}) {
	const { fmtGrams } = useFormat();
	const cols: [string, number][] = [
		["Protein", n.protein],
		["Carbs", n.carbs],
		["Fat", n.fat],
	];
	return (
		<dl className={cn("grid grid-cols-3 gap-2", className)}>
			{cols.map(([label, g]) => (
				<div key={label} className="flex flex-col gap-0.5">
					<dt className="text-caption text-muted-foreground">{label}</dt>
					<dd className="amount font-medium text-body">
						{fmtGrams(g, { precise: true })}
					</dd>
				</div>
			))}
		</dl>
	);
}

/** A small square photo of a packaged product, or nothing. Never proxied (contract). */
export function FoodImage({
	url,
	className,
}: {
	url: string | null;
	className?: string;
}) {
	// a picture that fails to load (gone from Open Food Facts, offline) leaves no grey box behind
	const [failed, setFailed] = useState<string | null>(null);
	if (!url || failed === url) return null;
	return (
		<img
			src={url}
			alt=""
			loading="lazy"
			referrerPolicy="no-referrer"
			onError={() => setFailed(url)}
			// an error that fired before hydration never reaches onError: read it from the element
			ref={(el) => {
				if (el?.complete && el.naturalWidth === 0) setFailed(url);
			}}
			className={cn(
				"size-16 shrink-0 rounded-xl bg-muted object-contain",
				className,
			)}
		/>
	);
}
