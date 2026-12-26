// "From the label": a food typed from its pack (a product unknown to Open Food Facts, one without
// values, a correction of one, or a new food of theirs). Four values are required per 100 g or 100 ml
// (kcal, protein, carbs, fat), the rest is optional. The 4/4/9 check warns in amber and never blocks;
// impossible values block. The result is their own food, linked to the barcode: the next
// scan finds it first. Nothing is sent to Open Food Facts.

import { Button } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import {
	fieldClass,
	invalidProps,
	NativeSelect,
	NumberInput,
	useFieldErrors,
} from "#/components/kit/form";
import { FormField } from "#/components/kit/sheet";
import { Disclosure, Segmented, Well } from "#/components/kit/ui";
import type { Basis, Food, FoodState, Macros, Serving } from "#/food/contract";
import { computedKcal, energyCheck, labelErrors, NBSP } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { useFood, useWrite } from "./actions";
import type { LabelPrefill } from "./food-panel";
import { kcalFix } from "./ops";
import { HiddenSubmit, SheetFooter } from "./sheet-footer";

const STATES: { value: string; label: string }[] = [
	{ value: "", label: "Not set" },
	{ value: "raw", label: "Raw" },
	{ value: "dry", label: "Dry" },
	{ value: "cooked", label: "Cooked" },
	{ value: "frozen", label: "Frozen" },
	{ value: "drained", label: "Drained" },
];

type Key =
	| "name"
	| "kcal"
	| "protein"
	| "carbs"
	| "fat"
	| "fiber"
	| "sugars"
	| "satFat"
	| "salt"
	| "portion";

