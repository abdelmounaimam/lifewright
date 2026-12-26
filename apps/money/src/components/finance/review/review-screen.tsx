// Review (/review), in two tabs on a phone (Month | History). Month: the monthly review in five steps
// (verdict, "next month: spend less, same or more?" per flexible envelope, a win and a lesson, one
// decision for next month, the transactions to confirm, with a line for a journal to copy at the
// end); the card takes the current step's height and animates the change. Last week sits in
// its own small card under it (another time frame). History: the 12 months. An old link to #week lands
// on Month.
// Desktop: no tabs, the month on the left and the history beside it.

import { RowList, useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { CARD_PAD, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { Segmented } from "@lifewright/ui/segmented";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import {
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	SparklesIcon,
	TrendingUpIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
	AccountRow,
	EnvelopeId,
	PlanVersion,
	ReviewAnswer,
	ReviewView,
	StatusLevel,
	TxRow,
	WeeklyCheckin,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { amountSource, figureParts, readAmount } from "#/lib/amounts";
import { categoryLabel, ENVELOPE_BY_ID } from "#/lib/categories";
import {
	addDays,
	addMonths,
	glueNumbers,
	type MoneyFormat,
	plural,
} from "#/lib/money";
import { readDone, writeDone } from "#/lib/review-done";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { TxDetail, useTxDetailState } from "../activity/tx-detail";
import { EnvelopeGlyph } from "../icons";
import { EditPlanSheet } from "../month/edit-plan-sheet";
import { ResponsiveSheet, SheetActions } from "../sheet";
import { Figure, Money, Row, Well } from "../ui";
import { HistorySection, PercentText } from "./history";

/** A screen tab's panel: its cards in a column (all panels side by side from 1024 px). */
const TAB_PANEL = "flex min-w-0 flex-col gap-4 lg:gap-5";

/** An engine sentence as shown: numbers glued to their unit, amounts in whole units. */
const prose = (text: string, f: MoneyFormat) =>
	f.wholeAmounts(glueNumbers(text));

const STEPS = [
	"Verdict",
	"Envelopes",
	"Win & lesson",
	"Decision",
	"Confirm",
] as const;
const DECISION_STEP = 3;
const CONFIRM_STEP = 4;

/** The segment bar: one bar per step, each a 44 px target; the step names show from sm. */
function Stepper({
	step,
	onStep,
}: {
	step: number;
	onStep: (i: number) => void;
}) {
	return (
		// the targets are taller than the bars: pulled in so the bar sits close to the title and the step
		<ol className="-my-3 flex gap-1.5 sm:my-0" aria-label="Review steps">
			{STEPS.map((s, i) => (
				<li key={s} className="flex-1">
					<ButtonBase
						type="button"
						onClick={() => onStep(i)}
						aria-current={i === step ? "step" : undefined}
						className="flex min-h-11 w-full flex-col justify-center gap-1.5 text-left sm:justify-start sm:py-1"
					>
						<span
							className={cn(
								"h-1 rounded-full transition-colors",
								i < step
									? "bg-primary/50"
									: i === step
										? "bg-primary"
										: "bg-foreground/10",
							)}
						/>
						<span
							// read by a screen reader at every width, shown from sm (the size outside cn: tailwind-merge
							// takes text-caption for a colour and would drop it)
							className={`sr-only truncate text-caption sm:not-sr-only sm:block ${
								i === step
									? "font-medium text-foreground"
									: "text-muted-foreground"
							}`}
						>
							{i + 1}. {s}
						</span>
					</ButtonBase>
				</li>
			))}
		</ol>
	);
}

/** The month in one line, for a journal: one row "Copy for my journal", its text and Copy in a sheet. */
function JournalLine({ line }: { line: string }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<ButtonBase
				type="button"
				className="pressable -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 text-left font-medium text-body"
				onClick={() => setOpen(true)}
			>
				Copy for my journal
				<ChevronRightIcon
					className="size-4 text-muted-foreground"
					aria-hidden="true"
				/>
			</ButtonBase>
			<ResponsiveSheet
				open={open}
				onOpenChange={setOpen}
				title="Copy for my journal"
				description="One line for your money journal"
				footer={
					<SheetActions
						primary={
							<Button
								size="lg"
								onClick={async () => {
									try {
										await navigator.clipboard.writeText(line);
										toast.success("Journal line copied");
										setOpen(false);
									} catch {
										toast.error("Couldn’t copy: select the text instead.");
									}
								}}
							>
								Copy
							</Button>
						}
					/>
				}
			>
				<Well>
					<p className="select-all whitespace-pre-wrap font-mono text-meta">
						{line}
					</p>
				</Well>
			</ResponsiveSheet>
		</>
	);
}

/** The habits the engine names, as the few words of a button. */
const HABITS: [RegExp, string][] = [
	[/one outing less/u, "one outing less"],
	[/groceries in one run/u, "one grocery run"],
	[/non urgent purchases/u, "purchases wait"],
];

/**
 * The step 4 button: the decision itself, never a generic "Keep the plan". "Move £40 a month from …"
 * reads "Move £40 a month"; "Keep the plan at £200 and plan one outing less a week" reads "Keep £200,
 * one outing less"; anything else "I’ll do that".
 */
function decisionVerb(text: string, f: MoneyFormat) {
	const t = prose(text, f);
	const amount = amountSource(f);
	const move = new RegExp(`\\bMove (${amount}) a month from `, "u").exec(t);
	if (move) return `Move ${move[1]} a month`;
	const keep = new RegExp(
		`\\bKeep the plan at (${amount}) and (.+?)(?:\\.|$)`,
		"u",
	).exec(t);
	if (keep) {
		const habit = HABITS.find(([re]) => re.test(keep[2]))?.[1];
		return habit ? `Keep ${keep[1]}, ${habit}` : `Keep ${keep[1]}`;
	}
	return "I’ll do that";
}

/** The decision as shown on step 4, under the row that names its envelope: "Eating out & fun ran over
 *  two months running." reads "Over two months running." */
function decisionText(decision: string, label: string | null, f: MoneyFormat) {
	const text = prose(decision, f);
	if (!label || !text.startsWith(`${label} ran over `)) return text;
	const rest = text.slice(label.length + " ran over ".length);
	return `Over ${rest}`;
}

/** The envelope a decision is about: the one the plan change raises, else the one its sentence opens
 *  with ("Eating out & fun ran over two months running. Keep the plan at …"). */
function decisionEnvelope(
	decision: string,
	changed: EnvelopeId | null,
): EnvelopeId | null {
	if (changed) return changed;
	const hit = Object.values(ENVELOPE_BY_ID).find((d) =>
		decision.startsWith(`${d.label} `),
	);
	return hit?.id ?? null;
}

/** The step 2 answers as they read on their buttons. */
const ANSWER_LABEL: Record<ReviewAnswer["worthIt"], string> = {
	less: "Spend less",
	same: "Same",
	more: "More",
};

/**
 * The step's natural height, measured, so the card grows or shrinks smoothly from one step to the next
 * (height: auto cannot transition). The first measure does not animate; while the height moves the
 * box clips its content, then lets focus rings show again. Reduced motion: the height snaps.
 */
function useStepHeight() {
	const [height, setHeight] = useState<number | null>(null);
	const [animate, setAnimate] = useState(false);
	const [resizing, setResizing] = useState(false);
	const ref = useCallback((el: HTMLDivElement | null) => {
		if (!el) return;
		let last = -1;
		let frame = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const ro = new ResizeObserver(() => {
			const h = el.offsetHeight;
			if (Math.abs(h - last) < 1) return;
			const first = last < 0;
			last = h;
			setHeight(h);
			if (first) {
				frame = requestAnimationFrame(() => setAnimate(true));
				return;
			}
			setResizing(true);
			clearTimeout(timer);
			timer = setTimeout(() => setResizing(false), 320);
		});
		ro.observe(el);
		return () => {
			ro.disconnect();
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	}, []);
	return { ref, height, animate, resizing };
}

type Decision = "applied" | "kept" | "skipped";

const DECIDED: Record<Decision, string> = {
	applied: "Applied to the plan",
	kept: "Kept for next month",
	skipped: "Plan unchanged",
};

function MonthlyReview({
	view,
	plan,
	accounts,
	weekly,
	owner,
}: {
	/** who the device's "done" marks are read and written for */
	owner: string | null;
	view: ReviewView;
	plan: PlanVersion | null;
	accounts: AccountRow[];
	/** last week, the card's last row (another time frame); null without a connection */
	weekly: WeeklyCheckin | null;
}) {
	const format = useFormat();
	const { formatDay, formatMonthKey } = format;
	const { run, busy } = useWrite();
	// keyed on the month by ReviewScreen: another month starts over, a refetch after a write does not
	const [step, setStep] = useState(0);
	const [answers, setAnswers] = useState<
		Record<string, ReviewAnswer["worthIt"] | null>
	>(() =>
		Object.fromEntries(view.questions.map((q) => [q.envelope, q.answer])),
	);
	const [planOpen, setPlanOpen] = useState(false);
	// the step 4 choice: the plan changed, the advice kept, or nothing this month; undefined until one is
	// picked, the step 2 answer on that envelope deciding meanwhile (below)
	const [picked, setPicked] = useState<Decision | null | undefined>(undefined);
	const change = view.suggestedChange ?? null;
	const suggestion = view.suggestedDecision;
	const decisionEnv = suggestion
		? decisionEnvelope(prose(suggestion, format), change?.envelope ?? null)
		: null;
	const decisionLabel = decisionEnv ? ENVELOPE_BY_ID[decisionEnv].label : null;
	const decisionQuestion = view.questions.find(
		(q) => q.envelope === decisionEnv,
	);
	const answered = decisionEnv ? (answers[decisionEnv] ?? null) : null;
	// step 2 already said it: "Same" or "Spend less" on the envelope a raise is for skips the raise; the
	// same answers agree with advice that keeps the plan, so it is kept. "More" leaves the choice open.
	const preset: Decision | null =
		!suggestion || !answered || answered === "more"
			? null
			: change
				? "skipped"
				: "kept";
	const decision = picked === undefined ? preset : picked;
	// Edit plan filled from the suggested change: the envelope's and the donor's new amounts, from its month
	// the same change read again is the same prefill: a new one would start the open sheet over
	const same = useRef(change);
	if (JSON.stringify(same.current) !== JSON.stringify(change))
		same.current = change;
	const kept = same.current;
	const prefill = useMemo(
		() =>
			kept
				? {
						fromMonth: kept.fromMonth,
						lines: [
							{ envelope: kept.envelope, amountCents: kept.amountCents },
							...(kept.donor && kept.donorAmountCents !== null
								? [
										{
											envelope: kept.donor,
											amountCents: kept.donorAmountCents,
										},
									]
								: []),
						],
					}
				: null,
		[kept],
	);
	// on a phone the step's buttons sit below a tall card: a new step starts at the card's top
	const cardRef = useRef<HTMLElement>(null);
	const stepBox = useStepHeight();
	const firstStep = useRef(true);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on a step change only
	useEffect(() => {
		if (firstStep.current) {
			firstStep.current = false;
			return;
		}
		const el = cardRef.current;
		if (!el) return;
		// under the sticky header and tabs: scroll only when the card's top is hidden
		const top = el.getBoundingClientRect().top;
		const margin = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
		if (top < margin)
			el.scrollIntoView({
				block: "start",
				behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
					? "auto"
					: "smooth",
			});
	}, [step]);
	// read after mount: the server render has no localStorage
	const [done, setDone] = useState(false);
	useEffect(() => setDone(readDone(view.month, owner)), [view.month, owner]);
	const [tx, setTx] = useState<TxRow | null>(null);
	// the transaction sheet's view state: the detail, or its category list swapped in ("‹ merchant" back)
	const detail = useTxDetailState(tx);
	const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
	// the server's answers after a refetch, merged: one tapped here and not saved yet stays
	useEffect(() => {
		setAnswers((a) =>
			Object.fromEntries(
				view.questions.map((q) => [q.envelope, a[q.envelope] ?? q.answer]),
			),
		);
	}, [view.questions]);

	const toConfirm = view.toConfirm
		.filter((t) => !confirmed.has(t.id))
		.slice(0, 10);
	// "Looks right" in the sheet's footer: a category the bank gave that only needs a yes
	const canConfirm =
		tx !== null && tx.category !== "OTHER" && !confirmed.has(tx.id);
	const decide = (d: Decision) => {
		setPicked(d);
		setStep(CONFIRM_STEP);
	};
	// step 4 with a suggestion still open: its main action replaces Next, "Not now" sits under it
	const deciding = step === DECISION_STEP && Boolean(suggestion) && !decision;

	const content = [
		// 1. verdict
		<Verdict
			key="v"
			sentence={view.verdict.sentence}
			status={view.verdict.status}
		/>,
		// 2. next month? the question once, then one row per envelope; the control runs under the glyph
		// too, so the lines run edge to edge (nothing is inset)
		view.questions.length ? (
			<div key="q" className="flex flex-col gap-1">
				<p className="text-meta text-muted-foreground">
					Next month: spend less, the same or more?
				</p>
				<RowList inset={0} className="-mx-4 sm:-mx-5">
					{view.questions.map((q) => (
						<li
							key={q.envelope}
							className="flex flex-col gap-2.5 px-4 py-3 sm:px-5"
						>
							<div className="flex items-center gap-3">
								<EnvelopeGlyph
									envelope={q.envelope}
									size="sm"
									className="size-9"
								/>
								<p className="flex min-w-0 flex-col">
									<span className="text-pretty font-medium text-body leading-snug">
										{q.label}
									</span>
									<SpentOf spent={q.spentCents} plan={q.planCents} />
								</p>
							</div>
							<Segmented
								name={`worth-${q.envelope}`}
								label={`${q.label}, next month`}
								value={answers[q.envelope] ?? null}
								onChange={(v) => {
									setAnswers((a) => ({ ...a, [q.envelope]: v }));
									void run(() =>
										actions.answerReview({
											month: view.month,
											envelope: q.envelope,
											worthIt: v,
										}),
									);
								}}
								options={[
									{ value: "less", label: "Spend less" },
									{ value: "same", label: "Same" },
									{ value: "more", label: "More" },
								]}
							/>
						</li>
					))}
				</RowList>
			</div>
		) : (
			<p key="q" className="text-body text-muted-foreground">
				No day-to-day envelope this month.
			</p>
		),
		// 3. win and lesson: two rows, the icon carries the colour, amounts in whole units
		<RowList key="w" as="div" inset={0} className="-mt-3">
			<div className="flex flex-col gap-1 py-3">
				<p className="flex items-center gap-2 font-medium text-meta text-positive">
					<SparklesIcon className="size-4" aria-hidden="true" />
					The win
				</p>
				<p className="text-pretty text-body">
					{view.win
						? prose(view.win, format)
						: "A month tracked to the end is a win in itself."}
				</p>
			</div>
			<div className="flex flex-col gap-1 py-3">
				<p className="flex items-center gap-2 font-medium text-meta text-muted-foreground">
					<TrendingUpIcon className="size-4" aria-hidden="true" />
					The lesson
				</p>
				<p className="text-pretty text-body">
					{view.lesson
						? prose(view.lesson, format)
						: "Nothing stood out: keep the same plan."}
				</p>
			</div>
		</RowList>,
		// 4. decision: the envelope it is about (its glyph row), the suggestion, then what was decided;
		// "Not now" and the decision itself are the action row while it is open
		<div key="d" className="flex flex-col gap-3">
			{suggestion ? (
				<>
					{decisionEnv && decisionLabel ? (
						<div className="flex items-center gap-3">
							<EnvelopeGlyph
								envelope={decisionEnv}
								size="sm"
								className="size-9"
							/>
							<p className="flex min-w-0 flex-col">
								<span className="font-medium text-body leading-snug">
									{decisionLabel}
								</span>
								<span className="text-meta text-muted-foreground">
									{answered ? (
										<>You said “{ANSWER_LABEL[answered]}” in step 2</>
									) : decisionQuestion ? (
										<SpentOf
											spent={decisionQuestion.spentCents}
											plan={decisionQuestion.planCents}
										/>
									) : (
										"Next month"
									)}
								</span>
							</p>
						</div>
					) : null}
					<p className="text-pretty font-medium text-body">
						{decisionText(suggestion, decisionLabel, format)}
					</p>
					{decision ? (
						<div className="flex min-h-11 items-center justify-between gap-3">
							<p className="flex items-center gap-2 font-medium text-meta text-positive">
								<CheckIcon className="size-4" aria-hidden="true" />
								{DECIDED[decision]}
							</p>
							{decision !== "applied" ? (
								<Button
									variant="quiet"
									size="sm"
									className="-mr-2.5 pointer-coarse:-mr-3.5 min-h-11"
									onClick={() => setPicked(null)}
								>
									Change
								</Button>
							) : null}
						</div>
					) : null}
				</>
			) : (
				<p className="text-body">
					No change suggested: the plan fits the month you had.
				</p>
			)}
		</div>,
		// 5. confirm (each row opens its transaction, one target per row), then the journal line
		<div key="c" className="flex flex-col gap-4">
			{toConfirm.length ? (
				<div className="flex flex-col gap-1">
					<p className="text-meta text-muted-foreground">
						{plural(toConfirm.length, "transaction")} to confirm or correct
					</p>
					<RowList inset={64} className="-mx-4 sm:-mx-5">
						{toConfirm.map((t) => (
							<li key={t.id}>
								<ButtonBase
									type="button"
									className="pressable flex min-h-16 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left sm:px-5"
									onClick={() => setTx(t)}
								>
									<EnvelopeGlyph
										category={t.category}
										size="sm"
										className="size-9"
									/>
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="truncate font-medium text-body">
											{t.merchant}
										</span>
										<span className="truncate text-meta text-muted-foreground">
											{t.category === "OTHER"
												? "Uncategorised"
												: categoryLabel(t.category)}{" "}
											· {formatDay(t.bookingDate)}
										</span>
									</span>
									<Money
										cents={t.amountCents}
										className="font-medium text-body"
									/>
									<ChevronRightIcon
										className="size-4 shrink-0 text-muted-foreground"
										aria-hidden="true"
									/>
								</ButtonBase>
							</li>
						))}
					</RowList>
				</div>
			) : (
				<p className="flex items-center gap-2 text-body">
					<CheckIcon className="size-5 text-positive" aria-hidden="true" />
					Nothing to confirm.
				</p>
			)}
			<div className="border-border border-t pt-1">
				<JournalLine line={view.progressLine} />
			</div>
		</div>,
	];

	const week = weekly ? <WeekCard weekly={weekly} /> : null;

	if (done)
		return (
			<div className="flex flex-col gap-4">
				<section
					className={cn(SURFACE, CARD_PAD, "flex flex-col gap-3")}
					aria-labelledby="review-title"
				>
					<div className="flex items-start gap-3">
						<CheckIcon
							className="mt-0.5 size-5 shrink-0 text-positive"
							aria-hidden="true"
						/>
						<div className="flex min-w-0 flex-col gap-0.5">
							<h2 id="review-title" className="font-semibold text-body">
								{formatMonthKey(view.month)} review done
							</h2>
							<p className="text-pretty text-meta text-muted-foreground">
								The next review opens after payday.
							</p>
						</div>
					</div>
					<div className="-mx-2.5 flex flex-wrap items-center justify-between gap-1">
						<Button
							variant="quiet"
							onClick={() => {
								writeDone(view.month, owner, false);
								setDone(false);
								setStep(0);
							}}
						>
							Look at it again
						</Button>
					</div>
					<JournalLine line={view.progressLine} />
				</section>
				{week}
			</div>
		);

	return (
		<div className="flex flex-col gap-4">
			<section
				ref={cardRef}
				// the sticky header (4 rem) and the tabs under it on a phone; the header alone from lg
				className={cn(
					SURFACE,
					CARD_PAD,
					"flex scroll-mt-[calc(env(safe-area-inset-top)+8rem)] flex-col gap-4 lg:scroll-mt-24",
				)}
				aria-labelledby="review-title"
			>
				<div className="flex items-baseline justify-between gap-3">
					<h2
						id="review-title"
						className="font-semibold text-body tracking-tight"
					>
						{formatMonthKey(view.month)} review
					</h2>
					<p className="amount shrink-0 text-meta text-muted-foreground sm:sr-only">
						<span className="sr-only">Step </span>
						{step + 1} of {STEPS.length}
						<span className="sr-only">: {STEPS[step]}</span>
					</p>
				</div>
				<Stepper step={step} onStep={setStep} />
				{/* the current step only, at its own height: the box animates to it, the action row follows
			    right under (bled to the card edge so the rows inside a step can reach it) */}
				<div
					className={cn(
						"-mx-4 sm:-mx-5",
						stepBox.animate &&
							"transition-[height] duration-[280ms] ease-[var(--ease-drawer)] motion-reduce:transition-none",
						stepBox.resizing && "overflow-hidden",
					)}
					style={
						stepBox.height === null ? undefined : { height: stepBox.height }
					}
				>
					<div
						ref={stepBox.ref}
						className="px-4 pt-1 sm:px-5"
						aria-live="polite"
					>
						<div key={STEPS[step]} className="fade-in min-w-0">
							{content[step]}
						</div>
					</div>
				</div>
				<div className="flex min-h-11 items-center gap-2">
					{/* Back (quiet) on the left from the second step, the step's main action on the right */}
					{step > 0 ? (
						<Button
							variant="quiet"
							size="lg"
							className="-ml-2.5 px-3"
							onClick={() => setStep((x) => Math.max(0, x - 1))}
						>
							<ChevronLeftIcon data-icon="inline-start" />
							Back
						</Button>
					) : null}
					{deciding ? (
						change ? (
							<Button
								size="lg"
								className="ml-auto min-w-40"
								onClick={() => setPlanOpen(true)}
								disabled={!plan}
							>
								{decisionVerb(suggestion ?? "", format)}
							</Button>
						) : (
							// advice only: nothing to put in the plan, the decision kept for next month
							<Button
								size="lg"
								className="ml-auto min-w-40"
								onClick={() => decide("kept")}
							>
								{decisionVerb(suggestion ?? "", format)}
							</Button>
						)
					) : step < STEPS.length - 1 ? (
						<Button
							size="lg"
							className="ml-auto min-w-40"
							onClick={() => setStep((x) => x + 1)}
						>
							Next
							<ChevronRightIcon data-icon="inline-end" />
						</Button>
					) : (
						<Button
							size="lg"
							className="ml-auto min-w-40"
							onClick={() => {
								toast.success("Review done. See you next month.");
								writeDone(view.month, owner, true);
								setDone(true);
							}}
						>
							Done
						</Button>
					)}
				</div>
				{deciding ? (
					// the quiet way out of the decision: a text button under the primary, never in Back's place
					<div className="-mt-3 flex justify-end">
						<Button
							variant="quiet"
							size="sm"
							className="-mr-2.5 min-h-11 pointer-coarse:-mr-3.5"
							onClick={() => decide("skipped")}
						>
							Not now
						</Button>
					</div>
				) : null}
				{plan && change ? (
					<EditPlanSheet
						open={planOpen}
						onOpenChange={setPlanOpen}
						plan={plan}
						// opens on the change's own month ("From <its month>" chosen)
						month={addMonths(change.fromMonth, -1)}
						prefill={prefill}
						reason={view.suggestedDecision ?? ""}
						onSaved={() => decide("applied")}
					/>
				) : null}
				<ResponsiveSheet
					open={Boolean(tx)}
					onOpenChange={(o) => {
						if (o) return;
						// reached with a typed note only through "Discard changes?"
						detail.close();
						setTx(null);
					}}
					{...detail.sheet}
					footer={
						!tx || detail.picking ? undefined : canConfirm ? (
							<SheetActions
								primary={
									<Button
										size="lg"
										disabled={busy}
										data-agent-confirm="Confirms the category of this transaction"
										onClick={async () => {
											const r = await run(() =>
												actions.categorize({
													txId: tx.id,
													category: tx.category,
													always: false,
												}),
											);
											if (!r) return;
											setConfirmed((c) => new Set(c).add(tx.id));
											setTx(null);
										}}
									>
										Looks right
									</Button>
								}
							/>
						) : undefined
					}
				>
					{tx ? (
						<TxDetail
							tx={tx}
							accounts={accounts}
							state={detail}
							onChange={(t) => {
								setTx(t);
								setConfirmed((c) => new Set(c).add(t.id));
							}}
						/>
					) : null}
				</ResponsiveSheet>
			</section>
			{week}
		</div>
	);
}

/** "9 to 15 Nov", "Nov 9 to 15" where the month comes first, or "28 Oct to 3 Nov" across two months. */
function dayRange(from: string, to: string, f: MoneyFormat) {
	const a = f.formatDay(from);
	const b = f.formatDay(to);
	if (from.slice(0, 7) !== to.slice(0, 7)) return `${a} to ${b}`;
	return /^\d/.test(a)
		? `${a.replace(/\D.*$/u, "")} to ${b}`
		: `${a} to ${/\d+/.exec(b)?.[0] ?? b}`;
}

/** "£443 of £500" under an envelope's name: the spent figure medium (negative when over the plan),
 *  "of £500" muted at the same size, as the verdict's transfer rows write it. */
function SpentOf({ spent, plan }: { spent: number; plan: number }) {
	const { whole } = useFormat();
	const over = plan > 0 && spent > plan;
	return (
		<span className="amount text-meta text-muted-foreground">
			<span
				className={cn(
					"font-medium",
					over ? "text-negative" : "text-foreground",
				)}
			>
				{whole(Math.max(0, spent))}
			</span>
			{plan > 0 ? <> of {whole(plan)}</> : " spent"}
			{over ? <span className="sr-only">, over the plan</span> : null}
		</span>
	);
}

/** A status dot beside a figure or a label. */
function Dot({ className }: { className: string }) {
	return (
		<span
			aria-hidden="true"
			className={cn("size-2.5 shrink-0 rounded-full", className)}
		/>
	);
}

/** Last week's day to day against its pace, a small card of its own under the review (another time
 *  frame; the dot red when over). The safe amount a day and the charges to come live on Today, from the
 *  same numbers. An old link to #week lands here. */
function WeekCard({ weekly }: { weekly: WeeklyCheckin }) {
	const format = useFormat();
	const { whole } = format;
	const over = weekly.lastWeekSpentCents > weekly.lastWeekPaceCents;
	const range = dayRange(
		addDays(weekly.weekStart, -7),
		addDays(weekly.weekStart, -1),
		format,
	);
	return (
		<section
			id="week"
			aria-label={`Last week's day to day, ${range}`}
			className={cn(
				SURFACE,
				// gap-2 and a size-2 dot: the label keeps one line on a 360 px phone
				"flex min-h-14 scroll-mt-[calc(env(safe-area-inset-top)+8rem)] items-center gap-2 px-4 py-3 text-body sm:gap-2.5 sm:px-5 lg:scroll-mt-24",
			)}
		>
			<Dot className={cn("size-2", over ? "bg-negative" : "bg-positive")} />
			<p className="flex min-w-0 flex-1 flex-col">
				<span className="leading-snug">Last week</span>
				<span className="text-meta text-muted-foreground">{range}</span>
			</p>
			<p className="amount shrink-0 whitespace-nowrap">
				<span className="font-medium">
					{whole(Math.max(0, weekly.lastWeekSpentCents))}
				</span>{" "}
				<span className="text-muted-foreground">
					of {whole(weekly.lastWeekPaceCents)}
				</span>
				<span className="sr-only">
					{over ? ", over the week's pace" : ", within the week's pace"}
				</span>
			</p>
		</section>
	);
}

const TABS = [
	{ value: "month", label: "Month" },
	{ value: "history", label: "History" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const TAB_VALUES = TABS.map((t) => t.value);
// the Week tab folded into Month: an old link to #week opens Month, on the week line
const TAB_ALIASES: Partial<Record<string, Tab>> = { week: "month" };

/** "£50 of the £175 planned" read as its two amounts in cents (the target null when none was set). */
function movedParts(text: string, f: MoneyFormat) {
	const amount = amountSource(f);
	const m = new RegExp(
		`^(${amount})(?:\\sof\\sthe\\s(${amount})\\splanned)?$`,
		"u",
	).exec(text.trim());
	const done = m ? readAmount(m[1], f) : null;
	if (done === null) return null;
	return { done, target: m?.[2] ? readAmount(m[2], f) : null };
}

/** A transfer row of the verdict: "£50 of £175" (as Goals writes progress), "£50" without a target;
 *  nothing planned and nothing moved is a row that says nothing, left out. */
function MovedRow({ label, text }: { label: string; text: string }) {
	const format = useFormat();
	const { whole } = format;
	const p = movedParts(text, format);
	if (p && !p.target && p.done <= 0) return null;
	return (
		<dl>
			<Row label={label}>
				<span className="amount">
					{!p ? (
						prose(text, format)
					) : p.target ? (
						<>
							<span className="font-medium text-foreground">
								{whole(p.done)}
							</span>{" "}
							<span className="text-muted-foreground">
								of {whole(p.target)}
							</span>
						</>
					) : (
						whole(p.done)
					)}
				</span>
			</Row>
		</dl>
	);
}

const VERDICT_DOT: Record<StatusLevel, string> = {
	good: "bg-positive",
	watch: "bg-caution-dot",
	info: "bg-caution-dot",
	// a month looked back on is never red
	alert: "bg-subtle-foreground",
	neutral: "bg-subtle-foreground",
};

/**
 * The engine's verdict ("Good month: £268 not spent (12% of income), emergency fund at 0.1 months. Moved:
 * £50 of the £175 planned to savings, £0 of the £130 planned to Sam.") read as the status, one figure,
 * then rows: the savings rate and the two transfers. Anything shaped otherwise stays one sentence.
 */
function Verdict({
	sentence,
	status,
}: {
	sentence: string;
	status: StatusLevel;
}) {
	const format = useFormat();
	const { loan } = useShown();
	const text = glueNumbers(sentence);
	const amount = amountSource(format);
	const head = new RegExp(
		`^([^:.]{1,40}):\\s+(?:(${amount})\\s(?:not spent|kept)\\s\\((.+?)\\sof\\sincome\\)|spending passed income by\\s(${amount})),\\s.+?\\smonths?\\.\\s*(.*)$`,
		"u",
	).exec(text);
	if (!head)
		return <p className="text-pretty text-body">{prose(text, format)}</p>;
	const [, word, kept, rate, over, rest] = head;
	const moved = /^Moved:\s(.+?)\sto savings(?:, (.+?)\sto\s.+)?\.$/u.exec(rest);
	const cents = readAmount(kept ?? over ?? "", format);
	const parts =
		cents !== null ? figureParts(format.whole(cents), format) : null;
	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<p className="flex items-center gap-2 font-medium text-meta">
					<Dot className={VERDICT_DOT[status]} />
					{word}
				</p>
				{parts ? (
					<Figure
						{...parts}
						suffix={kept ? "not spent" : "over income"}
						tone={kept ? undefined : "negative"}
					/>
				) : null}
			</div>
			{rate || moved ? (
				<RowList as="div" inset={0} className="border-border border-t">
					{rate ? (
						<dl>
							<Row label="Savings rate">
								<span className="amount font-medium">
									<PercentText text={rate} />
								</span>
							</Row>
						</dl>
					) : null}
					{moved ? <MovedRow label="Set aside" text={moved[1]} /> : null}
					{moved?.[2] && loan ? (
						<MovedRow label={`To ${loan}`} text={moved[2]} />
					) : null}
				</RowList>
			) : null}
			{!moved && rest ? (
				<p className="text-pretty text-body text-muted-foreground">
					{prose(rest, format)}
				</p>
			) : null}
		</div>
	);
}

export function ReviewScreen({
	view,
	weekly,
	plan,
	accounts,
	planRate,
	owner,
}: {
	/** the signed in label; null when offline before anyone signed in on this device */
	owner: string | null;
	view: ReviewView;
	weekly: WeeklyCheckin | null;
	/** the plan in force, for "Apply" on the suggested decision */
	plan: PlanVersion | null;
	accounts: AccountRow[];
	/** the plan's savings rate (the month view's `savingsRate.target`), shown as "plan 14%" above the
	 *  months in History; left out when the route does not pass it */
	planRate?: number | null;
}) {
	const [tab, setTab] = useScreenTab<Tab>(
		"review",
		TAB_VALUES,
		"month",
		TAB_ALIASES,
	);
	return (
		<>
			<PageHeader title="Review" />
			<ScreenTabs
				tabs={TABS}
				value={tab}
				onChange={setTab}
				label="Review views"
				desktop="grid"
				className="-mt-2.5 gap-4 lg:mt-0"
			>
				<div className="grid grid-cols-1 lg:grid-cols-2 lg:items-start lg:gap-5">
					<ScreenTabPanel value="month" className={TAB_PANEL}>
						<MonthlyReview
							key={view.month}
							view={view}
							plan={plan}
							accounts={accounts}
							weekly={weekly}
							owner={owner}
						/>
					</ScreenTabPanel>
					<ScreenTabPanel value="history" className={TAB_PANEL}>
						<HistorySection history={view.history} planRate={planRate} />
					</ScreenTabPanel>
				</div>
			</ScreenTabs>
		</>
	);
}
