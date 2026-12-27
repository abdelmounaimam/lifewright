// Writing an expense or an income by hand, and changing one that was written here (or read from a file of
// the bank). A line of the bank is never offered this: it stays as the bank sent it.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import {
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { useEffect, useId, useState } from "react";

import type { EnvelopeId, TxRow } from "#/finance/contract";
import { actions } from "#/lib/actions";
import { useFormat } from "#/lib/use-format";

import { EnvelopeSelect, MoneyInput } from "../form";

type Kind = "expense" | "income";

/** What the form needs of a line to change it. */
export type WrittenLine = Pick<
	TxRow,
	"id" | "merchant" | "description" | "amountCents" | "bookingDate" | "category"
>;

/** The fields and the save, for the sheet and for the detail of a line. `line`: the one to change. */
function useLineForm(line: WrittenLine | null, onSaved: (t?: TxRow) => void) {
	const id = useId();
	const { run, busy } = useWrite();
	const { parseAmount, centsToInput } = useFormat();
	const today = dayIn(useViewer().timeZone);
	const start = {
		kind: (line && line.amountCents > 0 ? "income" : "expense") as Kind,
		amount: line ? centsToInput(Math.abs(line.amountCents)) : "",
		label: line?.description ?? "",
		envelope: "" as EnvelopeId | "",
		day: line?.bookingDate ?? today,
	};
	const [f, setF] = useState(start);
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"amount" | "label" | "day"
	>();
	const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => {
		setF((old) => ({ ...old, [key]: value }));
		if (key === "amount" || key === "label" || key === "day") clear(key);
	};
	const dirty = (Object.keys(f) as (keyof typeof f)[]).some(
		(k) => f[k] !== start[k],
	);
	const clean = () => {
		setF(start);
		reset();
	};

	const submit = async () => {
		const cents = parseAmount(f.amount);
		if (
			!check({
				amount: !cents && "Type the amount, like 12.",
				label: !f.label.trim() && "Say what it was, like “Bakery”.",
				day: !f.day
					? "Pick the day."
					: f.day > today
						? "This day is still to come. Settings, Bank, has a place for what you expect."
						: null,
			}) ||
			!cents
		)
			return;
		const said = { kind: f.kind, amountCents: cents, day: f.day };
		if (line) {
			const saved = await run(
				() =>
					actions.editLine({ ...said, txId: line.id, label: f.label.trim() }),
				{ success: "Corrected" },
			);
			if (saved) onSaved(saved);
			return;
		}
		const saved = await run(
			() =>
				actions.recordManual({
					...said,
					label: f.label.trim(),
					envelope: f.kind === "expense" ? f.envelope || null : null,
					note: null,
				}),
			{
				success: f.kind === "expense" ? "Expense written" : "Income written",
				undo: (m) => actions.removeLines([m.id]),
				undone: "Line removed",
			},
		);
		if (saved) {
			clean();
			onSaved();
		}
	};

	const fields = (
		<form
			ref={formRef}
			noValidate
			className="flex flex-col gap-5"
			onSubmit={(e) => {
				e.preventDefault();
				void submit();
			}}
		>
			<Segmented
				name={`${id}-kind`}
				label="Expense or income"
				value={f.kind}
				onChange={(v) => set("kind", v)}
				options={[
					{ value: "expense", label: "Expense" },
					{ value: "income", label: "Income" },
				]}
			/>
			<FormField label="Amount" htmlFor={`${id}-amount`} error={errors.amount}>
				<MoneyInput
					id={`${id}-amount`}
					large
					value={f.amount}
					onChange={(v) => set("amount", v)}
					invalid={Boolean(errors.amount)}
				/>
			</FormField>
			<FormField label="What" htmlFor={`${id}-label`} error={errors.label}>
				<InputBase
					id={`${id}-label`}
					value={f.label}
					maxLength={120}
					onChange={(e) => set("label", e.target.value)}
					{...invalidProps(`${id}-label`, errors.label)}
					placeholder={f.kind === "expense" ? "Bakery" : "Sold my bike"}
					className={fieldClass}
				/>
			</FormField>
			{/* once written, its category is changed where every line's is: the row above in the detail */}
			{f.kind === "expense" && !line ? (
				<FormField label="Envelope" htmlFor={`${id}-env`}>
					<EnvelopeSelect
						id={`${id}-env`}
						value={f.envelope}
						onChange={(v) => set("envelope", v)}
						none="Sort it for me"
					/>
				</FormField>
			) : null}
			<FormField label="Date" htmlFor={`${id}-day`} error={errors.day}>
				<InputBase
					id={`${id}-day`}
					type="date"
					max={today}
					value={f.day}
					onChange={(e) => set("day", e.target.value)}
					{...invalidProps(`${id}-day`, errors.day)}
					className={fieldClass}
				/>
			</FormField>
			<HiddenSubmit />
		</form>
	);
	return {
		fields,
		submit,
		busy,
		dirty,
		clean,
		ready: Boolean(parseAmount(f.amount)),
	};
}

