// The controls that only finance has: an amount in the person's currency, an envelope picker, a category
// picker (grouped by envelope, a tap picks).

import { ButtonBase } from "@lifewright/ui/button";
import { NumberInput } from "@lifewright/ui/number-input";
import { RowList } from "@lifewright/ui/rows";
import { SelectField } from "@lifewright/ui/select-field";
import { cn } from "@lifewright/ui/utils";
import { Well } from "@lifewright/ui/well";
import { CheckIcon } from "lucide-react";

import type { CategoryCode } from "#/bank/categorize";
import { ENVELOPES, type EnvelopeId, type Shown } from "#/finance/contract";
import { categoryGroups, categoryLabel } from "#/lib/categories";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { EnvelopeGlyph } from "./icons";

/** An amount as it is typed, with the symbol on the side the locale writes it. parseAmount reads it. */
export function MoneyInput({
	value,
	onChange,
	...props
}: Omit<
	React.ComponentProps<typeof NumberInput>,
	"unit" | "unitFirst" | "onBlur"
>) {
	const { symbol, symbolFirst, parseAmount, centsToInput } = useFormat();
	return (
		<NumberInput
			{...props}
			unit={symbol}
			unitFirst={symbolFirst}
			value={value}
			onChange={onChange}
			// left, a typed amount reads like every amount around it: "1805" becomes "1,805", "12.5"
			// becomes "12.50" (a slip stays as typed, for the form's error to point at)
			onBlur={() => {
				const cents = parseAmount(value);
				if (cents === null) return;
				const grouped = centsToInput(cents);
				if (grouped !== value) onChange(grouped);
			}}
		/>
	);
}

/** Envelope picker; `filter` limits the kinds offered, `none` adds an empty first option. */
export function EnvelopeSelect({
	id,
	value,
	onChange,
	none,
	filter,
	exclude,
}: {
	id?: string;
	value: EnvelopeId | "";
	onChange: (v: EnvelopeId | "") => void;
	none?: string;
	filter?: (e: (typeof ENVELOPES)[number]) => boolean;
	exclude?: EnvelopeId;
}) {
	return (
		<SelectField
			id={id}
			value={value}
			onChange={onChange}
			options={[
				...(none === undefined ? [] : [{ value: "" as const, label: none }]),
				...ENVELOPES.filter(
					(e) => (filter ? filter(e) : true) && e.id !== exclude,
				).map((e) => ({ value: e.id, label: e.label })),
			]}
		/>
	);
}

/** The picker's groups, each under its envelope's name: the three fixed envelopes as one "Fixed
 *  charges" group (as Month and Activity name them), the others in plan order, then "Not spending".
 *  "Uncategorised" is left out: it comes last, alone. */
function pickerGroups(shown: Shown) {
	const all = categoryGroups(shown);
	const fixed = new Set<string>(
		ENVELOPES.filter((e) => e.kind === "fixed").map((e) => e.label),
	);
	return [
		{
			label: "Fixed charges",
			codes: all.filter((g) => fixed.has(g.label)).flatMap((g) => g.codes),
		},
		...all.filter((g) => !fixed.has(g.label) && !g.codes.includes("OTHER")),
	].filter((g) => g.codes.length > 0);
}

/**
 * The category picker: inset grouped lists, each under the name of the envelope it counts in ("Fixed
 * charges", "Groceries", "Personal & shopping"...), then "Uncategorised" last and alone. A tap picks:
 * the caller commits it at once, there is no Save. Buttons, not radios, so an arrow key never commits
 * by accident; the current one carries a check.
 */
export function CategoryPicker({
	value,
	onPick,
	disabled,
}: {
	value: CategoryCode;
	onPick: (c: CategoryCode) => void;
	disabled?: boolean;
}) {
	const shown = useShown();
	const option = (code: CategoryCode) => {
		const checked = value === code;
		return (
			<ButtonBase
				key={code}
				type="button"
				disabled={disabled}
				aria-current={checked || undefined}
				onClick={() => onPick(code)}
				className="pressable flex min-h-13 w-full cursor-pointer items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 disabled:cursor-default"
			>
				<EnvelopeGlyph
					category={code}
					className={cn("size-9", checked && "bg-primary-soft text-primary")}
				/>
				<span
					className={`min-w-0 flex-1 text-body leading-tight ${checked ? "font-medium" : ""}`}
				>
					{categoryLabel(code)}
				</span>
				{checked ? (
					<CheckIcon
						className="size-4 shrink-0 text-primary"
						aria-hidden="true"
						strokeWidth={2.5}
					/>
				) : null}
			</ButtonBase>
		);
	};
	// the line starts at the text column: 12 px padding, the 36 px tile, 12 px gap
	const list = (codes: CategoryCode[]) => (
		<Well className="overflow-hidden p-0">
			<RowList as="div" inset={60}>
				{codes.map(option)}
			</RowList>
		</Well>
	);
	return (
		<div className="flex flex-col gap-4">
			{pickerGroups(shown).map((g) => (
				<section
					key={g.label}
					aria-label={g.label}
					className="flex flex-col gap-1.5"
				>
					<h3 className="px-3 font-medium text-caption text-muted-foreground">
						{g.label}
					</h3>
					{list(g.codes)}
				</section>
			))}
			{list(["OTHER"])}
		</div>
	);
}
