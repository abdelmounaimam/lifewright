// The product sheet's content (FoodSheet): what the food is (name, brand, photo, state, source), the
// quantity (a large decimal field, prefilled with the last quantity, its unit: g or ml and every
// known portion), the meal and the day, the line's kcal and macros live, then the values per 100 g.
// Its footer button ("Add to Lunch") is rendered into the sheet's footer (SheetFooter).
// Secondary: save the quantity as a house unit (setServings), edit the values (a personal copy).

import { Button } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { cn } from "@lifewright/ui/utils";
import { TriangleAlertIcon } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import { NativeSelect, numberChars } from "#/components/kit/form";
import { Nums } from "#/components/kit/nums";
import { Figure, Well } from "#/components/kit/ui";
import type {
	Day,
	Entry,
	Food,
	FoodDetail,
	Macros,
	Meal,
	Nutrients,
	QuantityUnit,
	Serving,
} from "#/food/contract";
import {
	isImpossible,
	baseUnit,
	computedKcal,
	entryNutrients,
	foodDensity,
	NBSP,
} from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { useFood, useLoad, useOffline, useWrite } from "./actions";
import { attributionFor } from "./attribution";
import {
	DaySelect,
	FoodImage,
	MacroColumns,
	MEAL_LABEL,
	MealPicker,
	mealWord,
	StateChip,
} from "./bits";
import {
	brandAfter,
	carriedQuantity,
	formStart,
	lineProblem,
	portionHint,
	sourceLine,
	unitOptionLabel,
} from "./ops";
import { SheetFooter } from "./sheet-footer";
import { LoadError, SheetSkeleton } from "./sheet-states";

/** "g", "ml", or "serving:<id>": the unit select's value. */
type UnitKey = string;

const unitKey = (unit: QuantityUnit, servingId: string | null) =>
	unit === "serving" ? `serving:${servingId}` : unit;

function parseUnit(key: UnitKey): {
	unit: QuantityUnit;
	servingId: string | null;
} {
	if (key.startsWith("serving:"))
		return { unit: "serving", servingId: key.slice(8) };
	return { unit: key as QuantityUnit, servingId: null };
}

/** The label prefilled for a personal copy or a completion (LabelForm reads it). */
export type LabelPrefill = {
	id?: string;
	baseFoodId?: string | null;
	name?: string;
	brand?: string | null;
	barcode?: string | null;
	basis?: Food["basis"];
	per100?: Partial<Nutrients>;
	state?: Food["state"];
	servings?: Serving[];
	/** macros missing at the source: the form asks for exactly these (left empty, marked) */
	missing?: (keyof Macros)[];
	/** why the form opened: shown on top */
	reason?: string;
};

export function prefillFrom(food: Food, reason?: string): LabelPrefill {
	return {
		id: food.source === "custom" ? food.id : undefined,
		baseFoodId: food.source === "custom" ? null : food.id,
		name: food.name,
		brand: food.brand,
		barcode: food.barcode,
		basis: food.basis,
		per100: food.per100,
		state: food.state,
		servings: food.servings.filter((s) => s.id.startsWith("custom:")),
		missing: food.complete ? undefined : (food.missingMacros ?? undefined),
		reason,
	};
}