/** Removes a written line, with a way back: the same line, written again. */
function useRemoveLine(onRemoved: (id: string) => void) {
	const { run, busy } = useWrite();
	const remove = async (line: WrittenLine) => {
		const gone = await run(() => actions.removeLines([line.id]), {
			success: "Line removed",
			undo: () =>
				actions.recordManual({
					kind: line.amountCents > 0 ? "income" : "expense",
					label: line.description,
					amountCents: Math.abs(line.amountCents),
					day: line.bookingDate,
					envelope: null,
					category: line.category,
					note: null,
				}),
			undone: "Line back",
		});
		if (gone) onRemoved(line.id);
	};
	return { remove, busy };
}

function RemoveButton({
	line,
	onRemoved,
}: {
	line: WrittenLine;
	onRemoved: (id: string) => void;
}) {
	const { remove, busy } = useRemoveLine(onRemoved);
	return (
		<Button
			variant="quiet"
			size="lg"
			className="-ml-3 h-11 self-start px-3 text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
			disabled={busy}
			data-agent-confirm="Removes a line the person wrote"
			onClick={() => void remove(line)}
		>
			Remove
		</Button>
	);
}

/** The sheet that writes a line, or changes `line`. Give it a `key` per line. */
export function LineSheet({
	open,
	onOpenChange,
	line = null,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	line?: WrittenLine | null;
}) {
	const form = useLineForm(line, () => onOpenChange(false));
	return (
		<ResponsiveSheet
			open={open}
			dirty={form.dirty}
			onOpenChange={(o) => {
				onOpenChange(o);
				if (!o) form.clean();
			}}
			title={line ? "Correct this line" : "Write a line"}
			description={
				line ? undefined : "An expense or an income, counted like any other."
			}
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							disabled={
								form.busy || !form.ready || Boolean(line && !form.dirty)
							}
							data-agent-confirm={
								line
									? "Changes a written line"
									: "Writes an expense or an income"
							}
							onClick={() => void form.submit()}
						>
							{line ? "Save" : "Write"}
						</Button>
					}
				/>
			}
		>
			<div className="flex flex-col gap-4">
				{form.fields}
				{line ? (
					<RemoveButton line={line} onRemoved={() => onOpenChange(false)} />
				) : null}
			</div>
		</ResponsiveSheet>
	);
}

/** At the end of a written line's detail: correct it in place, or remove it. */
export function WrittenActions({
	tx,
	onChange,
	onRemoved,
}: {
	tx: TxRow;
	onChange: (t: TxRow) => void;
	onRemoved: (id: string) => void;
}) {
	const [open, setOpen] = useState(false);
	// another line shown in the same place starts closed
	useEffect(() => setOpen(false), [tx.id]);
	if (open)
		return (
			<Correction
				key={tx.id}
				tx={tx}
				onDone={(t) => {
					if (t) onChange(t);
					setOpen(false);
				}}
			/>
		);
	return (
		<div className="flex items-center justify-between gap-3">
			<RemoveButton line={tx} onRemoved={onRemoved} />
			<Button variant="outline" className="h-11" onClick={() => setOpen(true)}>
				Correct
			</Button>
		</div>
	);
}

function Correction({
	tx,
	onDone,
}: {
	tx: TxRow;
	onDone: (t?: TxRow) => void;
}) {
	const form = useLineForm(tx, onDone);
	return (
		<section aria-label="Correct this line" className="flex flex-col gap-5">
			{form.fields}
			<div className="flex justify-end gap-2">
				<Button variant="quiet" className="h-11" onClick={() => onDone()}>
					Cancel
				</Button>
				<Button
					className="h-11"
					disabled={form.busy || !form.ready || !form.dirty}
					data-agent-confirm="Changes a written line"
					onClick={() => void form.submit()}
				>
					Save
				</Button>
			</div>
		</section>
	);
}
