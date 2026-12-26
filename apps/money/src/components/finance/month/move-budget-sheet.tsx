// "Cover overspending" (YNAB's rule 3): move an amount from an envelope with room to the one that went
// over, for this month only (moveBudget). The over envelope, the gap and the donor the engine advises
// (EnvelopeStatus.coverFrom) are suggested. Who may give is the engine's one rule (mayMove, the same the
// server checks): never Eating out & fun nor Groceries, never the family pot for an everyday envelope,
// no reserved pot for another envelope while the month is short, and fixed and watch envelopes (Cash,
// Uncategorised) neither give nor take. Only envelopes with money free this month are offered. When
// nothing can give to the envelope chosen, the sheet says why with a Done button instead of an empty
// picker and a disabled Move. A move the server still refuses says why under the form. Amounts keep
// their cents, the amount filled in. Nothing is framed as a failure. The form (useCoverForm) is also
// swapped into an envelope's sheet in place, with "‹ Groceries" back to the envelope.

import { APP, errorText } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { toast } from "@lifewright/ui/sonner";
import { Spinner } from "@lifewright/ui/spinner";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";

import type { EnvelopeId, EnvelopeStatus, MonthView } from "#/finance/contract";
import {
	coverPlan,
	donorLeft,
	type MoveContext,
	mayCover,
	mayMove,
	NEVER_GIVES,
} from "#/finance/engine";
import { actions } from "#/lib/actions";
import type { MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { MoneyInput, NativeSelect, useFieldErrors } from "../form";
import { FormField, ResponsiveSheet, SheetActions } from "../sheet";

/** money free this month: what is left of the plan, or of a provision's pot (the server's cap too) */
const room = donorLeft;

/** The envelopes money can move between: not fixed (projected on their dates), not watch (no budget). */
const movableKind = (e: EnvelopeStatus) =>
	e.kind !== "fixed" && e.kind !== "watch";

/** The envelopes that may give to `to` by the engine's rule (mayMove) and have money free this month,
 * the most room first. None before an envelope to cover is chosen. */
function allowedDonors(
	envelopes: EnvelopeStatus[],
	to: EnvelopeId | "",
	ctx: MoveContext,
) {
	if (!to) return [];
	return envelopes
		.filter((e) => mayMove(e.envelope, to, ctx) && room(e) > 0)
		.sort((a, b) => room(b) - room(a));
}

/** The move context of the month shown: short only for the current month (MonthView.short). */
function moveContextOf(view: MonthView): MoveContext {
	return { short: view.isCurrent && view.short === true };
}

/** May anything give to `to` this month (the engine's rule, with money free)? The envelope sheet shows
 * "Cover it" only then. */
export function canCover(view: MonthView, to: EnvelopeId): boolean {
	return (
		allowedDonors(view.envelopes.filter(movableKind), to, moveContextOf(view))
			.length > 0
	);
}

/** Why nothing can give to `to`, in words: the envelopes that may give are empty, else the parts of the
 * rule that apply to it. */
function noDonorHint(
	envelopes: EnvelopeStatus[],
	to: EnvelopeId,
	short: boolean,
) {
	const label = (id: EnvelopeId) =>
		envelopes.find((e) => e.envelope === id)?.label ?? id;
	// the real reason is an empty donor when no pot the short month holds back has money free
	const givers = envelopes.filter((e) => mayMove(e.envelope, to));
	const held =
		short &&
		givers.some((e) => !mayMove(e.envelope, to, { short }) && room(e) > 0);
	if (!held && givers.length > 0) {
		const names = givers.map((e) => e.label);
		const list =
			names.length > 1
				? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
				: names[0];
		return `No envelope with money free can give to ${label(to)} this month: ${list} ${names.length > 1 ? "have" : "has"} nothing free.`;
	}
	const never = NEVER_GIVES.filter((id) => id !== to).map(label);
	const rule = [
		`${never.join(" and ")} never ${never.length > 1 ? "give" : "gives"}`,
		// the family pot is kept for family, travel and gifts, never everyday spending
		!mayCover("family_travel", to) && to !== "family_travel"
			? `the ${label("family_travel")} pot never pays for everyday spending`
			: null,
		short
			? "while the month is short, money left in other envelopes goes to the shortfall"
			: null,
	].filter(Boolean);
	return `No envelope with money free can give to ${label(to)} this month: ${rule.join(", and ")}.`;
}

/**
 * The amount to start with: the gap of the envelope to cover, never more than the donor has free in the
 * month's cover plan (the engine's coverPlan, the figure the cover notes and C1 use): what it has left
 * once its covers of the other overruns are counted, plus what the plan already gives this one. So the
 * amount filled in never takes money another overrun's cover counts on.
 */
function startAmount(
	envelopes: EnvelopeStatus[],
	to: EnvelopeId | "",
	from: EnvelopeId | "",
	ctx: MoveContext,
	{ centsToInput }: MoneyFormat,
) {
	const t = envelopes.find((e) => e.envelope === to);
	if (!t || room(t) >= 0) return "";
	if (!from) return centsToInput(-room(t));
	const plan = coverPlan(envelopes, ctx);
	const own = plan.rows.get(t.envelope);
	const free = (plan.free.get(from) ?? 0) + (own?.by === from ? own.cents : 0);
	return centsToInput(Math.min(-room(t), Math.max(0, free)));
}

/** The donor to start with: the engine's advice for `to` (coverFrom, counted on what each donor has free
 * once its other covers are counted) when the rule lets it give, else the allowed donor with the most
 * room, else none (the person picks). */
function pickDonor(
	envelopes: EnvelopeStatus[],
	to: EnvelopeId | "",
	ctx: MoveContext,
) {
	if (!to) return "";
	const donors = allowedDonors(envelopes, to, ctx);
	const advised = envelopes.find((e) => e.envelope === to)?.coverFrom;
	return (
		donors.find((e) => e.envelope === advised)?.envelope ??
		donors[0]?.envelope ??
		""
	);
}

/**
 * The cover form's state, body and footer, so it can sit in its own sheet (MoveBudgetSheet, from the
 * Envelopes card) or be swapped into an envelope's sheet in place ("‹ Groceries" back to it). `active`
 * starts it over (the sheet opening, or the envelope sheet switching to it); `lockTo` hides the "Cover"
 * picker when the envelope is already the subject. `dirty` is true once what was filled in has changed.
 */
export function useCoverForm({
	view,
	to: toInitial,
	active,
	lockTo = false,
	onDone,
}: {
	view: MonthView;
	/** the envelope to cover, when opened from its row or its sheet */
	to: EnvelopeId | null;
	active: boolean;
	lockTo?: boolean;
	/** after the move (or "Done" when nothing can give): close the sheet */
	onDone: () => void;
}) {
	const id = useId();
	const format = useFormat();
	const { money, parseAmount } = format;
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	// the server's refusal of the last try, said under the form
	const [refusal, setRefusal] = useState<string | null>(null);
	// the month is short (safe to spend below zero, MonthView.short): a reserved pot then pays for nothing else
	const ctx = moveContextOf(view);
	const short = ctx.short === true;
	const movable = view.envelopes.filter(movableKind);
	const over = movable.filter((e) => room(e) < 0);
	const [to, setTo] = useState<EnvelopeId | "">("");
	const [from, setFrom] = useState<EnvelopeId | "">("");
	const [amount, setAmount] = useState("");
	// what was filled in on opening: changing any of it makes the form dirty (the discard guard)
	const [initial, setInitial] = useState({ to: "", from: "", amount: "" });
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"to" | "from" | "amount"
	>();

	// on open: the envelope to cover, its gap, and the donor the engine advises (else the most room)
	useEffect(() => {
		if (!active) return;
		// the first overrun something can cover, else the first overrun (the sheet then says why)
		const target =
			toInitial ??
			over.find((e) => allowedDonors(movable, e.envelope, ctx).length > 0)
				?.envelope ??
			over[0]?.envelope ??
			"";
		const donor = pickDonor(movable, target, ctx);
		const start = startAmount(movable, target, donor, ctx, format);
		setTo(target);
		setFrom(donor);
		setAmount(start);
		setInitial({ to: target, from: donor, amount: start });
		setRefusal(null);
		reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- computed once per opening
	}, [active, toInitial]);

	const dirty =
		active &&
		(to !== initial.to || from !== initial.from || amount !== initial.amount);
	const cents = parseAmount(amount);
	const donors = allowedDonors(movable, to, ctx);
	const source = donors.find((e) => e.envelope === from);
	const advised = movable.find((e) => e.envelope === to)?.coverFrom ?? null;
	// nothing to cover, or nothing may give to the envelope chosen: say why, then Done
	const empty = !to || donors.length === 0;
	const emptyText = !to
		? "Nothing is over this month."
		: noDonorHint(movable, to, short);

	const submit = async () => {
		if (
			!check({
				to: !to && "Choose the envelope to cover.",
				from: !from
					? "Choose where the money comes from."
					: to === from && "Choose another envelope than the one to cover.",
				amount: !cents
					? "Type an amount, like 30."
					: // a donor gives only what it has left (a provision: what is left of its pot)
						source &&
						cents > room(source) &&
						`${source.label} has ${money(room(source))} left this month.`,
			})
		)
			return;
		if (!to || !from || !cents) return;
		setRefusal(null);
		setBusy(true);
		try {
			await actions.moveBudget({
				month: view.month,
				from,
				to,
				amountCents: cents,
			});
			toast.success(
				`${money(cents, { cents: cents % format.unit !== 0 })} moved`,
			);
			onDone();
			await router.invalidate();
		} catch (e) {
			// the server keeps the same rule: its words stay in the sheet, next to the choice to change
			setRefusal(errorText(e));
		} finally {
			setBusy(false);
		}
	};

	const option = (e: EnvelopeStatus) => {
		const r = room(e);
		return `${e.label} (${r < 0 ? `${money(-r)} over` : `${money(r)} free`})`;
	};

	const footer = empty ? (
		<SheetActions
			primary={
				<Button
					size="lg"
					variant="outline"
					className="h-11"
					onClick={() => onDone()}
				>
					Done
				</Button>
			}
		/>
	) : (
		<>
			{refusal ? (
				<p role="alert" className="text-pretty text-body text-negative">
					{refusal}
				</p>
			) : null}
			<SheetActions
				primary={
					<Button
						size="lg"
						className="h-11"
						disabled={busy}
						data-agent-confirm="Moves budget from one envelope to another this month"
						onClick={() => void submit()}
					>
						{busy ? <Spinner data-icon="inline-start" /> : null}
						{cents ? `Move ${money(cents)}` : "Move"}
					</Button>
				}
			/>
		</>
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
			{over.length && !(lockTo && toInitial) ? (
				<FormField label="Cover" htmlFor={`${id}-to`} error={errors.to}>
					<NativeSelect
						id={`${id}-to`}
						value={to}
						invalid={Boolean(errors.to)}
						onChange={(v) => {
							const next = v as EnvelopeId;
							reset();
							setRefusal(null);
							setTo(next);
							// another envelope to cover: its advised donor, and its gap
							const donor = pickDonor(movable, next, ctx);
							setFrom(donor);
							// empty when it is not over: never the last envelope's gap
							setAmount(startAmount(movable, next, donor, ctx, format));
						}}
					>
						<option value="" disabled>
							Choose an envelope
						</option>
						{movable.map((e) => (
							<option key={e.envelope} value={e.envelope}>
								{option(e)}
							</option>
						))}
					</NativeSelect>
				</FormField>
			) : null}
			{empty ? (
				<p className="text-pretty text-body text-muted-foreground">
					{emptyText}
				</p>
			) : (
				<>
					<FormField
						label="Take it from"
						htmlFor={`${id}-from`}
						error={errors.from}
						hint={
							source
								? `${money(room(source))} free in ${source.label} this month.${source.envelope === advised ? ` ${APP.name} suggests taking it from here.` : ""}`
								: undefined
						}
					>
						<NativeSelect
							id={`${id}-from`}
							value={from}
							invalid={Boolean(errors.from)}
							onChange={(v) => {
								setFrom(v as EnvelopeId);
								// the gap again, up to what this donor has free in the cover plan
								setAmount(
									startAmount(movable, to, v as EnvelopeId, ctx, format),
								);
								setRefusal(null);
								clear("from");
								clear("amount");
							}}
						>
							<option value="" disabled>
								Choose an envelope
							</option>
							{donors.map((e) => (
								<option key={e.envelope} value={e.envelope}>
									{option(e)}
								</option>
							))}
						</NativeSelect>
					</FormField>
					<FormField
						label="Amount"
						htmlFor={`${id}-amount`}
						error={errors.amount}
					>
						<MoneyInput
							id={`${id}-amount`}
							value={amount}
							onChange={(v) => {
								setAmount(v);
								clear("amount");
							}}
							invalid={Boolean(errors.amount)}
							large
						/>
					</FormField>
				</>
			)}
			<ButtonBase type="submit" hidden />
		</form>
	);

	return { body, footer, dirty };
}

/** One line under the cover form's title, wherever it is shown. */
export const COVER_DESCRIPTION =
	"For this month only: the plan stays as it is for the next one.";

export function MoveBudgetSheet({
	open,
	onOpenChange,
	view,
	to,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	view: MonthView;
	/** the envelope to cover, when opened from its row */
	to: EnvelopeId | null;
}) {
	const form = useCoverForm({
		view,
		to,
		active: open,
		onDone: () => onOpenChange(false),
	});
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Cover overspending"
			description={COVER_DESCRIPTION}
			dirty={form.dirty}
			footer={form.footer}
		>
			{form.body}
		</ResponsiveSheet>
	);
}
