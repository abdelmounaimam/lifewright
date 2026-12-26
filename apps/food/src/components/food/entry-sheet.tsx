// A logged line, opened from Today: its quantity and unit, its meal and day, the figures live; Save
// once something changed (the toast says what changed and offers Undo). Delete is a quiet red button
// at the end (the toast offers Undo). A quick add edits its name and figures instead. The line keeps
// the values it was logged with: changing the quantity scales them, it never reads the food again
// (history never moves when a food is corrected).

import { Button } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { useEffect, useId, useMemo, useState } from "react";

import {
	fieldClass,
	NativeSelect,
	NumberInput,
	numberChars,
} from "#/components/kit/form";
import { InlinePanel } from "#/components/kit/inline-panel";
import {
	FormField,
	ResponsiveSheet,
	SheetActions,
} from "#/components/kit/sheet";
import { Figure, Well } from "#/components/kit/ui";
import type { Day, Entry, Meal, QuantityUnit, Serving } from "#/food/contract";
import { NBSP, scaleNutrients } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { useFood, useLoad, useOffline, useWrite } from "./actions";
import {
	DaySelect,
	dayName,
	MacroColumns,
	MEAL_LABEL,
	MealPicker,
	mealWord,
	StateChip,
} from "./bits";
import {
	brandAfter,
	editToast,
	quickUnknown,
	restoreEntry,
	sourceLine,
	undoEdit,
	unitOptionLabel,
} from "./ops";
import { SheetFooter } from "./sheet-footer";

export function EntrySheet({
	entry,
	onClose,
	today,
	inline = false,
}: {
	entry: Entry | null;
	onClose: () => void;
	today: Day;
	/** Today's right column from 1280 px: a panel in the page, like the add flow (not modal) */
	inline?: boolean;
}) {
	const format = useFormat();
	// the last entry stays while the sheet slides out
	const [shown, setShown] = useState<Entry | null>(entry);
	useEffect(() => {
		if (entry) setShown(entry);
	}, [entry]);
	const [dirty, setDirty] = useState(false);
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	// the source line says "in your foods" like the add sheet's (one formatter, FoodsView.mine)
	const svc = useFood();
	const foods = useLoad(shown?.foodId ? "foods" : null, () => svc.foods());
	const mine = Boolean(
		shown?.foodId && foods.data?.mine.some((h) => h.id === shown.foodId),
	);
	const Frame = inline ? InlinePanel : ResponsiveSheet;
	return (
		<Frame
			open={entry !== null}
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			title={shown?.name ?? ""}
			description={
				shown
					? `${MEAL_LABEL[shown.meal]} · ${dayName(format, shown.day, today)} · ${sourceLine(shown.source, mine)}`
					: undefined
			}
			dirty={dirty}
			footer={<div ref={setFooter} />}
		>
			{shown ? (
				<EntryForm
					key={shown.id}
					entry={shown}
					today={today}
					footer={footer}
					onDirty={setDirty}
					onDone={() => {
						setDirty(false);
						onClose();
					}}
				/>
			) : null}
		</Frame>
	);
}

