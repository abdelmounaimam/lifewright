// List rows of foods and saved meals (the add sheet, the Foods tab): the whole row opens it, a 44 px
// + on the right adds it at once with its last quantity (a check shows for a moment after).

import { plural } from "@lifewright/app/numbers";
import { ButtonBase } from "@lifewright/ui/button";
import { cn } from "@lifewright/ui/utils";
import { CheckIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Nums } from "#/components/kit/nums";
import type { FoodHit, SavedMealView } from "#/food/contract";
import { useFormat } from "#/lib/use-format";

import { MEAL_LABEL, macroLine, StateChip, sourceWord } from "./bits";
import { brandAfter, hitMeta } from "./ops";

export { nameHasBrand } from "./ops";

type Pad = "sheet" | "card";
const PAD: Record<Pad, string> = {
	sheet: "pl-5 lg:pl-6",
	card: "pl-4 sm:pl-5",
};

/** The section label over a list in a sheet or a card ("Recent at lunch"). */
export function ListLabel({
	children,
	action,
	className,
}: {
	children: React.ReactNode;
	action?: React.ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex min-h-8 items-center justify-between gap-3 pt-2",
				className,
			)}
		>
			<h3 className="font-medium text-meta text-muted-foreground">
				{children}
			</h3>
			{action}
		</div>
	);
}

/** A "+" that turns into a check for a moment once it worked. */
function AddButton({
	label,
	onAdd,
	disabled = false,
}: {
	label: string;
	onAdd: () => unknown;
	/** offline: adding needs a connection */
	disabled?: boolean;
}) {
	const [done, setDone] = useState(false);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		if (!done) return;
		const t = setTimeout(() => setDone(false), 1600);
		return () => clearTimeout(t);
	}, [done]);
	return (
		<ButtonBase
			type="button"
			aria-label={label}
			disabled={busy || disabled}
			onClick={async () => {
				setBusy(true);
				try {
					const r = await onAdd();
					if (r !== undefined) setDone(true);
				} finally {
					setBusy(false);
				}
			}}
			className="-my-1 grid size-11 shrink-0 place-items-center rounded-full text-primary outline-none transition-colors hover:bg-primary/8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-primary/12 disabled:opacity-50 dark:text-primary-strong"
		>
			{done ? (
				<CheckIcon
					className="size-5 text-positive"
					strokeWidth={2.5}
					aria-hidden="true"
				/>
			) : (
				<PlusIcon className="size-5" strokeWidth={2.25} aria-hidden="true" />
			)}
		</ButtonBase>
	);
}

export function FoodHitRow({
	hit,
	onOpen,
	onAdd,
	addDisabled = false,
	showSource = false,
	pad = "sheet",
	className,
}: {
	hit: FoodHit;
	/** the left padding: a sheet's body (20, 24 px) or a card's (16, 20 px) */
	pad?: Pad;
	onOpen: () => void;
	/** adds at once with the last quantity: only for hits with a last use */
	onAdd?: () => unknown;
	/** the + shows but cannot add (offline) */
	addDisabled?: boolean;
	/** say where it comes from (search results mix sources) */
	showSource?: boolean;
	className?: string;
}) {
	const format = useFormat();
	return (
		<li className={cn("flex items-center gap-1 pr-2", className)}>
			<ButtonBase
				type="button"
				data-nav-row
				onClick={onOpen}
				className={cn(
					"pressable flex min-h-14 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-xl py-2 pr-2 text-left outline-none focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
					PAD[pad],
				)}
			>
				<span className="line-clamp-2 text-body">
					{/* their short name when they have one (the source name is in the food's sheet) */}
					{hit.aka || hit.name}
					{brandAfter(hit.aka || hit.name, hit.brand) ? (
						<span className="text-muted-foreground"> · {hit.brand}</span>
					) : null}
				</span>
				{/* inline text, so the line breaks between parts at 360 px (each part stays whole), never
				    after the chip */}
				<span className="text-meta text-muted-foreground leading-5">
					<StateChip state={hit.state} className="mr-1.5 align-top" />
					{showSource ? <span>{sourceWord(hit.source)} · </span> : null}
					{hitMeta(format, hit)
						.split(" · ")
						.map((part, i) => (
							<span key={part}>
								{i > 0 ? " · " : null}
								<span className="whitespace-nowrap">
									<Nums>{part}</Nums>
								</span>
							</span>
						))}
				</span>
			</ButtonBase>
			{onAdd && hit.lastUse && hit.complete ? (
				<AddButton
					label={`Add ${hit.aka || hit.name}`}
					onAdd={onAdd}
					disabled={addDisabled}
				/>
			) : (
				<ChevronRightIcon
					className="mr-3 size-4 shrink-0 text-subtle-foreground"
					aria-hidden="true"
				/>
			)}
		</li>
	);
}

export function SavedMealRow({
	meal,
	onOpen,
	onAdd,
	addLabel,
	addDisabled = false,
	pad = "sheet",
	className,
}: {
	meal: SavedMealView;
	pad?: Pad;
	onOpen: () => void;
	onAdd?: () => unknown;
	/** the + shows but cannot add (offline) */
	addDisabled?: boolean;
	/** "Add Porridge to Breakfast" */
	addLabel?: string;
	className?: string;
}) {
	const format = useFormat();
	return (
		<li className={cn("flex items-center gap-1 pr-2", className)}>
			<ButtonBase
				type="button"
				data-nav-row
				onClick={onOpen}
				className={cn(
					"pressable flex min-h-14 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-xl py-2 pr-2 text-left outline-none focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
					PAD[pad],
				)}
			>
				<span className="line-clamp-2 text-body">{meal.name}</span>
				<span className="amount text-meta text-muted-foreground">
					{plural(meal.items.length, "item")} · {macroLine(format, meal.totals)}
					{meal.defaultMeal ? ` · ${MEAL_LABEL[meal.defaultMeal]}` : ""}
				</span>
			</ButtonBase>
			{onAdd ? (
				<AddButton
					label={addLabel ?? `Add ${meal.name}`}
					onAdd={onAdd}
					disabled={addDisabled}
				/>
			) : (
				<ChevronRightIcon
					className="mr-3 size-4 shrink-0 text-subtle-foreground"
					aria-hidden="true"
				/>
			)}
		</li>
	);
}
