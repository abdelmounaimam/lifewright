// "Edit plan": a new version of the plan from a month on (updatePlan), with a reason, so the history
// shows when and why it changed. Amount per envelope, the monthly promises (savings, the loan) and the
// expected net pay. Also used by Settings (the plan editor) and the Review's suggested decision. Every
// amount sits right aligned on its label's line. From Month it also says which version is in force (with
// a way to all of them, which opens Settings on its versions sheet, disabled while something typed would
// be lost) and the meal vouchers the engine adds to Groceries.

import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import {
	errorId,
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { ButtonLink } from "@lifewright/ui/link";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { Spinner } from "@lifewright/ui/spinner";
import { Textarea } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import {
	ENVELOPES,
	type EnvelopeId,
	type MonthKey,
	type PlanLine,
	type PlanVersion,
} from "#/finance/contract";
import { planFor, plannedLines } from "#/finance/engine";
import { actions } from "#/lib/actions";
import { addMonths } from "#/lib/money";
import { planSavedText } from "#/lib/plan-notice";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { MoneyInput } from "../form";
import { EnvelopeGlyph } from "../icons";
import { FROM_MONTH } from "./envelope-sheet";

/** One amount on its label's line: the label (with an optional hint under it) on the left, a narrow
 * right-aligned field on the right, its error under both. */
function AmountRow({
	id,
	label,
	icon,
	hint,
	value,
	onChange,
	error,
}: {
	id: string;
	label: React.ReactNode;
	icon?: React.ReactNode;
	hint?: React.ReactNode;
	value: string;
	onChange: (v: string) => void;
	error?: string | null;
}) {
	return (
		<div className="flex flex-col gap-1">
			<div className="flex items-center gap-3">
				{icon}
				<span className="flex min-w-0 flex-1 flex-col">
					<label htmlFor={id} className="text-pretty text-body leading-snug">
						{label}
					</label>
					{hint ? (
						<span className="text-pretty text-caption text-muted-foreground">
							{hint}
						</span>
					) : null}
				</span>
				<MoneyInput
					id={id}
					value={value}
					onChange={onChange}
					invalid={Boolean(error)}
					className="w-28 shrink-0 [&_input]:text-right"
				/>
			</div>
			{error ? (
				<p
					id={errorId(id)}
					role="alert"
					className="text-right text-caption text-negative"
				>
					{error}
				</p>
			) : null}
		</div>
	);
}

export function EditPlanSheet({
	open,
	onOpenChange,
	plan,
	month,
	reason: reasonInitial = "",
	prefill,
	onSaved,
	voucherCents = 0,
	showVersion = false,
	initialScope = "next",
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	plan: PlanVersion;
	/** the budget month the editor opens on ("this month" or "from next month") */
	month: MonthKey;
	reason?: string;
	/** amounts to start from (the Review's suggested change): typed in for the person, who can still
	 * change them; `fromMonth` must be `month` or the one after it */
	prefill?: { fromMonth: MonthKey; lines: PlanLine[] } | null;
	/** after a new version is saved (the sheet then closes) */
	onSaved?: () => void;
	/** the meal vouchers the engine adds to Groceries every month (said under the total) */
	voucherCents?: number;
	/** say which version is in force, with a way to all of them (Month; Settings lists them itself) */
	showVersion?: boolean;
	/** the "From" choice the sheet opens on: `month` itself ("this") or the month after it ("next", the
	 *  default). A prefill's own month wins over it. */
	initialScope?: "this" | "next";
}) {
	const id = useId();
	const format = useFormat();
	const { centsToInput, formatMonthKey, parseAmount, whole } = format;
	const { loan, noPay } = useShown();
	/** "Aug 2025": a version's start month, short enough for one line beside "All versions". */
	const shortMonth = (m: MonthKey) =>
		`${formatMonthKey(m, "short")} ${m.slice(0, 4)}`;
	const { run, busy } = useWrite();
	// what the person typed, per field (an envelope id, "sav", "debt", "net"); a field not typed in
	// shows the plan in force at the chosen start month, so switching "From" refills only those
	const [edits, setEdits] = useState<Record<string, string>>({});
	const [reason, setReason] = useState("");
	const [from, setFrom] = useState<"this" | "next">("next");
	// every version, read when the sheet opens: "From Dec" must start from December's plan (an upcoming
	// version), not this month's. Until it arrives the form shows `plan` and Save waits; if the read
	// fails, Save stays off and a retry is offered (saving against the wrong base would undo a version).
	const [plans, setPlans] = useState<PlanVersion[] | null>(null);
	const [plansError, setPlansError] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const [unchanged, setUnchanged] = useState(false);
	const { formRef, errors, check, clear, reset } = useFieldErrors<string>();

	useEffect(() => {
		if (!open) return;
		setEdits(
			Object.fromEntries(
				(prefill?.lines ?? []).map((l) => [
					l.envelope,
					centsToInput(l.amountCents),
				]),
			),
		);
		setReason(reasonInitial);
		setFrom(
			prefill ? (prefill.fromMonth === month ? "this" : "next") : initialScope,
		);
		setUnchanged(false);
		reset();
	}, [open, reasonInitial, reset, prefill, month, initialScope, centsToInput]);

	// `attempt` is the retry
	useEffect(() => {
		if (!open) return;
		let live = true;
		setPlans(null);
		setPlansError(false);
		actions
			.plans()
			.then((p) => live && setPlans(p))
			.catch(() => live && setPlansError(true));
		return () => {
			live = false;
		};
	}, [open, attempt]);

	const fromMonth = from === "this" ? month : addMonths(month, 1);
	// the version in force at the start month, by the engine's own rule
	const base = plans?.length ? planFor(plans, fromMonth) : plan;
	// the planned amounts, without this month's one-off moves: the server adds the month's moves back
	// on top of every changed line, so showing the moved amounts here would count a move twice
	const baseLines = plans?.length ? plannedLines(plans, fromMonth) : base.lines;
	const baseCents: Record<string, number> = {
		...Object.fromEntries(
			ENVELOPES.map((e) => [
				e.id,
				baseLines.find((l) => l.envelope === e.id)?.amountCents ?? 0,
			]),
		),
		sav: base.savingsTargetCents,
		debt: base.debtTargetCents,
		net: base.expectedNetCents,
	};
	const value = (k: string) => edits[k] ?? centsToInput(baseCents[k] ?? 0);
	const edit = (k: string, v: string) => {
		setEdits((e) => ({ ...e, [k]: v }));
		setUnchanged(false);
		clear(k);
	};
	const lines = Object.fromEntries(ENVELOPES.map((e) => [e.id, value(e.id)]));
	// something typed that leaving the sheet would lose
	const dirty = Object.keys(edits).length > 0 || reason !== reasonInitial;
	const savings = value("sav");
	const debt = value("debt");
	const net = value("net");

	const parsed = ENVELOPES.map((e) => ({
		envelope: e.id as EnvelopeId,
		amountCents: parseAmount(lines[e.id] ?? ""),
	}));
	const total = parsed.reduce((s, l) => s + (l.amountCents ?? 0), 0);
	const promised = (parseAmount(savings) ?? 0) + (parseAmount(debt) ?? 0);
	const netCents = parseAmount(net) ?? 0;
	const free = netCents - total - promised;
	// an empty field is 0; anything else that is not an amount ("12,5,0") is a typo
	const typo = (v: string | undefined) =>
		(v ?? "").trim() !== "" && parseAmount(v ?? "") === null;
	const NOT_A_NUMBER = `Not an amount: type it like 450 or ${centsToInput(12.5 * format.unit)}.`;
	const anyTypo =
		ENVELOPES.some((e) => typo(lines[e.id])) ||
		typo(savings) ||
		typo(debt) ||
		typo(net);

	const fixedEnvelopes = ENVELOPES.filter((e) => e.kind === "fixed");
	const otherEnvelopes = ENVELOPES.filter((e) => e.kind !== "fixed");
	const envelopeRow = (e: (typeof ENVELOPES)[number]) => {
		const typed = parseAmount(lines[e.id] ?? "");
		// groceries: the vouchers the engine adds, so the row reads as the Groceries sheet and Review do
		const hint =
			e.id === "groceries" && voucherCents > 0 ? (
				<span className="amount">
					+ {whole(voucherCents)} meal vouchers
					{typed !== null ? ` = ${whole(typed + voucherCents)}` : ""}
				</span>
			) : undefined;
		return (
			<AmountRow
				key={e.id}
				id={`${id}-${e.id}`}
				label={e.label}
				hint={hint}
				icon={<EnvelopeGlyph envelope={e.id} size="sm" className="size-9" />}
				value={lines[e.id] ?? ""}
				onChange={(v) => edit(e.id, v)}
				error={errors[e.id]}
			/>
		);
	};

	const submit = async () => {
		// only what changed from the version in force at the start month: the rest (and the versions
		// after it) keep their own values
		const changedLines = parsed
			.map((l) => ({ envelope: l.envelope, amountCents: l.amountCents ?? 0 }))
			.filter((l) => l.amountCents !== baseCents[l.envelope]);
		const target = (k: string, v: string) => {
			const c = parseAmount(v) ?? 0;
			return c === baseCents[k] ? undefined : c;
		};
		// the same plan again would only add a version that changes nothing (said before asking why)
		if (
			!anyTypo &&
			!changedLines.length &&
			target("sav", savings) === undefined &&
			target("debt", debt) === undefined &&
			target("net", net) === undefined
		) {
			setUnchanged(true);
			return;
		}
		if (
			!check({
				...Object.fromEntries(
					ENVELOPES.map((e) => [e.id, typo(lines[e.id]) && NOT_A_NUMBER]),
				),
				sav: typo(savings) && NOT_A_NUMBER,
				debt: typo(debt) && NOT_A_NUMBER,
				net: typo(net) && NOT_A_NUMBER,
				reason:
					!reason.trim() &&
					"Say in a few words why the plan changes: future you will want to know.",
			})
		)
			return;
		const r = await run(
			() =>
				actions.updatePlan({
					fromMonth,
					lines: changedLines.length ? changedLines : undefined,
					savingsTargetCents: target("sav", savings),
					debtTargetCents: target("debt", debt),
					expectedNetCents: target("net", net),
					reason: reason.trim(),
				}),
			{
				success: (saved) => planSavedText(plans ?? [], saved, { format, loan }),
			},
		);
		if (r) {
			onOpenChange(false);
			onSaved?.();
		}
	};

	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			wide
			dirty={dirty}
			title="Edit plan"
			description="Saved as a new version: earlier months keep the plan they had."
			footer={
				<>
					{/* the pay not given a job yet, as typed (the Month screen shows the engine's figure) */}
					<p className="flex justify-between text-body" aria-live="polite">
						{noPay && !anyTypo ? null : anyTypo ? (
							<>
								<span className="text-caution">
									Unallocated: one amount is not a number
								</span>
								<span className="amount font-semibold text-caution">—</span>
							</>
						) : (
							<>
								<span
									className={
										free < 0 ? "text-caution" : "text-muted-foreground"
									}
								>
									{free < 0 ? "Over-allocated by" : "Unallocated"}
								</span>
								<span
									className={cn(
										"amount font-semibold",
										free < 0 && "text-caution",
									)}
								>
									{whole(Math.abs(free))}
								</span>
							</>
						)}
					</p>
					{plansError ? (
						<p
							role="alert"
							className="flex items-center justify-between gap-3 text-body text-caution"
						>
							Couldn’t load the plan versions.
							<Button
								size="sm"
								variant="outline"
								className="pointer-coarse:h-11"
								onClick={() => setAttempt((a) => a + 1)}
							>
								Try again
							</Button>
						</p>
					) : unchanged ? (
						<output className="block text-body text-muted-foreground">
							Nothing changed: the plan stays as it is.
						</output>
					) : null}
					<SheetActions
						primary={
							<Button
								size="lg"
								className="h-11"
								// nothing typed, nothing to save
								disabled={busy || !plans || !dirty}
								data-agent-confirm="Saves a new version of the monthly plan (envelope amounts)"
								onClick={() => void submit()}
							>
								{busy || (!plans && !plansError) ? (
									<Spinner data-icon="inline-start" />
								) : null}
								Save the new plan
							</Button>
						}
					/>
				</>
			}
		>
			<form
				ref={formRef}
				noValidate
				className="flex flex-col gap-6"
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<Segmented
					name={`${id}-from`}
					label="Applies from"
					value={from}
					onChange={(v) => {
						setFrom(v);
						setUnchanged(false);
					}}
					options={[
						{ value: "this", label: `From ${formatMonthKey(month, "short")}` },
						{
							value: "next",
							label: `From ${formatMonthKey(addMonths(month, 1), "short")}`,
						},
					]}
				/>
				{showVersion ? (
					<div className="-my-2 flex items-center justify-between gap-3">
						{/* one short line: the reasons of every version are a tap away */}
						<p className="min-w-0 truncate text-meta text-muted-foreground">
							{plan.kind === "move"
								? `One-off move, ${shortMonth(plan.effectiveMonth)} only`
								: `In force since ${shortMonth(plan.effectiveMonth)}`}
						</p>
						{/* it leaves the sheet: it lands on Settings with the versions sheet open (Settings
						    reads versions=1). Disabled while something typed would be lost, never hidden */}
						<ButtonLink
							to="/settings"
							hash="plan"
							search={{ versions: 1 }}
							state={FROM_MONTH}
							aria-disabled={dirty || undefined}
							title={dirty ? "Save or discard your changes first" : undefined}
							onClick={(e) => {
								if (dirty) e.preventDefault();
							}}
							variant="quiet"
							size="sm"
							className={cn(
								"-mr-2.5 shrink-0 pointer-coarse:-mr-3.5",
								dirty && "cursor-default opacity-50 hover:bg-transparent",
							)}
						>
							All versions
							<ChevronRightIcon data-icon="inline-end" />
						</ButtonLink>
					</div>
				) : null}
				<fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
					<legend className="mb-2 font-medium text-body">
						Spending, per month
					</legend>
					{/* the fixed charges first, under their own heading, as Month groups them */}
					<p className="mt-1 font-medium text-caption text-muted-foreground">
						Fixed charges
					</p>
					{fixedEnvelopes.map(envelopeRow)}
					<p className="mt-3 font-medium text-caption text-muted-foreground">
						Envelopes
					</p>
					{otherEnvelopes.map(envelopeRow)}
					{/* the total Month shows: the lines plus the meal vouchers the engine adds to Groceries */}
					<div className="mt-1 flex items-baseline justify-between gap-3 border-border border-t pt-3">
						<span className="flex min-w-0 flex-col">
							<span className="text-body text-muted-foreground">
								Total spending plan
							</span>
							{voucherCents > 0 ? (
								<span className="text-caption text-muted-foreground">
									includes <span className="amount">{whole(voucherCents)}</span>{" "}
									meal vouchers
								</span>
							) : null}
						</span>
						<span className="amount shrink-0 font-semibold text-body">
							{anyTypo ? "—" : whole(total + voucherCents)}
						</span>
					</div>
				</fieldset>
				<fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
					<legend className="mb-2 font-medium text-body">
						Promised every month
					</legend>
					<AmountRow
						id={`${id}-sav`}
						label="Savings (pockets)"
						value={savings}
						onChange={(v) => edit("sav", v)}
						error={errors.sav}
					/>
					{loan ? (
						<AmountRow
							id={`${id}-debt`}
							label={`To ${loan}`}
							value={debt}
							onChange={(v) => edit("debt", v)}
							error={errors.debt}
						/>
					) : null}
					{/* no pay to count on: there is none to expect */}
					{noPay ? null : (
						<AmountRow
							id={`${id}-net`}
							label="Expected net pay"
							hint="Counts for the savings rate until the pay lands."
							value={net}
							onChange={(v) => edit("net", v)}
							error={errors.net}
						/>
					)}
				</fieldset>
				<FormField
					label="Why it changes"
					htmlFor={`${id}-reason`}
					error={errors.reason}
				>
					<Textarea
						id={`${id}-reason`}
						value={reason}
						onChange={(e) => {
							setReason(e.target.value);
							clear("reason");
						}}
						{...invalidProps(`${id}-reason`, errors.reason)}
						placeholder="A raise: more to savings"
						rows={2}
						className={cn(
							fieldClass,
							"h-auto min-h-20 py-3 lg:pointer-fine:h-auto",
						)}
					/>
				</FormField>
				<HiddenSubmit />
			</form>
		</ResponsiveSheet>
	);
}