export function LabelForm({
	prefill,
	footer,
	onSaved,
	onDirty,
}: {
	prefill: LabelPrefill;
	footer: HTMLElement | null;
	onSaved: (f: Food) => void;
	onDirty?: (d: boolean) => void;
}) {
	const {
		energyOf,
		energyUnit,
		fmtAmount,
		fmtEnergy,
		fmtKcal,
		kcalFrom,
		parseDecimal,
	} = useFormat();
	const num = (v: number | null | undefined) =>
		v === null || v === undefined ? "" : fmtAmount(v);
	/** the energy as the field shows it, in the unit they count in */
	const energy = (kcal: number) => fmtAmount(Math.round(energyOf(kcal)));
	const svc = useFood();
	const { run, busy } = useWrite();
	const id = useId();
	const { formRef, errors, check, clear } = useFieldErrors<Key>();
	const missing = new Set(prefill.missing ?? []);
	// a macro missing at the source is stored as 0: the field starts empty, to be typed
	const p = Object.fromEntries(
		Object.entries(prefill.per100 ?? {}).filter(
			([k]) => !missing.has(k as keyof Macros),
		),
	) as LabelPrefill["per100"] & object;
	// the form starts once from its prefill
	const [start] = useState(() => ({
		name: prefill.name ?? "",
		brand: prefill.brand ?? "",
		basis: prefill.basis ?? ("100g" as Basis),
		kcal:
			p.kcal === undefined
				? ""
				: energyUnit === "kcal"
					? num(p.kcal)
					: energy(p.kcal),
		protein: num(p.protein),
		carbs: num(p.carbs),
		fat: num(p.fat),
		fiber: num(p.fiber),
		sugars: num(p.sugars),
		satFat: num(p.satFat),
		salt: num(p.salt),
		state: prefill.state ?? "",
		portionName: "",
		portion: "",
	}));
	const [f, setF] = useState(start);
	const dirty = JSON.stringify(f) !== JSON.stringify(start);
	useEffect(() => {
		onDirty?.(dirty);
	}, [dirty, onDirty]);
	const set =
		<K extends keyof typeof f>(k: K) =>
		(v: (typeof f)[K]) => {
			setF((x) => ({ ...x, [k]: v }));
			if (k in errorsKeys) clear(k as Key);
		};

	const typedEnergy = parseDecimal(f.kcal);
	const values = {
		// a figure they did not touch stays as it was stored (kJ are shown rounded)
		kcal:
			f.kcal === start.kcal && p.kcal !== undefined
				? p.kcal
				: typedEnergy === null
					? null
					: kcalFrom(typedEnergy),
		protein: parseDecimal(f.protein),
		carbs: parseDecimal(f.carbs),
		fat: parseDecimal(f.fat),
		fiber: f.fiber ? parseDecimal(f.fiber) : null,
		sugars: f.sugars ? parseDecimal(f.sugars) : null,
		satFat: f.satFat ? parseDecimal(f.satFat) : null,
		salt: f.salt ? parseDecimal(f.salt) : null,
	};
	const check449 = energyCheck(values);
	const computed = computedKcal(values);
	// the one tap fix of the warning: the kJ figure converted, or the macros' kcal
	const fix = check449 === "mismatch" ? kcalFix(values) : null;
	// a mismatch is shown once before it is saved: Enter on Fat (the keypad's Go) would save
	// before the line below the fields was ever seen. The first Save brings it into view and becomes
	// "Save anyway"; saving stays allowed.
	const energyKey =
		check449 === "mismatch"
			? [values.kcal, values.protein, values.carbs, values.fat].join("|")
			: null;
	const [askedKey, setAskedKey] = useState<string | null>(null);
	const asking = energyKey !== null && askedKey === energyKey;
	const warning = useRef<HTMLDivElement | null>(null);
	const unit = f.basis === "100ml" ? "ml" : "g";

	// Save stays off until the name and the four values the label always has are typed
	const filled = Boolean(
		f.name.trim() &&
		f.kcal.trim() &&
		f.protein.trim() &&
		f.carbs.trim() &&
		f.fat.trim(),
	);
	const canSave =
		filled &&
		(dirty || Boolean(prefill.baseFoodId) || Boolean(prefill.barcode));

	const save = async () => {
		// Enter on a form with nothing to save does what the disabled button would: nothing
		if (busy || (!dirty && !prefill.baseFoodId && !prefill.barcode)) return;
		const missing = "Required, as on the label.";
		const bad = "Enter a number.";
		const blocking = labelErrors(values);
		const portion = f.portion ? parseDecimal(f.portion) : null;
		const ok = check({
			name: !f.name.trim() && "Give it a name.",
			kcal:
				(!f.kcal && missing) ||
				(values.kcal === null && bad) ||
				(blocking.includes("kcal_over_900") &&
					`No food has more than ${fmtKcal(900)} per 100${NBSP}${unit}.`),
			protein:
				(!f.protein && missing) ||
				(values.protein === null && bad) ||
				(blocking.includes("sum_over_105") &&
					"Protein, carbs, fat and fibre add up to more than 100 g."),
			carbs: (!f.carbs && missing) || (values.carbs === null && bad),
			fat:
				(!f.fat && missing) ||
				(values.fat === null && bad) ||
				(blocking.includes("macro_over_100") &&
					`A value can’t be above 100${NBSP}g per 100${NBSP}${unit}.`),
			fiber: Boolean(f.fiber) && values.fiber === null && bad,
			sugars: Boolean(f.sugars) && values.sugars === null && bad,
			satFat: Boolean(f.satFat) && values.satFat === null && bad,
			salt: Boolean(f.salt) && values.salt === null && bad,
			portion:
				Boolean(f.portion || f.portionName) &&
				(portion === null || portion <= 0) &&
				`Enter the portion in ${unit}.`,
		});
		if (!ok) return;
		if (energyKey !== null && !asking) {
			setAskedKey(energyKey);
			const el = warning.current;
			if (el) {
				el.focus({ preventScroll: true });
				el.scrollIntoView({ block: "center", behavior: "smooth" });
			}
			return;
		}
		const servings: Serving[] = [...(prefill.servings ?? [])];
		if (portion) {
			const n = servings.length + 1;
			servings.push({
				id: `custom:${n}`,
				label: `${f.portionName.trim() || "1 portion"} (${fmtAmount(portion)}${NBSP}${unit})`,
				amount: portion,
			});
		}
		const food = await run(
			() =>
				svc.saveFood({
					id: prefill.id,
					baseFoodId: prefill.baseFoodId ?? null,
					name: f.name.trim(),
					brand: f.brand.trim() || null,
					barcode: prefill.barcode ?? null,
					basis: f.basis,
					per100: {
						kcal: values.kcal as number,
						protein: values.protein as number,
						carbs: values.carbs as number,
						fat: values.fat as number,
						fiber: values.fiber,
						sugars: values.sugars,
						satFat: values.satFat,
						salt: values.salt,
					},
					state: (f.state || null) as FoodState,
					servings,
					defaultServingId: portion ? servings[servings.length - 1].id : null,
				}),
			// no toast: the new food opens at once, ready to add, and that says it worked
		);
		if (food) onSaved(food);
	};

	const macro = (k: "kcal" | "protein" | "carbs" | "fat", label: string) => (
		<FormField
			label={label}
			htmlFor={`${id}-${k}`}
			error={errors[k]}
			hint={missing.has(k) ? "Missing, from the label" : undefined}
		>
			<NumberInput
				id={`${id}-${k}`}
				value={f[k]}
				onChange={set(k)}
				unit={k === "kcal" ? energyUnit : "g"}
				placeholder=""
				invalid={Boolean(errors[k])}
			/>
		</FormField>
	);
	const extra = (k: "fiber" | "sugars" | "satFat" | "salt", label: string) => (
		<FormField label={label} htmlFor={`${id}-${k}`} error={errors[k]}>
			<NumberInput
				id={`${id}-${k}`}
				value={f[k]}
				onChange={set(k)}
				unit="g"
				placeholder=""
				invalid={Boolean(errors[k])}
			/>
		</FormField>
	);

	return (
		<form
			ref={formRef}
			noValidate
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			{prefill.reason ? (
				<p className="text-pretty text-meta text-muted-foreground">
					{prefill.reason}
				</p>
			) : null}
			<FormField label="Name" htmlFor={`${id}-name`} error={errors.name}>
				<InputBase
					id={`${id}-name`}
					value={f.name}
					onChange={(e) => set("name")(e.target.value)}
					maxLength={120}
					autoComplete="off"
					className={fieldClass}
					{...invalidProps(`${id}-name`, errors.name)}
				/>
			</FormField>
			<FormField label="Brand" htmlFor={`${id}-brand`} hint="Optional">
				<InputBase
					id={`${id}-brand`}
					value={f.brand}
					onChange={(e) => set("brand")(e.target.value)}
					maxLength={80}
					autoComplete="off"
					className={fieldClass}
				/>
			</FormField>
			{prefill.barcode ? (
				<p className="amount text-meta text-muted-foreground">
					Barcode {prefill.barcode}
				</p>
			) : null}
			<Segmented
				name={`${id}-basis`}
				label="Values for"
				value={f.basis}
				onChange={(v) => set("basis")(v)}
				options={[
					{ value: "100g", label: "Per 100 g" },
					{ value: "100ml", label: "Per 100 ml" },
				]}
			/>
			<div className="grid grid-cols-2 gap-3">
				{macro("kcal", "Energy")}
				{macro("protein", "Protein")}
				{macro("carbs", "Carbs")}
				{macro("fat", "Fat")}
			</div>
			{check449 === "mismatch" && computed !== null ? (
				<div
					ref={warning}
					tabIndex={-1}
					role={asking ? "alert" : undefined}
					className="rounded-xl outline-none"
				>
					<Well className="flex min-w-0 flex-col gap-0.5">
						<p className="flex items-start gap-1.5 text-pretty font-medium text-body text-caution">
							<TriangleAlertIcon
								className="mt-1 size-4 shrink-0"
								aria-hidden="true"
							/>
							Label {energyUnit} don’t match the macros
						</p>
						{/* only the figures stay unbroken: the sentence wraps at 360 px */}
						<p className="text-pretty text-meta text-muted-foreground">
							Label <span className="amount">{fmtKcal(values.kcal ?? 0)}</span>{" "}
							· Macros <span className="amount">{fmtKcal(computed)}</span>.
							Check for{" "}
							{energyUnit === "kJ" ? "kcal typed as kJ" : "kJ typed as kcal"}.
						</p>
						{fix !== null ? (
							<Button
								type="button"
								variant="quiet"
								size="sm"
								className="-ml-2.5 self-start pointer-coarse:-ml-3.5"
								onClick={() => set("kcal")(energy(fix))}
							>
								Use {fmtEnergy(fix)}
								{NBSP}
								{energyUnit}
							</Button>
						) : null}
					</Well>
				</div>
			) : null}
			<FormField label="State when weighed" htmlFor={`${id}-state`}>
				<NativeSelect
					id={`${id}-state`}
					value={f.state ?? ""}
					onChange={(v) => set("state")(v as typeof f.state)}
				>
					{STATES.map((s) => (
						<option key={s.value} value={s.value}>
							{s.label}
						</option>
					))}
				</NativeSelect>
			</FormField>
			<Disclosure
				label="More values"
				defaultOpen={Boolean(f.fiber || f.sugars || f.satFat || f.salt)}
			>
				<div className="grid grid-cols-2 gap-3">
					{extra("fiber", "Fibre")}
					{extra("sugars", "Sugars")}
					{extra("satFat", "Saturated fat")}
					{extra("salt", "Salt")}
				</div>
			</Disclosure>
			<Disclosure label="Add a portion">
				<div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
					<FormField label="Portion name" htmlFor={`${id}-pname`}>
						<InputBase
							id={`${id}-pname`}
							value={f.portionName}
							onChange={(e) => set("portionName")(e.target.value)}
							placeholder="1 wrap"
							maxLength={40}
							className={fieldClass}
						/>
					</FormField>
					<FormField
						label="Weight"
						htmlFor={`${id}-portion`}
						error={errors.portion}
					>
						<NumberInput
							id={`${id}-portion`}
							value={f.portion}
							onChange={set("portion")}
							unit={unit}
							placeholder=""
							invalid={Boolean(errors.portion)}
						/>
					</FormField>
				</div>
			</Disclosure>
			<HiddenSubmit />
			<SheetFooter el={footer}>
				<Button
					type="button"
					size="lg"
					className="h-11 w-full"
					disabled={busy || !canSave}
					onClick={() => void save()}
				>
					{asking ? "Save anyway" : "Save food"}
				</Button>
			</SheetFooter>
		</form>
	);
}

const errorsKeys: Record<string, true> = {
	name: true,
	kcal: true,
	protein: true,
	carbs: true,
	fat: true,
	fiber: true,
	sugars: true,
	satFat: true,
	salt: true,
	portion: true,
};
