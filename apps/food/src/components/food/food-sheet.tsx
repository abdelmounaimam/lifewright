// A food opened outside the add sheet (Foods tab): the same product content (FoodPanel) to add it to
// a meal, its Edit values (the label form swapped in place), and Delete for their own foods (past lines
// keep their values). A food some saved meals use asks first ("Used in 2 saved meals: Porridge, Wrap"); every
// delete has Undo (restoreFood). The title is their short name (aka) once the food is loaded.

import { useViewer } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { useCallback, useEffect, useState } from "react";

import { ResponsiveSheet, SheetActions } from "#/components/kit/sheet";
import type { Day, FoodDetail, Meal } from "#/food/contract";

import { useFood, useOffline, useWrite } from "./actions";
import { suggestion } from "./bits";
import { FoodPanel, type LabelPrefill } from "./food-panel";
import { LabelForm } from "./label-form";
import { plural } from "./ops";
import { SheetFooter } from "./sheet-footer";

/** `mine`: listed in their foods (FoodsView.mine: custom foods, foods with units of their own, foods
 * of their saved meals). Only a custom food can be deleted. */
export type OpenFood = { id: string; name: string; mine: boolean };

export function FoodSheet({
	food,
	onClose,
	today,
}: {
	food: OpenFood | null;
	onClose: () => void;
	today: Day;
}) {
	const { timeZone } = useViewer();
	const [shown, setShown] = useState<OpenFood | null>(food);
	const [edit, setEdit] = useState<LabelPrefill | null>(null);
	const [loaded, setLoaded] = useState<FoodDetail | null>(null);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [meal, setMeal] = useState<Meal>("breakfast");
	const [day, setDay] = useState<Day>(today);
	const [dirty, setDirty] = useState(false);
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	useEffect(() => {
		if (!food) return;
		const s = suggestion(timeZone);
		setShown(food);
		setEdit(null);
		setLoaded(null);
		setConfirmDelete(false);
		setMeal(s.meal);
		setDay(s.day);
		setDirty(false);
	}, [food, timeZone]);
	const onDirty = useCallback((d: boolean) => setDirty(d), []);
	const onLoaded = useCallback((d: FoodDetail) => setLoaded(d), []);
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const name =
		(loaded?.food.id === shown?.id
			? loaded?.food.aka || loaded?.food.name
			: undefined) ??
		shown?.name ??
		"";
	const usedIn =
		loaded?.food.id === shown?.id ? (loaded?.usedInMeals ?? []) : [];
	const remove = async () => {
		if (!shown) return;
		const id = shown.id;
		onClose();
		await run(() => svc.deleteFood(id), {
			success: `Deleted ${name}. Past entries keep their values.`,
			undo: () => svc.restoreFood(id),
			undone: "Food restored",
		});
	};
	return (
		<ResponsiveSheet
			open={food !== null}
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			title={edit ? "Edit values" : confirmDelete ? `Delete ${name}?` : name}
			onBack={
				edit
					? () => {
							setEdit(null);
							setDirty(false);
						}
					: confirmDelete
						? () => setConfirmDelete(false)
						: undefined
			}
			backLabel={name}
			bodyKey={edit ? "edit" : confirmDelete ? "delete" : "food"}
			// only Edit values guards closing: a quantity on a food not yet added is not worth a question,
			// so Back, X and swipe leave the food silently
			dirty={edit !== null && dirty}
			footer={<div ref={setFooter} />}
		>
			{!shown ? null : edit ? (
				<LabelForm
					prefill={edit}
					footer={footer}
					onDirty={onDirty}
					onSaved={(f) => {
						setEdit(null);
						setDirty(false);
						setShown({ id: f.id, name: f.aka || f.name, mine: true });
					}}
				/>
			) : confirmDelete ? (
				<div className="flex flex-col gap-2">
					<p className="text-pretty text-body">
						Used in {plural(usedIn.length, "saved meal")}: {usedIn.join(", ")}.
						Delete anyway?
					</p>
					<p className="text-pretty text-meta text-muted-foreground">
						Past entries keep their values. You can undo right after.
					</p>
					<SheetFooter el={footer}>
						<SheetActions
							secondary={
								<Button
									variant="quiet"
									size="lg"
									className="-ml-3 h-11 px-3"
									onClick={() => setConfirmDelete(false)}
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
									onClick={() => void remove()}
								>
									Delete anyway
								</Button>
							}
						/>
					</SheetFooter>
				</div>
			) : (
				<div className="flex flex-col gap-5">
					<FoodPanel
						id={shown.id}
						mine={shown.mine}
						day={day}
						meal={meal}
						today={today}
						onDay={setDay}
						onMeal={setMeal}
						footer={footer}
						onDirty={onDirty}
						onLoaded={onLoaded}
						onAdded={() => {
							setDirty(false);
							onClose();
						}}
						onEdit={(p) => {
							setDirty(false);
							setEdit(p);
						}}
					/>
					{shown.id.startsWith("custom:") ? (
						<div>
							<Button
								variant="quiet"
								size="sm"
								disabled={busy || offline}
								className="-ml-2.5 text-destructive hover:bg-destructive/8 active:bg-destructive/10 pointer-coarse:-ml-3.5 dark:text-destructive"
								onClick={() => {
									// saved meals use it: say which, and ask first
									if (usedIn.length > 0) setConfirmDelete(true);
									else void remove();
								}}
							>
								Delete food
							</Button>
						</div>
					) : null}
				</div>
			)}
		</ResponsiveSheet>
	);
}
