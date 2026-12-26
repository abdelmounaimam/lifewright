// Quick add: a restaurant meal, an estimate. kcal is required; the name, protein, carbs and fat are
// optional (carbs and fat folded). "Estimate" marks it as an approximation (≈ in the log).
// Enter moves to the next field (a typed 450 in Energy is not a finished quick add yet); Enter in the
// last visible field adds it.

import { Button } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { SwitchControl } from "@lifewright/ui/switch";
import { useEffect, useId, useState } from "react";

import { fieldClass, NumberInput, useFieldErrors } from "#/components/kit/form";
import { FormField } from "#/components/kit/sheet";
import { Disclosure } from "#/components/kit/ui";
import type { Day, Entry, Meal } from "#/food/contract";
import { useFormat } from "#/lib/use-format";

import { useFood, useOffline, useWrite } from "./actions";
import { MEAL_LABEL, MealPicker, mealWord } from "./bits";
import { quickAddToast } from "./ops";
import { HiddenSubmit, SheetFooter } from "./sheet-footer";

/**
 * Enter in a text field that is not the form's last visible one goes to the next field instead of
 * submitting; the last one keeps the form's own submit.
 */
export function nextOnEnter(e: React.KeyboardEvent<HTMLFormElement>) {
	if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
	const t = e.target;
	if (!(t instanceof HTMLInputElement) || t.type !== "text") return;
	const fields = [
		...e.currentTarget.querySelectorAll<HTMLInputElement>(
			'input[type="text"]:not(:disabled)',
		),
	].filter((f) => f.getClientRects().length > 0);
	const at = fields.indexOf(t);
	if (at < 0 || at === fields.length - 1) return;
	e.preventDefault();
	fields[at + 1].focus();
}

export function QuickAdd({
	day,
	meal,
	onMeal,
	footer,
	onAdded,
	onDirty,
}: {
	day: Day;
	meal: Meal;
	onMeal: (m: Meal) => void;
	footer: HTMLElement | null;
	onAdded: (e: Entry) => void;
	onDirty?: (d: boolean) => void;
}) {
	const format = useFormat();
	const { energyUnit, kcalFrom, parseDecimal } = format;
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const { formRef, errors, check, clear } = useFieldErrors<
		"kcal" | "protein" | "carbs" | "fat"
	>();
	const [name, setName] = useState("");
	const [kcal, setKcal] = useState("");
	const [protein, setProtein] = useState("");
	const [carbs, setCarbs] = useState("");
	const [fat, setFat] = useState("");
	const [estimated, setEstimated] = useState(false);
	const dirty = Boolean(name || kcal || protein || carbs || fat);
	useEffect(() => {
		onDirty?.(dirty);
	}, [dirty, onDirty]);

	const opt = (s: string) => (s.trim() ? parseDecimal(s) : null);
	const add = async () => {
		const k = parseDecimal(kcal);
		const bad = "Enter a number.";
		const ok = check({
			kcal:
				(!kcal.trim() && `Enter the ${energyUnit}.`) ||
				((k === null || k <= 0) && bad),
			protein: Boolean(protein.trim()) && opt(protein) === null && bad,
			carbs: Boolean(carbs.trim()) && opt(carbs) === null && bad,
			fat: Boolean(fat.trim()) && opt(fat) === null && bad,
		});
		if (!ok || k === null || offline) return;
		const e = await run(
			() =>
				svc.quickAdd({
					day,
					meal,
					name: name.trim() || null,
					kcal: kcalFrom(k),
					protein: opt(protein),
					carbs: opt(carbs),
					fat: opt(fat),
					estimated,
				}),
			{
				success: (r) =>
					quickAddToast(format, r, Boolean(name.trim()), mealWord(r.meal)),
				undo: (r) => svc.deleteEntry(r.id),
				undone: "Entry removed",
			},
		);
		if (e) onAdded(e);
	};

	return (
		<form
			ref={formRef}
			noValidate
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				void add();
			}}
			onKeyDown={nextOnEnter}
		>
			<MealPicker value={meal} onChange={onMeal} name="quick-meal" />
			<FormField label="Energy" htmlFor={`${id}-kcal`} error={errors.kcal}>
				<div data-autofocus>
					<NumberInput
						id={`${id}-kcal`}
						value={kcal}
						onChange={(v) => {
							setKcal(v);
							clear("kcal");
						}}
						unit={energyUnit}
						large
						enterKeyHint="next"
						invalid={Boolean(errors.kcal)}
					/>
				</div>
			</FormField>
			<FormField
				label="Protein"
				htmlFor={`${id}-protein`}
				error={errors.protein}
				hint="Optional"
			>
				<NumberInput
					id={`${id}-protein`}
					value={protein}
					onChange={(v) => {
						setProtein(v);
						clear("protein");
					}}
					unit="g"
					placeholder=""
					enterKeyHint="next"
					invalid={Boolean(errors.protein)}
				/>
			</FormField>
			<FormField label="Name" htmlFor={`${id}-name`} hint="Optional">
				<InputBase
					id={`${id}-name`}
					type="text"
					enterKeyHint="done"
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="Restaurant burger"
					maxLength={80}
					autoComplete="off"
					className={fieldClass}
				/>
			</FormField>
			<Disclosure label="Carbs and fat">
				<div className="grid grid-cols-2 gap-3">
					<FormField label="Carbs" htmlFor={`${id}-carbs`} error={errors.carbs}>
						<NumberInput
							id={`${id}-carbs`}
							value={carbs}
							onChange={(v) => {
								setCarbs(v);
								clear("carbs");
							}}
							unit="g"
							placeholder=""
							invalid={Boolean(errors.carbs)}
						/>
					</FormField>
					<FormField label="Fat" htmlFor={`${id}-fat`} error={errors.fat}>
						<NumberInput
							id={`${id}-fat`}
							value={fat}
							onChange={(v) => {
								setFat(v);
								clear("fat");
							}}
							unit="g"
							placeholder=""
							invalid={Boolean(errors.fat)}
						/>
					</FormField>
				</div>
			</Disclosure>
			<label
				htmlFor={`${id}-estimate`}
				className="flex min-h-11 items-center justify-between gap-3"
			>
				<span className="flex flex-col">
					<span className="text-body">Estimate</span>
					<span className="text-meta text-muted-foreground">
						Shown with ≈ in the log
					</span>
				</span>
				<SwitchControl
					id={`${id}-estimate`}
					checked={estimated}
					onCheckedChange={setEstimated}
				/>
			</label>
			<HiddenSubmit />
			<SheetFooter el={footer}>
				<Button
					type="button"
					size="lg"
					className="h-11 w-full"
					disabled={busy || offline || !kcal.trim()}
					onClick={() => void add()}
				>
					{offline ? "Offline" : `Add to ${MEAL_LABEL[meal]}`}
				</Button>
			</SheetFooter>
		</form>
	);
}