export function FoodPanel({
	id,
	day,
	meal,
	today,
	onDay,
	onMeal,
	footer,
	onAdded,
	onEdit,
	onDirty,
	initial,
	mine = false,
	onLoaded,
}: {
	id: string;
	/** the detail once loaded (a sheet titles itself with the short name, a delete reads usedInMeals) */
	onLoaded?: (d: FoodDetail) => void;
	/** listed in their foods (FoodsView.mine, search origin "mine"): a generic food says so */
	mine?: boolean;
	day: Day;
	meal: Meal;
	today: Day;
	onDay: (d: Day) => void;
	onMeal: (m: Meal) => void;
	footer: HTMLElement | null;
	onAdded: (e: Entry) => void;
	/** opens the label form (edit values, complete a product) */
	onEdit: (p: LabelPrefill) => void;
	onDirty?: (dirty: boolean) => void;
	/** a detail already known (a scan result), shown at once */
	initial?: FoodDetail;
}) {
	const svc = useFood();
	const load = useLoad(id, () => svc.food(id));
	// "My foods" has one meaning everywhere (FoodsView.mine): a generic food with units of their own
	// says so, whichever list it was opened from (read cache: offline too)
	const foods = useLoad(mine ? null : "foods", () => svc.foods());
	const isMine = mine || Boolean(foods.data?.mine.some((h) => h.id === id));
	const detail = load.data ?? (initial?.food.id === id ? initial : undefined);
	useEffect(() => {
		if (detail) onLoaded?.(detail);
	}, [detail, onLoaded]);
	if (!detail) {
		if (load.error)
			return <LoadError error={load.error} onRetry={load.retry} />;
		return <SheetSkeleton />;
	}
	return (
		<FoodForm
			key={detail.food.id}
			detail={detail}
			day={day}
			meal={meal}
			today={today}
			onDay={onDay}
			onMeal={onMeal}
			footer={footer}
			onAdded={onAdded}
			onEdit={onEdit}
			onDirty={onDirty}
			onDetail={load.set}
			mine={isMine}
		/>
	);
}