function EntryForm({
	entry,
	today,
	footer,
	onDirty,
	onDone,
}: {
	entry: Entry;
	today: Day;
	footer: HTMLElement | null;
	onDirty: (d: boolean) => void;
	onDone: () => void;
}) {
	const format = useFormat();
	const { energyOf, energyUnit, fmtAmount, fmtEnergy, kcalFrom, parseDecimal } =
		format;
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const quick = entry.foodId === null;
	// the food's portions, for the unit select (a deleted food leaves the base unit and the line's own)
	const food = useLoad(quick ? null : `food:${entry.foodId}`, () =>
		svc.food(entry.foodId as string),
	);
	const base: "g" | "ml" = entry.basis === "100ml" ? "ml" : "g";
	const servings: Serving[] = useMemo(() => {
		const list = [...(food.data?.food.servings ?? [])];
		if (
			entry.unit === "serving" &&
			entry.servingId &&
			!list.some((s) => s.id === entry.servingId) &&
			entry.amount
		)
			list.push({
				id: entry.servingId,
				label: entry.servingLabel ?? "1 portion",
				amount: entry.amount / entry.quantity,
			});
		return list;
	}, [food.data, entry]);

	const [qty, setQty] = useState(fmtAmount(entry.quantity));
	const [unit, setUnit] = useState(
		entry.unit === "serving" ? `serving:${entry.servingId}` : entry.unit,
	);
	const [meal, setMeal] = useState<Meal>(entry.meal);
	const [day, setDay] = useState<Day>(entry.day);
	// quick add fields
	const [name, setName] = useState(entry.name);
	// a macro never given starts empty ("Unknown"), never a 0 they did not type
	const [start] = useState(() => {
		const unknown = quickUnknown(entry);
		const g = (k: "protein" | "carbs" | "fat") =>
			unknown[k] ? "" : fmtAmount(Math.round(entry.nutrients[k] * 10) / 10);
		return {
			kcal: fmtAmount(Math.round(energyOf(entry.nutrients.kcal))),
			protein: g("protein"),
			carbs: g("carbs"),
			fat: g("fat"),
		};
	});
	const [kcal, setKcal] = useState(start.kcal);
	const [protein, setProtein] = useState(start.protein);
	const [carbs, setCarbs] = useState(start.carbs);
	const [fat, setFat] = useState(start.fat);

	const q = parseDecimal(qty);
	const u: { unit: QuantityUnit; servingId: string | null } = unit.startsWith(
		"serving:",
	)
		? { unit: "serving", servingId: unit.slice(8) }
		: { unit: unit as QuantityUnit, servingId: null };
	const amount =
		q === null
			? null
			: u.unit === "serving"
				? (servings.find((s) => s.id === u.servingId)?.amount ?? 0) * q
				: q;
	const live =
		!quick && amount && entry.amount
			? scaleNutrients(entry.nutrients, amount / entry.amount)
			: entry.nutrients;

	const changed = quick
		? name !== entry.name ||
			kcal !== start.kcal ||
			protein !== start.protein ||
			carbs !== start.carbs ||
			fat !== start.fat
		: q !== entry.quantity ||
			unit !==
				(entry.unit === "serving" ? `serving:${entry.servingId}` : entry.unit);
	const dirty = changed || meal !== entry.meal || day !== entry.day;
	useEffect(() => onDirty(dirty), [dirty, onDirty]);
	const valid = quick
		? (parseDecimal(kcal) ?? 0) > 0
		: q !== null && q > 0 && amount !== null && amount > 0;

	const save = async () => {
		if (!valid) return;
		const opt = (s: string) => (s.trim() ? parseDecimal(s) : null);
		const r = await run(
			() =>
				svc.updateEntry({
					id: entry.id,
					...(meal !== entry.meal ? { meal } : {}),
					...(day !== entry.day ? { day } : {}),
					...(quick
						? {
								name: name.trim() || "Quick add",
								kcal:
									kcal === start.kcal
										? entry.nutrients.kcal
										: kcalFrom(parseDecimal(kcal) ?? 0),
								protein: opt(protein),
								carbs: opt(carbs),
								fat: opt(fat),
							}
						: changed
							? { quantity: q as number, unit: u.unit, servingId: u.servingId }
							: {}),
				}),
			{
				// what changed, with Undo putting the old values back
				success: (e) => {
					const where = dayName(format, e.day, today);
					const moved =
						e.day !== entry.day
							? `Moved to ${/^(Today|Yesterday|Tomorrow)$/.test(where) ? where.toLowerCase() : where}`
							: e.meal !== entry.meal
								? `Moved to ${mealWord(e.meal)}`
								: null;
					return editToast(format, entry, e, moved);
				},
				undo: (e) => undoEdit(svc, entry, e),
				undone: "Change undone",
			},
		);
		if (r) onDone();
	};
	const remove = async () => {
		// the sheet closes either way: a failure says so in its toast
		onDone();
		await run(() => svc.deleteEntry(entry.id), {
			success: `Deleted ${entry.name}`,
			undo: () => restoreEntry(svc, entry),
			undone: "Entry restored",
		});
	};

	return (
		<div className="flex flex-col gap-5">
			{quick ? (
				<div className="flex flex-col gap-3">
					<FormField label="Name" htmlFor={`${id}-name`}>
						<InputBase
							id={`${id}-name`}
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={80}
							className={fieldClass}
						/>
					</FormField>
					<FormField label="Energy" htmlFor={`${id}-kcal`}>
						<NumberInput
							id={`${id}-kcal`}
							value={kcal}
							onChange={setKcal}
							unit={energyUnit}
							large
						/>
					</FormField>
					<div className="grid grid-cols-3 gap-2">
						<FormField label="Protein" htmlFor={`${id}-p`}>
							<NumberInput
								id={`${id}-p`}
								value={protein}
								onChange={setProtein}
								unit="g"
								placeholder="Unknown"
							/>
						</FormField>
						<FormField label="Carbs" htmlFor={`${id}-c`}>
							<NumberInput
								id={`${id}-c`}
								value={carbs}
								onChange={setCarbs}
								unit="g"
								placeholder="Unknown"
							/>
						</FormField>
						<FormField label="Fat" htmlFor={`${id}-f`}>
							<NumberInput
								id={`${id}-f`}
								value={fat}
								onChange={setFat}
								unit="g"
								placeholder="Unknown"
							/>
						</FormField>
					</div>
				</div>
			) : (
				<div className="flex flex-col gap-3">
					<div className="flex items-center gap-2">
						<StateChip state={entry.state} />
						{brandAfter(entry.name, entry.brand) ? (
							<span className="text-meta text-muted-foreground">
								{entry.brand}
							</span>
						) : null}
					</div>
					<div className="flex items-stretch gap-2">
						<label htmlFor={`${id}-q`} className="sr-only">
							Quantity
						</label>
						<InputBase
							id={`${id}-q`}
							type="text"
							inputMode="decimal"
							autoComplete="off"
							enterKeyHint="done"
							value={qty}
							onChange={(e) => setQty(numberChars(e.target.value))}
							onFocus={(e) => {
								const el = e.currentTarget;
								requestAnimationFrame(() => el.select());
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter" && dirty) void save();
							}}
							aria-invalid={!valid || undefined}
							className="amount h-14 min-w-0 flex-1 rounded-2xl border border-input bg-card px-4 font-semibold text-figure outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-negative dark:bg-input/30"
						/>
						<NativeSelect
							aria-label="Unit"
							value={unit}
							onChange={(next) => {
								if (next.startsWith("serving:")) setQty("1");
								else if (amount)
									setQty(fmtAmount(Math.round(amount * 10) / 10));
								setUnit(next);
							}}
							large
							className="w-[10.75rem] shrink-0"
						>
							<option value={base}>{base}</option>
							{servings.map((s) => (
								<option key={s.id} value={`serving:${s.id}`}>
									{unitOptionLabel(format, s, base)}
								</option>
							))}
						</NativeSelect>
					</div>
					<Well className="flex flex-col gap-3">
						<Figure
							value={valid ? fmtEnergy(live.kcal) : "—"}
							tone={valid ? undefined : "muted"}
							unit={energyUnit}
							suffix={
								u.unit === "serving" && amount
									? `${fmtAmount(Math.round(amount))}${NBSP}${base}`
									: undefined
							}
						/>
						<MacroColumns n={live} />
					</Well>
				</div>
			)}
			<div className="flex flex-col gap-2">
				<MealPicker value={meal} onChange={setMeal} name="entry-meal" />
				<DaySelect value={day} onChange={setDay} today={today} />
			</div>
			<div>
				<Button
					variant="quiet"
					size="sm"
					disabled={busy || offline}
					data-agent-confirm="Deletes this entry from the log"
					className="-ml-2.5 text-destructive hover:bg-destructive/8 active:bg-destructive/10 pointer-coarse:-ml-3.5 dark:text-destructive"
					onClick={() => void remove()}
				>
					Delete entry
				</Button>
			</div>
			<SheetFooter el={footer}>
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							disabled={!dirty || !valid || busy || offline}
							onClick={() => void save()}
						>
							{offline ? "Offline" : "Save"}
						</Button>
					}
				/>
			</SheetFooter>
		</div>
	);
}
