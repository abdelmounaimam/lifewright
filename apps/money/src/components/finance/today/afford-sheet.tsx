// "Can I afford it?": an amount and, if you like, the envelope it would come from. The answer comes
// from the engine (canIAfford): a verdict, what it changes, what it costs in hours of work, and an
// alternative when it does not fit now. Once answered, the inputs fold to one "£120 · Anywhere ·
// Change" line and the answer takes the sheet: one verdict line, one inset list of what changes (rows
// that do not move are left out), one sentence with the new fact. A safe to spend below zero reads as
// the hero says it ("£161 short → £201 short"). The answer has no footer: "Change" brings the fields
// back, X closes. "How to close it" swaps the sheet's content for Today's shortfall nudge in place,
// titled with the gap after the purchase ("£201 short"), with "‹ Can I afford it?" back to the answer.

import { plural } from "@lifewright/app/numbers";
import { errorText } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { FormField, HiddenSubmit, useFieldErrors } from "@lifewright/ui/form";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { Spinner } from "@lifewright/ui/spinner";
import { STATUS } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { Well } from "@lifewright/ui/well";
import { ArrowRightIcon } from "lucide-react";
import { useId, useState } from "react";

import type {
	AffordAnswer,
	EnvelopeId,
	MonthKey,
	Nudge,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { envelopeLabel } from "#/lib/categories";
import { glueNumbers, type MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { EnvelopeSelect, MoneyInput } from "../form";
import { Money } from "../ui";
import { nudgeTitle, useNudgeParts } from "./nudge-sheet";

/** The engine's words in the answer: every figure of the block is in whole units, its text too. */
const text = (t: string, f: MoneyFormat) => glueNumbers(f.wholeAmounts(t));

/** An effect row's label said short: "Safe to spend if paid today" is just "Safe to spend". */
const effectLabel = (l: string) => l.replace(/ if paid (today|on .+)$/, "");

const isSafeToSpend = (e: AffordAnswer["effects"][number]) =>
	e.kind === "safe_to_spend" || /^Safe to spend/.test(e.label);

/** One side of an effect row: a safe to spend below zero in the hero's words ("£161 short"). */
function EffectAmount({
	cents,
	short,
	strong,
}: {
	cents: number;
	short: boolean;
	strong?: boolean;
}) {
	const { whole } = useFormat();
	if (short && cents < 0)
		return (
			<span
				className={cn(
					"amount",
					strong ? "font-semibold text-negative" : "text-muted-foreground",
				)}
			>
				{whole(-cents)} short
			</span>
		);
	return (
		<Money
			cents={cents}
			whole
			className={strong ? "font-semibold" : "text-muted-foreground"}
			tone={strong && cents < 0 ? "negative" : "neutral"}
		/>
	);
}

/** The first sentence of a text ("After payday (...) covers it. Keep it on the list." gives the first). */
function firstSentence(t: string): string {
	const m = /^(.+?[.!?])\s+(?=[A-Z])/.exec(t);
	return m ? m[1] : t;
}

/** "A", "A and B", "A, B and C" */
const listOf = (xs: string[]) =>
	xs.length < 2
		? (xs[0] ?? "")
		: `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/** A yes for now while the month is already short: how short (the engine's figure, never read from text). */
function shortfall(a: AffordAnswer): number {
	if (a.verdict !== "yes" && a.verdict !== "yes_from_envelope") return 0;
	// a purchase for a later date is not paid from this month (an older server without forNow: shortfall decides)
	if (a.forNow === false) return 0;
	return a.shortfall ? Math.max(0, a.shortfallCents ?? 0) : 0;
}

/** No envelope was named: the engine checked its own. */
const defaulted = (a: AffordAnswer) =>
	a.effects.some((e) => e.kind === "envelope" && e.defaulted);

function verdictText(a: AffordAnswer, f: MoneyFormat) {
	const short = shortfall(a);
	const but = short ? `, but you are ${f.whole(short)} short this month` : "";
	switch (a.verdict) {
		case "yes":
			return short
				? { title: `Yes${but}`, status: "watch" as const }
				: a.overEnvelopeCents && a.envelope && !defaulted(a)
					? {
							title: `Yes, but ${envelopeLabel(a.envelope)} ends ${f.whole(a.overEnvelopeCents)} over`,
							status: "watch" as const,
						}
					: { title: "Yes, it fits", status: "good" as const };
		case "yes_from_envelope": {
			// every envelope it takes from (an older answer names only the first)
			const from = a.takes?.length
				? a.takes.map((t) =>
						t.envelope === "savings" ? "savings" : envelopeLabel(t.envelope),
					)
				: a.fromEnvelope
					? [envelopeLabel(a.fromEnvelope)]
					: [];
			return {
				title: from.length ? `Yes, from ${listOf(from)}${but}` : `Yes${but}`,
				status: "watch" as const,
			};
		}
		case "wait":
			return {
				title: a.waitUntil
					? `Better after ${f.formatDay(a.waitUntil)}`
					: a.waitMonths?.aMonthCents
						? `Better to save for it: about ${plural(a.waitMonths.months, "month")}`
						: "Better to wait",
				status: "watch" as const,
			};
		case "choice":
			return {
				title:
					a.lasts?.after && a.lasts.after !== a.lasts.before
						? `Up to you: it then lasts until ${f.formatDay(a.lasts.after)}`
						: "Up to you: the money is there",
				status: "watch" as const,
			};
		default:
			return {
				title:
					a.source === "written"
						? "Not with what is left"
						: "Not without the emergency fund",
				status: "alert" as const,
			};
	}
}

export function AffordVerdict({
	answer,
	onSeeNudge,
}: {
	answer: AffordAnswer;
	/** shows Today's nudge instead of repeating how to close a shortfall */
	onSeeNudge?: () => void;
}) {
	const format = useFormat();
	const v = verdictText(answer, format);
	// asked against the whole month: no row for the envelope the engine checked by default (Personal
	// & shopping). An older server without `defaulted` shows the row. A row that does not move says
	// nothing ("£130 → £130"): left out.
	const effects = answer.effects.filter(
		(e) => !e.defaulted && e.beforeCents !== e.afterCents,
	);
	// the hours and the shortfall come from their own fields (hoursOfLife, shortfall), not `reasons`
	const short = answer.shortfall ?? null;
	// an older server (rows without `kind`) still says the hours in `reasons`: not twice
	const hoursInReasons = answer.effects.every((e) => e.kind === undefined);
	const s = STATUS[v.status];
	// the button only while Today shows the shortfall card: once dismissed, the option is said in words
	const pointToNudge = Boolean(
		short?.option && onSeeNudge && short.card !== false,
	);
	// one sentence, the new fact: the shortfall is already said (the verdict, the safe to spend row), so
	// its lead goes; then the first of the engine's reasons or alternatives, else how to close the gap
	const saysShort = shortfall(answer) > 0 || effects.some(isSafeToSpend);
	const fact = [...answer.reasons, ...answer.alternatives].find(Boolean);
	const sentence = fact
		? firstSentence(text(fact, format))
		: short?.option && !pointToNudge
			? text(short.option, format)
			: short && !saysShort
				? text(short.lead, format)
				: null;
	return (
		<div aria-live="polite" className="fade-in flex flex-col gap-4">
			<p className="flex items-start gap-2.5 font-semibold text-title">
				<s.icon
					className={cn("mt-1 size-5 shrink-0", s.text)}
					aria-hidden="true"
					strokeWidth={2.25}
				/>
				<span className="min-w-0 text-pretty">{v.title}</span>
			</p>
			{effects.length || !hoursInReasons ? (
				<Well as="dl" className="flex flex-col divide-y divide-border py-1">
					{effects.map((e) => (
						<div
							key={e.label}
							// Safe to spend reads in the hero's words ("£161 short → £201 short"): too long beside
							// its label at 390 px, so the pair takes its own line under it
							className={cn(
								"flex min-h-11 gap-3 py-2 text-body",
								isSafeToSpend(e)
									? "flex-col items-start justify-center gap-0.5"
									: "items-center justify-between",
							)}
						>
							<dt className="min-w-0 whitespace-nowrap text-muted-foreground">
								{effectLabel(e.label)}
							</dt>
							<dd className="flex shrink-0 items-center gap-1.5">
								<EffectAmount cents={e.beforeCents} short={isSafeToSpend(e)} />
								<ArrowRightIcon
									className="size-3.5 text-subtle-foreground"
									aria-label="becomes"
								/>
								<EffectAmount
									cents={e.afterCents}
									short={isSafeToSpend(e)}
									strong
								/>
							</dd>
						</div>
					))}
					{hoursInReasons || !answer.hoursOfLife ? null : (
						<div className="flex min-h-11 items-center justify-between gap-3 py-2 text-body">
							<dt className="text-muted-foreground">
								Work time{answer.hoursSupposed ? " (estimate)" : ""}
							</dt>
							<dd className="amount shrink-0 font-semibold">
								{format.formatHours(answer.hoursOfLife)}
							</dd>
						</div>
					)}
				</Well>
			) : null}
			{sentence ? (
				<p className="text-pretty text-body text-muted-foreground">
					{sentence}
				</p>
			) : null}
			{/* the demo, or only what was written: a verdict never looks surer than it is */}
			{answer.basis ? (
				<p className="text-pretty text-meta text-muted-foreground">
					{answer.basis}
				</p>
			) : null}
			{/* swaps this sheet's content (no new sheet, no screen change): no glyph */}
			{pointToNudge ? (
				<Button
					variant="quiet"
					size="sm"
					onClick={onSeeNudge}
					className="-ml-2.5 pointer-coarse:-ml-3.5 -mt-2 self-start"
				>
					How to close it
				</Button>
			) : null}
		</div>
	);
}

export function AffordSheet({
	open,
	onOpenChange,
	closeNudge,
	month,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	/** Today's nudge that says how to close the month's gap: shown in place by "How to close it" */
	closeNudge?: Nudge | null;
	month: MonthKey;
}) {
	const id = useId();
	const format = useFormat();
	const { money, whole, parseAmount, unit } = format;
	const [amount, setAmount] = useState("");
	const [envelope, setEnvelope] = useState<EnvelopeId | "">("");
	const [answer, setAnswer] = useState<AffordAnswer | null>(null);
	// the shortfall nudge in place of the answer (a step inside this sheet, never a second sheet)
	const [closing, setClosing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const { formRef, errors, check, clear, reset } = useFieldErrors<"amount">();
	const [busy, setBusy] = useState(false);
	const cents = parseAmount(amount);

	const close = () => {
		onOpenChange(false);
		// a new question next time: the field opens empty, never "120" waiting for "120120"
		setAmount("");
		setEnvelope("");
		setAnswer(null);
		setClosing(false);
		setError(null);
		reset();
	};
	// a step of this question: the nudge's Dismiss is not offered here
	const nudge = useNudgeParts(closeNudge ?? null, month, close, false);

	const ask = async () => {
		setError(null);
		if (!check({ amount: !cents && "Type an amount, like 45." })) return;
		if (!cents) return;
		// on a phone the keyboard would cover the answer: put it away
		if (window.matchMedia("(pointer: coarse)").matches) {
			const a = document.activeElement;
			if (a instanceof HTMLElement && a.tagName === "INPUT") a.blur();
		}
		setBusy(true);
		try {
			setAnswer(
				await actions.canIAfford({
					amountCents: cents,
					envelope: envelope || undefined,
				}),
			);
		} catch (e) {
			setError(errorText(e));
		} finally {
			setBusy(false);
		}
	};

	const change = () => {
		setAnswer(null);
		// back on the amount once the fields are there again, its figure selected: typing replaces it
		requestAnimationFrame(() => {
			const el = document.getElementById(`${id}-amount`);
			if (!(el instanceof HTMLInputElement)) return;
			el.focus();
			el.select();
		});
	};

	const inNudge = Boolean(answer && closing && closeNudge);
	// the gap once it is bought, the answer's own figure ("£201 short"), titles the step that closes it
	const after = answer?.effects.find(isSafeToSpend)?.afterCents;
	const closeTitle =
		after !== undefined && after < 0
			? `${whole(-after)} short`
			: closeNudge
				? nudgeTitle(closeNudge, format)
				: "";

	return (
		<ResponsiveSheet
			open={open}
			// the X, a swipe, Esc and the backdrop close the whole sheet; the back button returns to the answer
			onOpenChange={(o) => {
				if (o) onOpenChange(true);
				else close();
			}}
			title={inNudge ? closeTitle : "Can I afford it?"}
			onBack={inNudge ? () => setClosing(false) : undefined}
			backLabel="Can I afford it?"
			bodyKey={inNudge ? "nudge" : "afford"}
			footer={
				inNudge ? (
					(nudge.footer ?? undefined)
				) : answer ? undefined : (
					<SheetActions
						primary={
							<Button
								size="lg"
								onClick={() => void ask()}
								disabled={busy || !cents}
							>
								{busy ? <Spinner data-icon="inline-start" /> : null}
								Check
							</Button>
						}
					/>
				)
			}
		>
			{inNudge ? (
				nudge.body
			) : answer ? (
				<div className="flex flex-col gap-4">
					{/* what was asked, folded: one tap brings the fields back */}
					<div className="-my-1 flex min-h-11 items-center justify-between gap-3">
						<p className="min-w-0 truncate text-body">
							<span className="amount font-semibold">
								{money(answer.amountCents, {
									cents: answer.amountCents % unit === 0 ? false : undefined,
								})}
							</span>
							<span className="text-muted-foreground">
								{" · "}
								{envelope ? envelopeLabel(envelope) : "Anywhere"}
							</span>
						</p>
						<Button
							variant="quiet"
							size="sm"
							onClick={change}
							className="-mr-2.5 pointer-coarse:-mr-3.5"
						>
							Change
						</Button>
					</div>
					<AffordVerdict
						answer={answer}
						onSeeNudge={closeNudge ? () => setClosing(true) : undefined}
					/>
				</div>
			) : (
				<form
					ref={formRef}
					noValidate
					className="flex flex-col gap-5"
					onSubmit={(e) => {
						e.preventDefault();
						void ask();
					}}
				>
					<FormField
						label="Amount"
						htmlFor={`${id}-amount`}
						error={errors.amount}
					>
						{/* the sheet's one job: the amount takes focus as it opens, on a phone too */}
						<div data-autofocus className="contents">
							<MoneyInput
								id={`${id}-amount`}
								value={amount}
								onChange={(v) => {
									setAmount(v);
									clear("amount");
								}}
								large
								invalid={Boolean(errors.amount)}
							/>
						</div>
					</FormField>
					<FormField label="Envelope (optional)" htmlFor={`${id}-env`}>
						<EnvelopeSelect
							id={`${id}-env`}
							value={envelope}
							onChange={(v) => setEnvelope(v)}
							none="Anywhere"
							// what a purchase can come from: not the fixed charges, Cash or Uncategorised
							filter={(e) => e.kind !== "fixed" && e.kind !== "watch"}
						/>
					</FormField>
					{/* the check itself failed (offline, server): not the amount's fault */}
					{error ? (
						<p className="text-body text-negative" role="alert">
							{error}
						</p>
					) : null}
					<HiddenSubmit />
				</form>
			)}
		</ResponsiveSheet>
	);
}
