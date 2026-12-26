// The loan ("Owed to Sam"), opened from its row on Goals: what is left, against the
// plan at today, the pace, the payments, and a way to record a repayment made outside the bank (cash),
// which counts like a transfer. The form and a cash repayment (where it can be deleted) swap in place
// inside the same sheet, with "‹ Owed to Sam" back to the detail; X closes the whole sheet.

import { dayIn } from "@lifewright/app/dates";
import { RowList, useViewer, useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon, HandshakeIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import type { DebtView, ManualEntry } from "#/finance/contract";
import { actions } from "#/lib/actions";
import { figureParts } from "#/lib/amounts";
import { plural } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { fieldClass, MoneyInput, useFieldErrors } from "../form";
import { FormField, ResponsiveSheet, SheetActions } from "../sheet";
import { Figure, Meter, Money, Row } from "../ui";
import { SHEET_BLEED, StatusLine } from "./goal-sheet";

/**
 * The cash repayment form, swapped in place inside the debt sheet: its body, footer and whether
 * something was typed. `onDone` runs after it is recorded (back to the detail).
 */
function useCashForm({
	active,
	name,
	left,
	onDone,
}: {
	/** the form is on screen: it starts empty each time */
	active: boolean;
	name: string;
	/** what is still owed: a repayment never goes past it */
	left: number;
	onDone: () => void;
}) {
	const id = useId();
	const today = dayIn(useViewer().timeZone);
	const { money, parseAmount, unit } = useFormat();
	/** no cents when there are none */
	const exact = (c: number) => money(c, { cents: c % unit !== 0 });
	const { run, busy } = useWrite();
	const [amount, setAmount] = useState("");
	const [day, setDay] = useState(today);
	const [note, setNote] = useState("");
	const { formRef, errors, check, clear, reset } = useFieldErrors<"amount">();
	useEffect(() => {
		if (!active) return;
		setAmount("");
		setDay(today);
		setNote("");
		reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- midnight passing does not empty the form
	}, [active, reset]);
	const submit = async () => {
		const cents = parseAmount(amount);
		if (
			!check({
				amount: !cents
					? "Type the amount you gave, like 200."
					: cents > left &&
						(left > 0
							? `Only ${exact(left)} is still owed to ${name}.`
							: `Nothing is owed to ${name} any more.`),
			})
		)
			return;
		if (!cents) return;
		const r = await run(
			() =>
				actions.recordManual({
					kind: "debt_repayment",
					day,
					amountCents: cents,
					label: `Cash to ${name}`,
					envelope: null,
					note: note.trim() || null,
				}),
			{ success: `${exact(cents)} repaid, recorded` },
		);
		if (r) onDone();
	};
	const footer = (
		<SheetActions
			primary={
				<Button
					size="lg"
					className="h-11"
					disabled={busy}
					onClick={() => void submit()}
				>
					{busy ? <Spinner data-icon="inline-start" /> : null}
					Record it
				</Button>
			}
		/>
	);
	const body = (
		<form
			ref={formRef}
			noValidate
			className="flex flex-col gap-5"
			onSubmit={(e) => {
				e.preventDefault();
				void submit();
			}}
		>
			<FormField label="Amount" htmlFor={`${id}-a`} error={errors.amount}>
				<MoneyInput
					id={`${id}-a`}
					value={amount}
					onChange={(v) => {
						setAmount(v);
						clear("amount");
					}}
					large
					invalid={Boolean(errors.amount)}
				/>
			</FormField>
			<FormField label="Date" htmlFor={`${id}-d`}>
				<InputBase
					id={`${id}-d`}
					type="date"
					value={day}
					max={today}
					onChange={(e) => setDay(e.target.value)}
					className={fieldClass}
				/>
			</FormField>
			<FormField label="Note" htmlFor={`${id}-n`}>
				<InputBase
					id={`${id}-n`}
					value={note}
					onChange={(e) => setNote(e.target.value)}
					placeholder="Optional"
					className={fieldClass}
				/>
			</FormField>
			<ButtonBase type="submit" hidden />
		</form>
	);
	const dirty =
		active && (amount.trim() !== "" || note.trim() !== "" || day !== today);
	return { body, footer, dirty };
}

/** The cash repayment behind each payment of the list (its day and amount), so one can be deleted here. */
function withEntries(
	payments: DebtView["payments"],
	manual: ManualEntry[],
): (DebtView["payments"][number] & { entry: ManualEntry | null })[] {
	const free = manual.filter((m) => m.kind === "debt_repayment");
	return payments.map((p) => {
		const i =
			p.source === "manual"
				? free.findIndex(
						(m) => m.day === p.day && m.amountCents === p.amountCents,
					)
				: -1;
		return { ...p, entry: i >= 0 ? (free.splice(i, 1)[0] ?? null) : null };
	});
}

/** A cash repayment, swapped in place from its row in the payments: what it was, and a way to delete it. */
function PaymentBody({
	entry,
	onDelete,
	busy,
}: {
	entry: ManualEntry;
	onDelete: (m: ManualEntry) => void;
	busy: boolean;
}) {
	const format = useFormat();
	const { amountCents } = entry;
	return (
		<div className="flex flex-col gap-5">
			<Figure
				{...figureParts(
					format.money(amountCents, { cents: amountCents % format.unit !== 0 }),
					format,
				)}
				suffix="given by hand"
			/>
			{entry.note ? (
				<dl className="flex flex-col divide-y divide-border">
					<Row label="Note">
						<span className="text-pretty">{entry.note}</span>
					</Row>
				</dl>
			) : null}
			<Button
				variant="quiet"
				size="sm"
				className="-ml-2.5 self-start text-destructive hover:bg-destructive/10 active:bg-destructive/15 pointer-coarse:-ml-3.5 dark:text-destructive"
				disabled={busy}
				onClick={() => onDelete(entry)}
			>
				Delete this repayment
			</Button>
		</div>
	);
}

/** "Owed to Sam", the one name of the debt on every screen. */
export const debtTitle = (name: string) => `Owed to ${name}`;

/** What the debt sheet shows: its detail, the cash repayment form, or one cash repayment. */
type View =
	| { kind: "detail" }
	| { kind: "cash" }
	| { kind: "payment"; entry: ManualEntry };
const DETAIL: View = { kind: "detail" };

export function DebtSheet({
	debt,
	manual = [],
	open,
	onOpenChange,
}: {
	debt: DebtView;
	/** the manual entries (Settings' list): a cash repayment can be deleted from the payments */
	manual?: ManualEntry[];
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	// one sheet: the form and a payment swap in place, "‹ Owed to Sam" comes back to the detail
	const [view, setView] = useState<View>(DETAIL);
	useEffect(() => {
		if (open) setView(DETAIL);
	}, [open]);
	const { run, busy } = useWrite();
	const format = useFormat();
	const { formatDay, formatMonthKey, money, percent, unit, whole } = format;
	const title = debtTitle(debt.name);
	const cashForm = useCashForm({
		active: open && view.kind === "cash",
		name: debt.name,
		left: debt.leftCents,
		onDone: () => setView(DETAIL),
	});
	const remove = async (m: ManualEntry) => {
		// deleted at once, with a way back: the same entry, recorded again
		const { id: _id, ...entry } = m;
		const amount = money(m.amountCents, { cents: m.amountCents % unit !== 0 });
		const done = await run(() => actions.deleteManual(m.id).then(() => true), {
			success: `${amount} cash repayment deleted`,
			undo: () => actions.recordManual(entry),
			undone: "Repayment back",
		});
		if (done) setView(DETAIL);
	};
	// a swapped view: a leading "‹ Owed to Sam" back to the detail; X closes the whole sheet
	const back = {
		onBack: () => setView(DETAIL),
		backLabel: title,
		bodyKey: view.kind,
	};

	if (view.kind === "cash")
		return (
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				{...back}
				dirty={cashForm.dirty}
				title="Record cash repayment"
				description="Given by hand or outside your bank: it counts like a transfer."
				footer={cashForm.footer}
			>
				{cashForm.body}
			</ResponsiveSheet>
		);
	if (view.kind === "payment")
		return (
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				{...back}
				title="Cash repayment"
				description={formatDay(view.entry.day, true)}
			>
				<PaymentBody
					entry={view.entry}
					onDelete={(m) => void remove(m)}
					busy={busy}
				/>
			</ResponsiveSheet>
		);

	const ahead = debt.plannedLeftCents - debt.leftCents;
	const payments = withEntries(debt.payments, manual);
	// a chevron column only when a cash repayment (the rows that open) is in the list
	const anyCash = payments.some((p) => p.entry);
	const flagged =
		debt.status === "watch" || debt.status === "alert" ? debt.status : null;
	// where the plan says the repayment stands today; at 0 % the tick says nothing, so neither it nor
	// its legend shows
	const planned = debt.initialCents
		? 1 - debt.plannedLeftCents / debt.initialCents
		: 0;
	const marker = planned > 0.005 ? planned : null;
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			bodyKey="detail"
			title={title}
			description="Counted without interest"
			footer={
				debt.leftCents > 0 ? (
					<SheetActions
						primary={
							<Button
								variant="outline"
								size="lg"
								className="h-11"
								onClick={() => setView({ kind: "cash" })}
							>
								Record cash repayment
							</Button>
						}
					/>
				) : undefined
			}
		>
			<div className="flex flex-col gap-5">
				<div className="flex flex-col gap-3">
					{debt.leftCents > 0 ? (
						<Figure
							{...figureParts(whole(debt.leftCents), format)}
							suffix="left to repay"
						/>
					) : (
						<p className="font-semibold text-title">All repaid</p>
					)}
					{/* a data series: the data colour (recoloured, Meter has no data tone); the status is the
					    line under it */}
					<Meter
						size="hero"
						value={debt.progress}
						marker={marker}
						status="good"
						label={`${percent(debt.progress)} of the debt repaid`}
						className="[&>div>div:first-child]:bg-data"
					/>
					<StatusLine
						status={flagged}
						word={
							flagged === "alert"
								? "Late"
								: flagged === "watch"
									? "Behind"
									: undefined
						}
					>
						<span className="amount font-medium text-foreground">
							{percent(debt.progress)}
						</span>{" "}
						repaid
						{debt.projectedPayoffMonth ? (
							<>
								{" "}
								· clear in{" "}
								<span className="font-medium text-foreground">
									{formatMonthKey(debt.projectedPayoffMonth)}
								</span>
								{debt.payoffBasis === "plan" ? " on plan" : ""}
							</>
						) : null}
					</StatusLine>
				</div>

				<dl className="flex flex-col divide-y divide-border">
					<Row label="Borrowed">
						<Money cents={debt.initialCents} whole className="font-medium" />
					</Row>
					<Row label="Plan says left today">
						<Money
							cents={debt.plannedLeftCents}
							whole
							className="font-medium"
						/>
					</Row>
					{ahead !== 0 && debt.repaidCents > 0 ? (
						<Row label={ahead > 0 ? "Ahead of plan" : "Behind plan"}>
							<Money cents={Math.abs(ahead)} whole className="font-medium" />
						</Row>
					) : null}
					{/* the payoff month is in the line under the bar; the pace says how many months */}
					{debt.payoffBasis === "pace" && debt.monthsLeftAtPace !== null ? (
						<Row label="At this pace">
							{plural(Math.ceil(debt.monthsLeftAtPace), "month")} left
						</Row>
					) : debt.payoffBasis === undefined &&
					  debt.monthsLeftAtPace !== null ? (
						// an older server: the figure's source is not known
						<Row label="Left">
							{plural(Math.ceil(debt.monthsLeftAtPace), "month")}
						</Row>
					) : null}
				</dl>

				<section className="flex flex-col gap-1">
					<h3 className="font-medium text-meta text-muted-foreground">
						Payments
					</h3>
					{debt.payments.length ? (
						<RowList inset={20} className={SHEET_BLEED}>
							{payments
								// the latest first, whatever order the bank and the cash entries came in
								.sort((a, b) => b.day.localeCompare(a.day))
								.slice(0, 6)
								.map((p, i) => {
									const body = (
										<>
											<span className="min-w-0 flex-1">
												{formatDay(p.day, true)}
												<span className="text-muted-foreground">
													{p.source === "manual" ? " · cash" : " · transfer"}
												</span>
											</span>
											{/* money out: the cents and "−" on every row, like every payment list */}
											<span className="amount shrink-0 text-right font-medium">
												{money(-p.amountCents)}
											</span>
											<ChevronRightIcon
												className={cn(
													"-mr-1 size-4 shrink-0 text-muted-foreground/70",
													!p.entry && (anyCash ? "invisible" : "hidden"),
												)}
												aria-hidden="true"
											/>
										</>
									);
									const entry = p.entry;
									const row =
										"flex min-h-11 w-full items-center gap-3 px-5 py-2 text-left text-body lg:px-6";
									return (
										<li key={entry?.id ?? `${p.day}-${p.amountCents}-${i}`}>
											{entry ? (
												<ButtonBase
													type="button"
													onClick={() => setView({ kind: "payment", entry })}
													className={cn(
														row,
														"pressable outline-none hover:bg-muted/40 focus-visible:bg-muted/60",
													)}
												>
													{body}
												</ButtonBase>
											) : (
												<div className={row}>{body}</div>
											)}
										</li>
									);
								})}
						</RowList>
					) : (
						<p className="flex items-center gap-2 py-2 text-body text-muted-foreground">
							<HandshakeIcon className="size-4" aria-hidden="true" />
							No repayment yet.
						</p>
					)}
				</section>
				<p className="text-caption text-muted-foreground">
					The schedule is your plan so far, to confirm with {debt.name}.
					{marker !== null
						? " The tick on the bar is where the plan says you are today."
						: null}
				</p>
			</div>
		</ResponsiveSheet>
	);
}
