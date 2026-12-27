// The questions that a rule cannot work without, asked where the offers come once a company is followed.
// Nothing is an answer too: it is not asked again.

import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import {
	areaClass,
	fieldClass,
	FormField,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { TextareaBase } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { useId } from "react";

import type { Asked } from "#/jobs/contract";
import { amountOf } from "#/jobs/engine/amount";
import { notLeftOut } from "#/jobs/words";
import { useKept } from "#/lib/kept";
import { setSearch } from "#/server/api.functions";

import { linesOf } from "../form";

const EMPTY: Record<Asked, string> = { work: "", places: "", payFloor: "" };

export function MissingRules({ missing }: { missing: readonly Asked[] }) {
	const id = useId();
	const { currency } = useViewer();
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<"payFloor">();
	const [form, setForm, forget] = useKept("missing-rules", EMPTY);
	const save = async () => {
		const payFloor = amountOf(form.payFloor);
		if (
			!check({
				payFloor: Number.isNaN(payFloor) && "An amount for a year, like 45000.",
			})
		)
			return;
		const said = {
			work: linesOf(form.work),
			places: linesOf(form.places),
			payFloor,
		};
		const done = await run(
			() =>
				setSearch({
					data: Object.fromEntries(missing.map((k) => [k, said[k]])),
				}),
			{
				success: "Saved. The next look follows it.",
				undo: (was) => setSearch({ data: was }),
			},
		);
		if (done) forget();
	};
	const lines = (key: "work" | "places", label: string, hint: string) =>
		missing.includes(key) ? (
			<FormField htmlFor={`${id}-${key}`} label={label} hint={hint}>
				<TextareaBase
					id={`${id}-${key}`}
					value={form[key]}
					onChange={(e) => setForm({ ...form, [key]: e.target.value })}
					className={cn(areaClass, "min-h-11")}
				/>
			</FormField>
		) : null;
	return (
		<Card
			title="Which offers should come here?"
			description={`Until you say it, ${notLeftOut(missing)}.`}
		>
			<form
				ref={formRef}
				className="flex flex-col gap-4"
				onSubmit={(e) => {
					e.preventDefault();
					void save();
				}}
			>
				{lines("work", "The work", "Job titles in your words, one per line.")}
				{lines(
					"places",
					"Where",
					"Towns, regions or countries, one per line. Empty: anywhere.",
				)}
				{missing.includes("payFloor") ? (
					<FormField
						htmlFor={`${id}-floor`}
						label={`The pay under which you do not move, in ${currency}`}
						hint="For a year, before tax. Empty: no floor."
						error={errors.payFloor}
					>
						<InputBase
							id={`${id}-floor`}
							inputMode="decimal"
							autoComplete="off"
							value={form.payFloor}
							onChange={(e) => {
								setForm({ ...form, payFloor: e.target.value });
								clear("payFloor");
							}}
							className={fieldClass}
							{...invalidProps(`${id}-floor`, errors.payFloor)}
						/>
					</FormField>
				) : null}
				<Button
					type="submit"
					size="lg"
					disabled={busy}
					className="self-start px-4"
				>
					Save
				</Button>
			</form>
		</Card>
	);
}
