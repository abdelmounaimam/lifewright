// One transaction, to correct: its category (with "Also for future payments", which becomes a rule),
// a note, whether it repays the loan, "Exceptional". The bank's raw description is one plain meta line under
// the amount, never interpreted (it comes from outside). In a sheet on a phone, in the side panel on a
// desktop. The category is a second view swapped in place (title "Category", "‹ merchant" back): a tap
// on a category saves it, swaps back to the detail and toasts an Undo. The view state lives in
// useTxDetailState so the sheet that holds the detail can set its title and back button. The note saves
// itself (blur, or the sheet closing), so closing never asks.

import { useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Figure } from "@lifewright/ui/figure";
import { fieldClass, FormField } from "@lifewright/ui/form";
import { SheetActions } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import { SelectField } from "@lifewright/ui/select-field";
import { SwitchControl } from "@lifewright/ui/switch";
import { Textarea } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { Well } from "@lifewright/ui/well";
import { ChevronRightIcon, SparkleIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { CategoryCode } from "#/bank/categorize";
import { isDerivedPocket, takesPocket } from "#/bank/pockets";
import { isFromFile, isWritten } from "#/bank/written";
import type { AccountRow, TxRow } from "#/finance/contract";
import { actions } from "#/lib/actions";
import { figureParts } from "#/lib/amounts";
import { categoryLabel, envelopeLabel } from "#/lib/categories";
import { inCurrency } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { CategoryPicker } from "../form";
import { EnvelopeGlyph } from "../icons";
import { WrittenActions } from "./line-sheet";

export function needsReview(t: TxRow) {
	return (
		!t.userCategorized &&
		!t.internalTransfer &&
		(t.category === "OTHER" || t.confidence < 0.5)
	);
}

/**
 * Which view of a transaction is showing: the detail, or its category list. Held by the parent so its
 * sheet can follow: `sheet` gives the title, the "‹ merchant" back button and the fade key. The note
 * saves itself (on blur, and when the detail unmounts), so the sheet never asks before closing. A
 * transaction to review opens on its categories.
 */
export function useTxDetailState(tx: TxRow | null) {
	const [pick, setPick] = useState<{ id: string; on: boolean } | null>(null);
	const txRef = useRef(tx);
	txRef.current = tx;
	// closed: the next opening starts from the transaction again
	useEffect(() => {
		if (!tx) setPick(null);
	}, [tx]);
	const picking = tx ? (pick?.id === tx.id ? pick.on : needsReview(tx)) : false;
	const setPicking = useCallback((on: boolean) => {
		const t = txRef.current;
		if (t) setPick({ id: t.id, on });
	}, []);
	const sheet = {
		title: picking ? "Category" : (tx?.merchant ?? ""),
		onBack: picking ? () => setPicking(false) : undefined,
		backLabel: picking ? tx?.merchant : undefined,
		bodyKey: tx ? `${tx.id}:${picking ? "category" : "detail"}` : undefined,
	};
	// kept for the screens that still call it before closing: nothing to discard any more
	const close = () => {};
	return { picking, setPicking, sheet, close };
}
export type TxDetailState = ReturnType<typeof useTxDetailState>;

export function TxDetail({
	tx,
	accounts,
	onChange,
	onRemoved,
	compact,
	state: given,
	onCommit,
	footerSlot,
	onPickingChange,
}: {
	tx: TxRow;
	accounts: AccountRow[];
	/** the updated row after a write (the list shows it at once) */
	onChange: (t: TxRow) => void;
	/** a line that was written here is gone */
	onRemoved: (id: string) => void;
	compact?: boolean;
	/** the view state, held by the parent's sheet (useTxDetailState); without it the detail keeps its own */
	state?: TxDetailState;
	/** after a category is saved from the list (a review queue moves on to the next line); `rule` when
	 *  it was also saved for the merchant's other payments */
	onCommit?: (t: TxRow, rule: boolean) => void;
	/** a parent that does not hold the state: its sheet footer, where the list's Cancel goes */
	footerSlot?: HTMLElement | null;
	/** a parent that does not hold the state: told when the category list shows */
	onPickingChange?: (picking: boolean) => void;
}) {
	const id = useId();
	const format = useFormat();
	const { formatDay } = format;
	const { repays: loan } = useShown();
	const { run, busy } = useWrite();
	const own = useTxDetailState(tx);
	const state = given ?? own;
	const { picking, setPicking } = state;
	const [always, setAlways] = useState(true);
	const [note, setNote] = useState(tx.note ?? "");

	// another transaction picked: start over from its values
	useEffect(() => {
		setNote(tx.note ?? "");
		setAlways(true);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset per transaction, not per edit
	}, [tx.id]);

	useEffect(() => onPickingChange?.(picking), [picking, onPickingChange]);

	// A typed note is never lost: it saves when the field loses focus, when another transaction is
	// picked, and when the sheet closes (this detail unmounts), whichever way it closes. `saved` is the
	// note the server has.
	const latest = useRef({ txId: tx.id, note: tx.note ?? "" });
	latest.current.note = note;
	const saved = useRef(tx.note ?? null);
	const flushNote = useRef<() => void>(() => {});
	flushNote.current = () => {
		const { txId, note: typed } = latest.current;
		const next = typed.trim() || null;
		const before = saved.current;
		if (next === before) return;
		saved.current = next;
		void save(() => actions.setNote({ txId, note: next })).then((r) => {
			// failed (the toast said why): the next blur tries again
			if (!r && saved.current === next) saved.current = before;
		});
	};
	useEffect(() => {
		latest.current = { txId: tx.id, note: tx.note ?? "" };
		saved.current = tx.note ?? null;
		return () => flushNote.current();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- per transaction; the cleanup saves the one left
	}, [tx.id]);

	const save = async <T extends TxRow>(
		fn: () => Promise<T>,
		success?: string,
	) => {
		const r = await run(fn, { success });
		if (r) onChange(r);
		return r;
	};

	// a tap on a category saves it at once, then the detail comes back with a way to undo. The same
	// category already chosen by hand, with no rule asked, is only a way back.
	const commit = async (code: CategoryCode) => {
		if (code === tx.category && tx.userCategorized && !always) {
			setPicking(false);
			return;
		}
		const before = tx.category;
		const txId = tx.id;
		const rule = always;
		const r = await run(
			() => actions.categorize({ txId, category: code, always: rule }),
			{
				// the merchant is the sheet's title: the toast only says the category and its reach
				success: rule
					? `${categoryLabel(code)}, from now on`
					: `${categoryLabel(code)}, this line`,
				// everything back as it was: with a rule, the rule returns to the old category and takes
				// the same past lines with it, so Today's figures come back too
				undo: () =>
					actions
						.categorize({ txId, category: before, always: rule })
						.then(onChange),
				undone: `Back to ${categoryLabel(before)}`,
			},
		);
		if (!r) return;
		onChange(r);
		setPicking(false);
		onCommit?.(r, rule);
	};

	if (picking)
		return (
			<div className="flex flex-col gap-4">
				{/* asked before the list: the rule goes with the tap, visible at the time */}
				<Well className="overflow-hidden p-0">
					<label
						htmlFor={`${id}-always`}
						className="pressable flex min-h-13 cursor-pointer items-center gap-3 px-3 py-2.5"
					>
						<span className="line-clamp-2 min-w-0 flex-1 break-words text-body leading-snug">
							Also for future {tx.merchant} payments
						</span>
						<SwitchControl
							id={`${id}-always`}
							checked={always}
							onCheckedChange={setAlways}
						/>
					</label>
				</Well>
				<CategoryPicker value={tx.category} onPick={commit} disabled={busy} />
				{/* a parent that holds no state has no "‹ merchant" button: Cancel in its footer instead */}
				{!given && footerSlot
					? createPortal(
							<SheetActions
								secondary={
									<Button
										size="lg"
										variant="quiet"
										onClick={() => setPicking(false)}
									>
										Cancel
									</Button>
								}
							/>,
							footerSlot,
						)
					: null}
			</div>
		);

	const written = isWritten(tx);
	const account = accounts.find((a) => a.id === tx.accountId);
	// money back from a Pocket the bank does not name ("To EUR"): the person says which
	const pockets = takesPocket(tx) ? accounts.filter(isDerivedPocket) : [];
	const picked = pockets.find((a) => a.id === tx.pocketId);
	const income = tx.amountCents > 0;
	const lineFormat = inCurrency(format, tx.currency);
	const foreign = lineFormat !== format;

	// under the category: the envelope it counts in, unless the names say the same thing ("Groceries"
	// in Groceries); "Check this" only when the guess is weak
	const envelopeName = tx.internalTransfer
		? "Between your accounts, not spending"
		: tx.envelope && envelopeLabel(tx.envelope) !== categoryLabel(tx.category)
			? envelopeLabel(tx.envelope)
			: null;
	const unsure =
		!tx.userCategorized && !tx.internalTransfer && tx.confidence < 0.5;
	const categoryLine = [envelopeName, unsure ? "Check this" : null]
		.filter(Boolean)
		.join(" · ");
	// the bank's own words, verbatim: one meta line under the figure, left out when it only repeats the
	// merchant (the sheet's title)
	const same = (x: string) =>
		x.toLowerCase() === tx.merchant.trim().toLowerCase();
	const bankText = [tx.description, tx.counterparty]
		.map((x) => x?.trim())
		.filter((x): x is string => Boolean(x) && !same(x as string))
		.filter((x, i, all) => all.indexOf(x) === i)
		.join(" · ");

	return (
		<div className={cn("flex flex-col gap-5", compact && "gap-4")}>
			{/* no captions over the blocks: each row says what it is */}
			<div className="flex flex-col gap-1">
				<Figure
					{...figureParts(
						lineFormat.money(tx.amountCents, { signed: income }),
						lineFormat,
					)}
					tone={income ? "positive" : undefined}
				/>
				<p className="text-meta text-muted-foreground">
					{formatDay(tx.bookingDate, true)}
					{tx.status === "pending" ? " · Pending" : ""}
					{account ? ` · ${account.name}` : ""}
					{written
						? isFromFile(tx)
							? " · From a file of your bank"
							: " · Written here"
						: ""}
					{foreign ? " · Not counted, in another currency" : ""}
				</p>
				{/* untrusted text from the bank: shown verbatim as text, never as markup or a link */}
				{bankText ? (
					<p className="break-words text-meta text-muted-foreground">
						{bankText}
					</p>
				) : null}
			</div>

			<section aria-label="Category">
				{/* the whole row is the way in: no separate "Change" link */}
				<Well className="overflow-hidden p-0">
					<ButtonBase
						type="button"
						onClick={() => setPicking(true)}
						aria-label={`Category: ${categoryLabel(tx.category)}. Change`}
						className="pressable flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted"
					>
						<EnvelopeGlyph category={tx.category} className="size-9" />
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="font-medium text-body">
								{categoryLabel(tx.category)}
							</span>
							{categoryLine ? (
								<span
									className={`text-meta ${unsure ? "text-caution" : "text-muted-foreground"}`}
								>
									{categoryLine}
								</span>
							) : null}
						</span>
						<ChevronRightIcon
							className="size-4 shrink-0 text-muted-foreground"
							aria-hidden="true"
						/>
					</ButtonBase>
				</Well>
			</section>

			{pockets.length ? (
				<div data-agent-confirm="Says which pocket this money came from">
					<FormField
						label="From which pocket"
						htmlFor={`${id}-pocket`}
						hint={
							picked
								? undefined
								: "The bank does not say. Pick it so its balance is right."
						}
					>
						<SelectField
							id={`${id}-pocket`}
							value={picked?.id ?? ""}
							onChange={(v) => {
								if (busy || v === (picked?.id ?? "")) return;
								void save(
									() => actions.setPocket({ txId: tx.id, pocketId: v || null }),
									v ? "Pocket saved" : "Pocket not known",
								);
							}}
							options={[
								{ value: "", label: "Not known" },
								...pockets.map((a) => ({ value: a.id, label: a.name })),
							]}
						/>
					</FormField>
				</div>
			) : null}

			<div>
				<label htmlFor={`${id}-note`} className="sr-only">
					Note
				</label>
				{/* the one field style of the app; it saves itself when left */}
				<Textarea
					id={`${id}-note`}
					value={note}
					onChange={(e) => setNote(e.target.value)}
					onBlur={() => flushNote.current()}
					placeholder={
						tx.category === "CASH"
							? "What was the cash for? One word is enough"
							: "Add a note"
					}
					rows={2}
					maxLength={280}
					className={cn(
						fieldClass,
						"h-auto min-h-14 py-3 md:text-base lg:pointer-fine:h-auto",
					)}
				/>
			</div>

			<Well as="section" className="overflow-hidden p-0">
				<RowList as="div" inset={60}>
					{loan ? (
						<label
							htmlFor={`${id}-debt`}
							className="pressable flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2.5"
						>
							<EnvelopeGlyph icon="handshake" className="size-9" />
							<span className="flex min-w-0 flex-1 flex-col gap-0.5">
								<span className="text-body">To {loan}</span>
								<span className="text-meta text-muted-foreground">
									Counts as paid to {loan}
								</span>
							</span>
							<SwitchControl
								id={`${id}-debt`}
								checked={tx.isDebtRepayment}
								readOnly={busy}
								onCheckedChange={(v) =>
									void save(
										() =>
											actions.markDebtRepayment({
												txId: tx.id,
												isDebtRepayment: v,
											}),
										v ? `Counted as paid to ${loan}` : `No longer to ${loan}`,
									)
								}
							/>
						</label>
					) : null}
					<label
						htmlFor={`${id}-exc`}
						className="pressable flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2.5"
					>
						<span
							aria-hidden="true"
							className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground"
						>
							<SparkleIcon className="size-4" />
						</span>
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="text-body">Exceptional</span>
							<span className="text-meta text-muted-foreground">
								Left out of the savings rate
							</span>
						</span>
						<SwitchControl
							id={`${id}-exc`}
							checked={tx.exceptional}
							readOnly={busy}
							onCheckedChange={(v) =>
								void save(
									() => actions.setExceptional({ txId: tx.id, exceptional: v }),
									v ? "Marked exceptional" : "Back to a regular transaction",
								)
							}
						/>
					</label>
				</RowList>
			</Well>

			{written ? (
				<WrittenActions tx={tx} onChange={onChange} onRemoved={onRemoved} />
			) : null}
		</div>
	);
}
