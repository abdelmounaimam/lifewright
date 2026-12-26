// The menus of Today, as small sheets: a meal's (Save as meal, Copy to today, Copy to another day,
// Move to…, and Clear meal at the end; an empty meal: Copy yesterday's, Add food) and the day's (Mark
// day complete, Copy day to…, Log weight, and Clear day… at the end). A choice that needs a value
// swaps the content in place ("‹ Lunch"), like every sheet of the app. Enter (or the keyboard's
// Go/Done) submits each form. Clear and move have Undo in their toast; a day never goes past tomorrow
// (the server refuses it), and a future day has no completeness switch or weight.

import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { SwitchControl } from "@lifewright/ui/switch";
import {
	ArrowRightLeftIcon,
	BookmarkPlusIcon,
	CalendarCheckIcon,
	CalendarIcon,
	ChevronRightIcon,
	CopyIcon,
	type LucideIcon,
	PlusIcon,
	ScaleIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import { fieldClass, NumberInput } from "#/components/kit/form";
import {
	FormField,
	ResponsiveSheet,
	SheetActions,
} from "#/components/kit/sheet";
import { GlyphTile, RowList } from "#/components/kit/ui";
import {
	firstLogDay,
	lastLogDay,
	weightHintText,
	weightInRange,
} from "#/food/bounds";
import type { Day, DayView, Meal, MealBlock } from "#/food/contract";
import { addDays } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { useFood, useLoad, useOffline, useWrite } from "./actions";
import { DaySelect, dayName, MEAL_LABEL, MealPicker, mealWord } from "./bits";
import {
	clearEntries,
	copyMeals,
	moveTarget,
	plural,
	removeEntries,
	unclearEntries,
	unmoveEntries,
} from "./ops";
import { HiddenSubmit, SheetFooter } from "./sheet-footer";
import { weightHint, weightJump } from "./weight-check";
import { WeightHint } from "./weight-hint";

function ActionRow({
	icon,
	label,
	detail,
	onClick,
	more = false,
	disabled,
}: {
	icon: LucideIcon;
	label: string;
	detail?: string;
	onClick: () => void;
	/** opens a next step in the sheet: a chevron */
	more?: boolean;
	disabled?: boolean;
}) {
	return (
		<li>
			<ButtonBase
				type="button"
				onClick={onClick}
				disabled={disabled}
				className="pressable flex min-h-14 w-full items-center gap-3 px-5 py-2.5 text-left outline-none focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 lg:px-6"
			>
				<GlyphTile icon={icon} />
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="text-body">{label}</span>
					{detail ? (
						<span className="text-meta text-muted-foreground">{detail}</span>
					) : null}
				</span>
				{more ? (
					<ChevronRightIcon
						className="size-4 shrink-0 text-subtle-foreground"
						aria-hidden="true"
					/>
				) : null}
			</ButtonBase>
		</li>
	);
}

/** A native date field (the phone's own picker) for a copy, which may go anywhere in the diary:
 * from `min` (a year back) to `max` (tomorrow). A move uses the short day select instead. */
function DateField({
	id,
	value,
	onChange,
	label,
	min,
	max,
}: {
	id: string;
	value: Day;
	onChange: (d: Day) => void;
	label: string;
	min: Day;
	max: Day;
}) {
	return (
		<FormField
			label={label}
			htmlFor={id}
			error={
				value > max
					? "Pick a day up to tomorrow."
					: value < min
						? "Pick a day within the last year."
						: undefined
			}
		>
			<InputBase
				id={id}
				type="date"
				value={value}
				min={min}
				max={max}
				onChange={(e) => e.target.value && onChange(e.target.value)}
				className={fieldClass}
			/>
		</FormField>
	);
}

/** The quiet red action at the end of a menu (Clear meal, Clear day…). */
function DestructiveAction({
	label,
	onClick,
	disabled,
	confirm,
}: {
	label: string;
	onClick: () => void;
	disabled?: boolean;
	/** what it does, for an agent to confirm first (absent when it only opens a confirm step) */
	confirm?: string;
}) {
	return (
		<div className="pt-2">
			<Button
				variant="quiet"
				size="sm"
				disabled={disabled}
				data-agent-confirm={confirm}
				className="-ml-2.5 text-destructive hover:bg-destructive/8 active:bg-destructive/10 pointer-coarse:-ml-3.5 dark:text-destructive"
				onClick={onClick}
			>
				{label}
			</Button>
		</div>
	);
}

// ------------------------------------------------------------------ a meal's menu

export function MealMenuSheet({
	block,
	day,
	today,
	onClose,
	copyable = false,
	onCopyYesterday,
	onAdd,
}: {
	block: MealBlock | null;
	day: Day;
	today: Day;
	onClose: () => void;
	/** the same meal was logged the day before: an empty meal offers to copy it */
	copyable?: boolean;
	onCopyYesterday?: () => void;
	/** opens the add sheet on this meal */
	onAdd?: () => void;
}) {
	const format = useFormat();
	const { fmtLongDay } = format;
	const [shown, setShown] = useState<MealBlock | null>(block);
	const [step, setStep] = useState<"menu" | "save" | "copy" | "move">("menu");
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	useEffect(() => {
		if (block) {
			setShown(block);
			setStep("menu");
		}
	}, [block]);
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const [name, setName] = useState("");
	const [defaultMeal, setDefaultMeal] = useState<Meal>("breakfast");
	const [toDay, setToDay] = useState<Day>(today);
	const [toMeal, setToMeal] = useState<Meal>("breakfast");
	const b = shown;
	if (!b)
		return (
			<ResponsiveSheet open={false} onOpenChange={() => {}} title="">
				{null}
			</ResponsiveSheet>
		);
	const foodItems = b.entries.filter((e) => e.foodId !== null);
	const label = MEAL_LABEL[b.meal];
	const last = lastLogDay(today);
	const first = firstLogDay(today);

	const clearMeal = async () => {
		const from = b.meal;
		onClose();
		await run(() => clearEntries(svc, day, from), {
			success: (ids) =>
				`Cleared ${mealWord(from)}: ${plural(ids.length, "item")}`,
			undo: (ids) => unclearEntries(svc, ids),
			undone: `${label} restored`,
		});
	};

	const moveTo = async (target: Day, meal: Meal) => {
		const from = b.meal;
		onClose();
		await run(
			() =>
				svc.moveMeal({
					day,
					from,
					to: meal,
					toDay: target === day ? undefined : target,
				}),
			{
				success: (r) =>
					`Moved ${plural(r.length, "item")} to ${mealWord(meal)}${target === day ? "" : `, ${dayName(format, target, today).toLowerCase()}`}`,
				undo: (r) => unmoveEntries(svc, r, day, from),
				undone: "Move undone",
			},
		);
	};

	const copyTo = (target: Day, meal: Meal) =>
		run(
			() =>
				svc.copyMeal({
					fromDay: day,
					fromMeal: b.meal,
					toDay: target,
					toMeal: meal,
				}),
			{
				success: (r) =>
					`Copied ${plural(r.length, "item")} to ${mealWord(meal)}, ${dayName(format, target, today).toLowerCase()}`,
				undo: (r) => removeEntries(svc, r),
				undone: "Copy undone",
			},
		);

	const saveMeal = async () => {
		if (!name.trim() || busy || offline) return;
		const r = await run(
			() =>
				svc.saveMeal({
					name: name.trim(),
					defaultMeal,
					items: foodItems.map((e) => ({
						foodId: e.foodId as string,
						quantity: e.quantity,
						unit: e.unit,
						servingId: e.servingId,
					})),
				}),
			{ success: (m) => `Saved ${m.name}` },
		);
		if (r) onClose();
	};

	const title =
		step === "save"
			? "Save as meal"
			: step === "copy"
				? "Copy to another day"
				: step === "move"
					? "Move to…"
					: label;
	return (
		<ResponsiveSheet
			open={block !== null}
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			title={title}
			description={step === "menu" ? fmtLongDay(day) : undefined}
			onBack={step === "menu" ? undefined : () => setStep("menu")}
			backLabel={label}
			bodyKey={step}
			dirty={step === "save" && name.trim() !== ""}
			footer={step === "menu" ? undefined : <div ref={setFooter} />}
		>
			{step === "menu" ? (
				<div className="flex flex-col">
					<RowList inset={68} className="-mx-5 lg:-mx-6">
						{foodItems.length > 0 ? (
							<ActionRow
								icon={BookmarkPlusIcon}
								label="Save as meal"
								detail={
									b.entries.length > foodItems.length
										? `${plural(foodItems.length, "item")} (quick adds stay out)`
										: `${plural(foodItems.length, "item")}, logged in one tap next time`
								}
								more
								onClick={() => {
									setName("");
									setDefaultMeal(b.meal);
									setStep("save");
								}}
							/>
						) : null}
						{day !== today && b.entries.length > 0 ? (
							<ActionRow
								icon={CopyIcon}
								label="Copy to today"
								detail={`Into today’s ${label.toLowerCase()}`}
								disabled={busy || offline}
								onClick={async () => {
									onClose();
									await copyTo(today, b.meal);
								}}
							/>
						) : null}
						{b.entries.length > 0 ? (
							<ActionRow
								icon={CalendarIcon}
								label="Copy to another day"
								more
								onClick={() => {
									setToDay(day === today ? addDays(today, 1) : today);
									setToMeal(b.meal);
									setStep("copy");
								}}
							/>
						) : null}
						{b.entries.length > 0 ? (
							<ActionRow
								icon={ArrowRightLeftIcon}
								label="Move to…"
								detail="Another meal or day"
								more
								onClick={() => {
									// the next meal, or tomorrow's dinner from dinner
									const t = moveTarget(b.meal, day, today);
									setToDay(t.day);
									setToMeal(t.meal);
									setStep("move");
								}}
							/>
						) : (
							<>
								{/* an empty meal: what can fill it (Today hides ⋯ when neither applies) */}
								{copyable && onCopyYesterday ? (
									<ActionRow
										icon={CopyIcon}
										label={`Copy yesterday’s ${label.toLowerCase()}`}
										disabled={busy || offline}
										onClick={() => {
											onClose();
											onCopyYesterday();
										}}
									/>
								) : null}
								{onAdd ? (
									<ActionRow
										icon={PlusIcon}
										label="Add food"
										onClick={() => {
											onClose();
											onAdd();
										}}
									/>
								) : null}
							</>
						)}
					</RowList>
					{b.entries.length > 0 ? (
						<DestructiveAction
							label="Clear meal"
							confirm="Deletes every item of this meal"
							disabled={busy || offline}
							onClick={() => void clearMeal()}
						/>
					) : null}
				</div>
			) : step === "save" ? (
				<form
					className="flex flex-col gap-4"
					onSubmit={(e) => {
						e.preventDefault();
						void saveMeal();
					}}
				>
					<FormField
						label="Name"
						htmlFor={`${id}-name`}
						hint={
							b.entries.length > foodItems.length
								? "Quick adds stay out: a saved meal holds foods."
								: undefined
						}
					>
						<InputBase
							id={`${id}-name`}
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="Creamy chicken rice"
							maxLength={60}
							data-autofocus
							className={fieldClass}
						/>
					</FormField>
					<div className="flex flex-col gap-1.5">
						<p className="font-medium text-body">Usually eaten at</p>
						<MealPicker
							value={defaultMeal}
							onChange={setDefaultMeal}
							name="save-default"
						/>
					</div>
					<HiddenSubmit />
					<SheetFooter el={footer}>
						<Button
							size="lg"
							className="h-11 w-full"
							disabled={!name.trim() || busy || offline}
							onClick={() => void saveMeal()}
						>
							Save meal
						</Button>
					</SheetFooter>
				</form>
			) : (
				<div className="flex flex-col gap-4">
					{step === "move" ? (
						// the same day list as the add and edit sheets: a move is a short hop
						<FormField label="Day" htmlFor={`${id}-day`}>
							<DaySelect
								id={`${id}-day`}
								value={toDay}
								onChange={setToDay}
								today={today}
							/>
						</FormField>
					) : (
						<DateField
							id={`${id}-day`}
							label="Day"
							value={toDay}
							onChange={setToDay}
							min={first}
							max={last}
						/>
					)}
					<div className="flex flex-col gap-1.5">
						<p className="font-medium text-body">Meal</p>
						<MealPicker
							value={toMeal}
							onChange={setToMeal}
							name={step === "move" ? "move-meal" : "copy-meal"}
						/>
					</div>
					<SheetFooter el={footer}>
						<Button
							size="lg"
							className="h-11 w-full"
							disabled={
								busy ||
								offline ||
								toDay > last ||
								toDay < first ||
								(toDay === day && toMeal === b.meal)
							}
							onClick={() =>
								void (step === "move"
									? moveTo(toDay, toMeal)
									: (async () => {
											onClose();
											await copyTo(toDay, toMeal);
										})())
							}
						>
							{step === "move" ? "Move" : "Copy"}{" "}
							{plural(b.entries.length, "item")}
						</Button>
					</SheetFooter>
				</div>
			)}
		</ResponsiveSheet>
	);
}

// ------------------------------------------------------------------ the day's menu

export function DayMenuSheet({
	open,
	onClose,
	view,
	today,
}: {
	open: boolean;
	onClose: () => void;
	view: DayView;
	today: Day;
}) {
	const format = useFormat();
	const { parseDecimal, fmtKg, fmtLongDay, kgFrom, weightField, weightUnit } =
		format;
	const [step, setStep] = useState<"menu" | "copy" | "weight" | "clear">(
		"menu",
	);
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const [toDay, setToDay] = useState<Day>(today);
	const [kg, setKgState] = useState("");
	/** the question about a value far from the trend, once asked (Save anyway / Fix), as on Progress */
	const [jump, setJump] = useState<string | null>(null);
	/** the weight field lost focus since the last keystroke: only then does it say why Save is off */
	const [kgLeft, setKgLeft] = useState(false);
	const setKg = (v: string) => {
		setKgState(v);
		setKgLeft(false);
		setJump(null);
	};
	useEffect(() => {
		if (open) setStep("menu");
	}, [open]);
	// the trend the typo guard compares to, read when the weight step opens
	const ref = useLoad(
		open && step === "weight" ? `weight-ref:${view.day}` : null,
		() => svc.progress({ days: 28, to: view.day }),
	);
	const name = dayName(format, view.day, today);
	const filled = view.meals
		.filter((m) => m.entries.length > 0)
		.map((m) => m.meal);
	/** what they typed, in the unit they weigh themselves in */
	const typed = parseDecimal(kg);
	const kgValue = typed === null ? null : kgFrom(typed);
	const kgValid = kgValue !== null && weightInRange(kgValue);
	// nothing to save while the field still shows the day's weigh-in
	const kgChanged =
		typed !== null &&
		(!view.weight || typed !== parseDecimal(weightField(view.weight.kg)));
	// a past day complete by its own logs counts by itself: on, and locked (nothing to mark). Today never
	// counts by itself (an unfinished day would pull averages down): the switch is their "done" mark,
	// the same rule as Progress and the week strip (DayView.countsInAverages)
	const autoComplete =
		!view.isToday && view.status === "complete" && !view.markedComplete;
	const completeLabel = view.isToday
		? "Count today in averages"
		: "Day complete";
	const completeDetail = view.isToday
		? view.countsInAverages
			? "Today counts in your averages"
			: view.status === "complete"
				? "Turn on once you’re done eating today"
				: "Turn on once the day is done, even a light day"
		: autoComplete
			? "On by itself: enough of the day is logged"
			: "Counts in your averages, even a light day";
	// a future day (tomorrow) has nothing to count or weigh yet: no switch, no weight
	const future = view.day > today;
	const last = lastLogDay(today);
	// one date: "Today" over its date; a plain day's name already is its date
	const relative = /^(Today|Yesterday|Tomorrow)$/.test(name);
	const clearDay = async () => {
		const n = name;
		onClose();
		await run(() => clearEntries(svc, view.day), {
			success: (ids) =>
				`Cleared ${n === "Today" || n === "Yesterday" || n === "Tomorrow" ? n.toLowerCase() : n}: ${plural(ids.length, "item")}`,
			undo: (ids) => unclearEntries(svc, ids),
			undone: "Day restored",
		});
	};
	const saveWeight = async () => {
		// Enter on a value that is not a weight: say why now, as leaving the field would
		if (kgValue !== null && !kgValid) setKgLeft(true);
		if (!kgValid || !kgValue || !kgChanged || busy || offline) return;
		// a value far from the trend is asked about once (a typo would skew the trend and the target check for weeks)
		const w = ref.data?.weight;
		const far = w ? weightJump(format, kgValue, w) : null;
		if (far && !jump) {
			setJump(far.message);
			return;
		}
		const r = await run(() => svc.logWeight({ day: view.day, kg: kgValue }), {
			success: (w) => `Weight ${fmtKg(w.kg)} saved`,
		});
		if (r) onClose();
	};

	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			title={
				step === "copy"
					? "Copy day to…"
					: step === "weight"
						? "Weight"
						: step === "clear"
							? `Clear ${relative ? name.toLowerCase() : name}?`
							: relative
								? name
								: fmtLongDay(view.day)
			}
			description={
				step === "weight"
					? "In the morning, after the toilet, before eating."
					: step === "menu" && relative
						? fmtLongDay(view.day)
						: undefined
			}
			onBack={step === "menu" ? undefined : () => setStep("menu")}
			backLabel={name}
			bodyKey={step}
			dirty={
				step === "weight" &&
				kg !== "" &&
				kg !== (view.weight ? weightField(view.weight.kg) : "")
			}
			footer={step === "menu" ? undefined : <div ref={setFooter} />}
		>
			{step === "menu" ? (
				<div className="flex flex-col">
					<RowList inset={68} className="-mx-5 lg:-mx-6">
						{future ? null : (
							<li>
								<label
									htmlFor={`${id}-complete`}
									className="flex min-h-14 items-center gap-3 px-5 py-2.5 lg:px-6"
								>
									<GlyphTile icon={CalendarCheckIcon} />
									<span className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="text-body">{completeLabel}</span>
										<span className="text-pretty text-meta text-muted-foreground">
											{completeDetail}
										</span>
									</span>
									{/* complete by its own logs: on, and locked (nothing to mark or unmark) */}
									<SwitchControl
										id={`${id}-complete`}
										checked={view.countsInAverages || view.markedComplete}
										disabled={busy || offline || autoComplete}
										onCheckedChange={(c) =>
											void run(
												() => svc.markDay({ day: view.day, complete: c }),
												// no toast: the switch itself shows it
											)
										}
									/>
								</label>
							</li>
						)}
						<ActionRow
							icon={CopyIcon}
							label="Copy day to…"
							detail={
								filled.length
									? `${plural(view.entryCount, "item")} in ${plural(filled.length, "meal")}`
									: "Nothing to copy yet"
							}
							more
							disabled={filled.length === 0}
							onClick={() => {
								setToDay(view.day === today ? addDays(today, 1) : today);
								setStep("copy");
							}}
						/>
						{future ? null : (
							<ActionRow
								icon={ScaleIcon}
								label={
									view.weight ? `Weight ${fmtKg(view.weight.kg)}` : "Log weight"
								}
								detail={
									view.weight
										? "Change or delete"
										: "Morning weigh-ins make the trend"
								}
								more
								onClick={() => {
									setKg(view.weight ? weightField(view.weight.kg) : "");
									setStep("weight");
								}}
							/>
						)}
					</RowList>
					{view.entryCount > 0 ? (
						<DestructiveAction
							label="Clear day…"
							disabled={busy || offline}
							onClick={() => setStep("clear")}
						/>
					) : null}
				</div>
			) : step === "clear" ? (
				<div className="flex flex-col gap-2">
					<p className="text-pretty text-body">
						{plural(view.entryCount, "item")} in {plural(filled.length, "meal")}{" "}
						will go.
					</p>
					<p className="text-pretty text-meta text-muted-foreground">
						You can undo right after.
					</p>
					<SheetFooter el={footer}>
						<SheetActions
							secondary={
								<Button
									variant="quiet"
									size="lg"
									className="-ml-3 h-11 px-3"
									onClick={() => setStep("menu")}
								>
									Cancel
								</Button>
							}
							primary={
								<Button
									variant="destructive"
									size="lg"
									className="h-11"
									disabled={busy || offline}
									data-agent-confirm="Deletes every item logged on this day"
									onClick={() => void clearDay()}
								>
									Clear {plural(view.entryCount, "item")}
								</Button>
							}
						/>
					</SheetFooter>
				</div>
			) : step === "copy" ? (
				<div className="flex flex-col gap-4">
					<DateField
						id={`${id}-to`}
						label="Day"
						value={toDay}
						onChange={setToDay}
						min={firstLogDay(today)}
						max={last}
					/>
					<p className="text-meta text-muted-foreground">
						Each meal goes into the same meal of that day, next to what is
						there.
					</p>
					<SheetFooter el={footer}>
						<Button
							size="lg"
							className="h-11 w-full"
							disabled={
								busy ||
								offline ||
								toDay === view.day ||
								toDay > last ||
								toDay < firstLogDay(today)
							}
							onClick={async () => {
								onClose();
								await run(() => copyMeals(svc, view.day, toDay, filled), {
									success: (r) =>
										`Copied ${plural(r.length, "item")} to ${dayName(format, toDay, today).toLowerCase()}`,
									undo: (r) => removeEntries(svc, r),
									undone: "Copy undone",
								});
							}}
						>
							Copy to {dayName(format, toDay, today).toLowerCase()}
						</Button>
					</SheetFooter>
				</div>
			) : (
				<form
					className="flex flex-col gap-4"
					onSubmit={(e) => {
						e.preventDefault();
						void saveWeight();
					}}
				>
					<FormField
						label="Weight"
						htmlFor={`${id}-kg`}
						error={
							weightHint(format, typed, kgLeft).message
								? weightHintText(format)
								: undefined
						}
					>
						<div data-autofocus>
							<NumberInput
								id={`${id}-kg`}
								value={kg}
								onChange={setKg}
								onBlur={() => setKgLeft(true)}
								invalid={weightHint(format, typed, kgLeft).message}
								unit={weightUnit}
								large
								aria-describedby={jump ? `${id}-jump` : undefined}
							/>
						</div>
					</FormField>
					{/* 684 typed: the value they likely meant in one tap, under the field's message */}
					<WeightHint
						value={typed}
						left={kgLeft}
						message={false}
						onFix={setKg}
					/>
					{jump ? (
						<div className="flex flex-col gap-1" role="alert">
							<p id={`${id}-jump`} className="text-pretty text-body">
								{jump}
							</p>
							<div>
								<Button
									type="button"
									variant="quiet"
									size="sm"
									className="-ml-2.5 min-h-11 pointer-coarse:-ml-3.5"
									onClick={() => {
										setJump(null);
										const input = document.getElementById(`${id}-kg`);
										if (input instanceof HTMLInputElement) {
											input.focus();
											input.select();
										}
									}}
								>
									Fix
								</Button>
							</div>
						</div>
					) : null}
					{view.weight ? (
						<div>
							<Button
								variant="quiet"
								size="sm"
								disabled={busy || offline}
								data-agent-confirm="Deletes this day's weigh-in"
								className="-ml-2.5 text-destructive hover:bg-destructive/8 active:bg-destructive/10 pointer-coarse:-ml-3.5 dark:text-destructive"
								onClick={async () => {
									const w = view.weight;
									if (!w) return;
									onClose();
									await run(() => svc.deleteWeight(view.day), {
										success: "Weigh-in deleted",
										undo: () => svc.logWeight({ day: w.day, kg: w.kg }),
										undone: "Weigh-in restored",
									});
								}}
							>
								Delete weigh-in
							</Button>
						</div>
					) : null}
					<HiddenSubmit />
					<SheetFooter el={footer}>
						<Button
							size="lg"
							className="h-11 w-full"
							disabled={!kgValid || !kgChanged || busy || offline}
							onClick={() => void saveWeight()}
						>
							{jump ? "Save anyway" : "Save weight"}
						</Button>
					</SheetFooter>
				</form>
			)}
		</ResponsiveSheet>
	);
}