function FoodForm({
	detail,
	day,
	meal,
	today,
	onDay,
	onMeal,
	footer,
	onAdded,
	onEdit,
	onDirty,
	onDetail,
	mine,
}: {
	mine: boolean;
	detail: FoodDetail;
	day: Day;
	meal: Meal;
	today: Day;
	onDay: (d: Day) => void;
	onMeal: (m: Meal) => void;
	footer: HTMLElement | null;
	onAdded: (e: Entry) => void;
	onEdit: (p: LabelPrefill) => void;
	onDirty?: (dirty: boolean) => void;
	onDetail: (d: FoodDetail) => void;
}) {
	const format = useFormat();
	const {
		fmtAmount,
		parseDecimal,
		fmtQuantity,
		fmtEnergy,
		energyUnit,
		fmtKcal,
	} = format;
	const { food } = detail;
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const qid = useId();
	const base = baseUnit(food.basis);
	// a raw, dry, frozen or drained food starts in grams of its portion (the portion trap)
	// a packaged product with no portion and no history starts empty, keypad open
	const [start] = useState(() => formStart(food, detail));
	const empty = start.quantity === null;
	const [qty, setQty] = useState(
		start.quantity === null ? "" : fmtAmount(start.quantity),
	);
	const [unit, setUnit] = useState<UnitKey>(
		unitKey(start.unit, start.servingId),
	);
	// only a number they typed makes the form "dirty" (a unit switch alone is nothing to lose)
	const [typed, setTyped] = useState(false);
	useEffect(() => {
		onDirty?.(typed);
	}, [typed, onDirty]);
	// desktop: the quantity takes focus the moment it shows, also when the product loads after the
	// swap (the panel's own focus ran a frame after the swap and fell on the title), so Enter on a
	// result, then typing 150, then Enter logs it
	// an empty start takes focus on a phone too: the keypad opens, the number is the only thing to do
	const focusOnMount = useCallback(
		(el: HTMLInputElement | null) => {
			if (!el) return;
			if (!empty && !window.matchMedia("(min-width: 1024px)").matches) return;
			const a = document.activeElement;
			if (a && a !== el && a.matches("input, textarea, select")) return;
			el.focus({ preventScroll: true });
		},
		[empty],
	);

	const q = parseDecimal(qty);
	const u = parseUnit(unit);
	const line = useMemo(() => {
		if (q === null || q <= 0 || !food.complete) return null;
		try {
			return entryNutrients(food, q, u.unit, u.servingId);
		} catch {
			return null;
		}
	}, [food, q, u.unit, u.servingId]);

	// a drink can also be weighed
	const weighable = food.basis === "100ml";
	const changeUnit = (next: UnitKey) => {
		const n = parseUnit(next);
		// the amount in the base unit (ml for a drink), carried over to the new unit; out of range (180
		// portions are 36,000 g) the number they typed stays: they meant 180 g
		const amount = line?.amount ?? null;
		if (n.unit === "serving") setQty("1");
		else {
			const v =
				amount === null
					? null
					: n.unit === base
						? amount
						: amount * foodDensity(food);
			const keep = carriedQuantity(q !== null && q > 0 ? q : null, v);
			if (keep !== null) setQty(fmtAmount(keep));
		}
		setUnit(next);
	};
	const serving =
		u.unit === "serving"
			? food.servings.find((s) => s.id === u.servingId)
			: undefined;
	const hint = portionHint(format, q, u.unit, serving?.label, base);
	const problem = lineProblem(format, q, line?.amount ?? null, base);
	const toBase = () => {
		setUnit(base);
		setTyped(true);
	};

	const add = async () => {
		if (q === null || q <= 0 || problem || busy || offline) return;
		const e = await run(
			() =>
				svc.logFood({
					day,
					meal,
					foodId: food.id,
					quantity: q,
					unit: u.unit,
					servingId: u.servingId,
				}),
			{
				success: (r) =>
					`Added ${fmtQuantity(r.quantity, r.unit, r.servingLabel)} ${r.name} to ${mealWord(r.meal)}`,
				undo: (r) => svc.deleteEntry(r.id),
				undone: "Entry removed",
			},
		);
		if (e) onAdded(e);
	};

	// house unit: the quantity typed now, named by them ("1 banana")
	const [unitForm, setUnitForm] = useState(false);
	const [unitName, setUnitName] = useState("");
	const saveUnit = async () => {
		const amount = line?.amount;
		const name = unitName.trim();
		if (!amount || !name) return;
		const mine = food.servings.filter((s) => s.id.startsWith("custom:"));
		const n =
			mine.reduce((m, s) => Math.max(m, Number(s.id.slice(7)) || 0), 0) + 1;
		const serving: Serving = {
			id: `custom:${n}`,
			label: `${name} (${fmtAmount(Math.round(amount * 10) / 10)}${NBSP}${base})`,
			amount,
		};
		const r = await run(
			() =>
				svc.setServings({
					foodId: food.id,
					servings: [...mine, serving],
				}),
			// no toast: the unit select switching to it says it worked
		);
		if (r) {
			onDetail(r);
			setUnit(`serving:${serving.id}`);
			setQty("1");
			setUnitForm(false);
			setUnitName("");
		}
	};

	const computed = computedKcal(food.per100);

	return (
		<div className="flex flex-col gap-5">
			<header className="flex items-start gap-3">
				<div className="flex min-w-0 flex-1 flex-col gap-1">
					{/* the title is their short name (aka): the source's own name stays readable here */}
					{food.aka && food.aka !== food.name ? (
						<p className="line-clamp-3 text-pretty text-meta text-muted-foreground">
							{food.name}
						</p>
					) : null}
					{brandAfter(food.aka || food.name, food.brand) ? (
						<p className="text-meta text-muted-foreground">{food.brand}</p>
					) : null}
					<div className="flex flex-wrap items-center gap-1.5 text-meta text-muted-foreground">
						<StateChip state={food.state} />
						{/* one text, so the dot sits between single spaces */}
						<span>
							{sourceLine(
								food.source,
								mine || food.servings.some((s) => s.id.startsWith("custom:")),
							)}
							{detail.lastUse
								? ` · last ${fmtQuantity(
										detail.lastUse.quantity,
										detail.lastUse.unit,
										food.servings.find(
											(s) => s.id === detail.lastUse?.servingId,
										)?.label,
									)}`
								: null}
						</span>
					</div>
				</div>
				<FoodImage url={food.imageUrl} />
			</header>
			{!food.complete ? (
				<Well className="flex flex-col items-start gap-2">
					<p className="flex items-center gap-1.5 font-medium text-body text-caution">
						<TriangleAlertIcon className="size-4" aria-hidden="true" />
						{isImpossible(food.per100)
							? "These values are not possible. Type them from the label."
							: "No nutrition data. Add it from the label."}
					</p>
					<Button
						variant="outline"
						onClick={() =>
							onEdit(prefillFrom(food, "Type the values from the pack."))
						}
					>
						From the label
					</Button>
				</Well>
			) : (
				<>
					<div className="flex flex-col gap-3">
						<div className="flex items-stretch gap-2">
							<label htmlFor={qid} className="sr-only">
								Quantity
							</label>
							<InputBase
								id={qid}
								type="text"
								inputMode="decimal"
								autoComplete="off"
								enterKeyHint="done"
								data-autofocus
								ref={focusOnMount}
								value={qty}
								placeholder={empty ? "0" : undefined}
								onChange={(e) => {
									setQty(numberChars(e.target.value));
									setTyped(true);
								}}
								onFocus={(e) => {
									const el = e.currentTarget;
									requestAnimationFrame(() => el.select());
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter") void add();
								}}
								// an empty start is not an error: Add simply waits for a number
								aria-invalid={
									(problem !== null && !(empty && qty === "")) || undefined
								}
								aria-describedby={problem || hint ? `${qid}-why` : undefined}
								className="amount h-14 min-w-0 flex-1 rounded-2xl border border-input bg-card px-4 font-semibold text-figure outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-negative dark:bg-input/30"
							/>
							<NativeSelect
								aria-label="Unit"
								value={unit}
								onChange={changeUnit}
								large
								className="w-[10.75rem] shrink-0"
							>
								<option value={base}>{base}</option>
								{weighable ? <option value="g">g</option> : null}
								{food.servings.map((s) => (
									<option key={s.id} value={`serving:${s.id}`}>
										{unitOptionLabel(format, s, base)}
									</option>
								))}
							</NativeSelect>
						</div>
						{/* the portion trap: "180" over a 200 g portion asks, with the grams one tap away;
						    out of range says why Add is off (the server would refuse it) */}
						{hint || (problem && q !== null && q > 0) ? (
							<div
								id={`${qid}-why`}
								className="-mt-1 flex flex-col items-start"
							>
								<p className="text-meta text-muted-foreground">
									<Nums>
										{problem && q !== null && q > 0 ? problem : hint?.text}
									</Nums>
								</p>
								{hint ? (
									<Button
										variant="quiet"
										size="sm"
										className="-ml-2.5 pointer-coarse:-ml-3.5"
										onClick={toBase}
									>
										{hint.action}
									</Button>
								) : null}
							</div>
						) : null}
						<Well className="flex flex-col gap-3">
							{/* nothing typed yet: a muted dash, not a large "?" */}
							<Figure
								value={line ? fmtEnergy(line.nutrients.kcal) : "—"}
								tone={line ? undefined : "muted"}
								unit={energyUnit}
								suffix={
									line && u.unit === "serving"
										? `${fmtAmount(Math.round(line.amount))}${NBSP}${base}`
										: undefined
								}
							/>
							<MacroColumns
								n={
									line?.nutrients ?? {
										protein: 0,
										carbs: 0,
										fat: 0,
									}
								}
							/>
						</Well>
					</div>
					<div className="flex flex-col gap-2">
						<MealPicker value={meal} onChange={onMeal} name="food-meal" />
						<DaySelect value={day} onChange={onDay} today={today} />
					</div>
				</>
			)}

			{food.energyCheck === "mismatch" && computed !== null ? (
				<Well className="flex flex-col items-start gap-1">
					<p className="flex items-start gap-1.5 text-pretty font-medium text-body text-caution">
						<TriangleAlertIcon
							className="mt-1 size-4 shrink-0"
							aria-hidden="true"
						/>
						Label {energyUnit} don’t match the macros
					</p>
					<p className="text-pretty text-meta text-muted-foreground">
						Label <span className="amount">{fmtKcal(food.per100.kcal)}</span> ·
						Macros <span className="amount">{fmtKcal(computed)}</span>
					</p>
					<Button
						variant="quiet"
						size="sm"
						className="-ml-2.5 pointer-coarse:-ml-3.5"
						onClick={() =>
							onEdit({
								...prefillFrom(
									food,
									"Energy set from the macros. Check and save.",
								),
								per100: { ...food.per100, kcal: Math.round(computed) },
							})
						}
					>
						Use macros instead
					</Button>
				</Well>
			) : null}

			<Per100 food={food} />
			{food.kcalOrigin === "estimated" ? (
				<p className="-mt-3 text-meta text-muted-foreground">
					Energy estimated from the macros (none on the label).
				</p>
			) : food.kcalOrigin === "kj_as_kcal" ? (
				<p className="-mt-3 text-meta text-muted-foreground">
					The label’s kcal was a kJ figure: converted.
				</p>
			) : null}

			{food.complete ? (
				<div className="flex flex-col gap-2">
					{unitForm ? (
						<form
							className="flex flex-col gap-2"
							onSubmit={(e) => {
								e.preventDefault();
								void saveUnit();
							}}
						>
							<label htmlFor={`${qid}-unit`} className="font-medium text-body">
								Name this quantity
								{line ? (
									<span className="font-normal text-muted-foreground">
										{" "}
										({fmtAmount(Math.round(line.amount * 10) / 10)}
										{NBSP}
										{base})
									</span>
								) : null}
							</label>
							<div className="flex gap-2">
								<InputBase
									id={`${qid}-unit`}
									value={unitName}
									onChange={(e) => setUnitName(e.target.value)}
									placeholder="1 banana"
									maxLength={40}
									className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 dark:bg-input/30"
								/>
								<Button
									type="submit"
									variant="outline"
									size="lg"
									className="h-11"
									disabled={busy || !unitName.trim() || !line}
								>
									Save
								</Button>
							</div>
						</form>
					) : (
						<div className="-ml-2.5 flex flex-wrap pointer-coarse:-ml-3.5">
							<Button
								variant="quiet"
								size="sm"
								disabled={!line || u.unit === "serving"}
								onClick={() => setUnitForm(true)}
							>
								Save as a unit
							</Button>
							<Button
								variant="quiet"
								size="sm"
								onClick={() => onEdit(prefillFrom(food))}
							>
								Edit values
							</Button>
						</div>
					)}
				</div>
			) : null}

			<p className="text-caption text-muted-foreground">
				{attributionFor(food.source)}
			</p>

			{food.complete ? (
				<SheetFooter el={footer}>
					<Button
						size="lg"
						className="h-11 w-full"
						disabled={busy || !line || offline || problem !== null}
						onClick={() => void add()}
					>
						{offline ? "Offline" : `Add to ${MEAL_LABEL[meal]}`}
					</Button>
				</SheetFooter>
			) : null}
		</div>
	);
}

