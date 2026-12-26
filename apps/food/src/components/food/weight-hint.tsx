// What a weight field says when its value is outside WEIGHT_KG: the reason Save stays off once
// they leave the field (never while typing: "8" is on its way to 84.2), and when the point was lost (684
// for 68.4) a one tap chip with the value they meant, at once. Shared by Progress' quick entry and the
// day menu's weight sheet, so both say the same thing.

import { Button } from "@lifewright/ui/button";

import { weightHintText } from "#/food/bounds";
import { NBSP } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { weightHint } from "./weight-check";

export function WeightHint({
	value,
	left,
	onFix,
	id,
	message = true,
}: {
	/** the parsed field value, in the unit they type in (null while empty or not a number) */
	value: number | null;
	/** the field lost focus since the last keystroke: the reason may show */
	left: boolean;
	/** the chip's value, as the field shows it ("68.4") */
	onFix: (typed: string) => void;
	/** the message's id, for the field's aria-describedby */
	id?: string;
	/** false when the field already shows the message (FormField's error): the chip alone */
	message?: boolean;
}) {
	const format = useFormat();
	const { fmtAmount, weightUnit } = format;
	const hint = weightHint(format, value, left);
	const fix = hint.fix;
	const say = message && hint.message;
	if (!say && fix === null) return null;
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
			{say ? (
				<p id={id} role="alert" className="text-pretty text-meta text-negative">
					{weightHintText(format)}
				</p>
			) : null}
			{fix !== null ? (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="amount h-9 rounded-full px-3.5 pointer-coarse:h-11"
					onClick={(e) => {
						onFix(fmtAmount(fix));
						// back to the field, so Enter (or iOS "done") saves at once
						const field = e.currentTarget
							.closest("form")
							?.querySelector<HTMLInputElement>(
								'input[inputmode="decimal"], input',
							);
						requestAnimationFrame(() => field?.focus());
					}}
				>
					{fmtAmount(fix)}
					{NBSP}
					{weightUnit}?
				</Button>
			) : null}
		</div>
	);
}