/** Values per 100 g (or 100 ml): the four macros always, the extras when known. */
function Per100({ food }: { food: Food }) {
	const { fmtKcal, fmtGrams } = useFormat();
	const p = food.per100;
	const unit = food.basis === "100ml" ? "100 ml" : "100 g";
	// a macro missing at the source is stored as 0: it reads "Missing", never "0 g"
	const gone = new Set(food.complete ? [] : (food.missingMacros ?? []));
	const m = (k: "kcal" | "protein" | "carbs" | "fat") =>
		gone.has(k) ? Number.NaN : p[k];
	const rows: [string, number | null, boolean?][] = [
		["Energy", m("kcal"), true],
		["Protein", m("protein")],
		["Carbs", m("carbs")],
		["of which sugars", p.sugars],
		["Fat", m("fat")],
		["of which saturated", p.satFat],
		["Fibre", p.fiber],
		["Salt", p.salt],
	];
	return (
		<section aria-label={`Per ${unit}`} className="flex flex-col gap-1">
			<h3 className="font-semibold text-body">Per {unit}</h3>
			<dl className="flex flex-col">
				{rows
					.filter(([, v]) => v !== null)
					.map(([label, v, kcal]) => (
						<div
							key={label}
							className={cn(
								"flex items-baseline justify-between gap-4 py-1 text-body",
								label.startsWith("of which") && "pl-3 text-meta",
							)}
						>
							<dt className="text-muted-foreground">{label}</dt>
							<dd className={cn("amount", Number.isNaN(v) && "text-caution")}>
								{Number.isNaN(v)
									? "Missing"
									: kcal
										? fmtKcal(v as number)
										: fmtGrams(v as number, { precise: true })}
							</dd>
						</div>
					))}
			</dl>
		</section>
	);
}
