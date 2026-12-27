// Month (/month): the budget month payday to payday, in two tabs on a phone (Envelopes | Flow).
// Envelopes: what is spent of the plan with "Edit plan", then one row per envelope (one figure, left or
// over, over its bar with the pace tick); plan, spent, the projection and "Cover it" open in its sheet.
// Flow: the projected savings rate (the figure Today shows), in, spent, set aside (pockets) and paid
// back on the loan, then what moved the month and its biggest envelope expenses. Card lists run their rows and
// hairlines to the card edge (RowList), as Activity and Goals do. Desktop: no tabs, envelopes on the
// left and the flow on the right.
// Previous months from the two arrows on the trailing side of the header, beside the gear.

import { plural } from "@lifewright/app/numbers";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { Figure } from "@lifewright/ui/figure";
import { Link } from "@lifewright/ui/link";
import { PaceMeter } from "@lifewright/ui/pace-meter";
import { CARD_PAD_X } from "@lifewright/ui/page";
import { headerButton, PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { Spinner } from "@lifewright/ui/spinner";
import { STATUS } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { Line } from "@lifewright/ui/well";
import { useRouter } from "@tanstack/react-router";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	ReceiptTextIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
	EnvelopeStatus,
	MonthKey,
	MonthView,
	StatusLevel,
	TxRow,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { figureParts } from "#/lib/amounts";
import { addMonths, type MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { TxDetail, useTxDetailState } from "../activity/tx-detail";
import { EnvelopeGlyph } from "../icons";
import { Money, STATUS_WORD } from "../ui";
import { EditPlanSheet } from "./edit-plan-sheet";
import {
	EnvelopeSheet,
	envelopeFigure,
	FROM_MONTH,
	mealVoucherCents,
} from "./envelope-sheet";
import { canCover, MoveBudgetSheet } from "./move-budget-sheet";

/** A screen tab's panel: its cards in a column (all panels side by side from 1024 px). */
const TAB_PANEL = "flex min-w-0 flex-col gap-4 lg:gap-5";

/**
 * The month switcher, on the trailing side of the header next to the gear: two 44px header buttons,
 * "‹" to the month before, "›" to the month after (disabled on the current month, kept in place so
 * nothing shifts). The title stays alone at the leading edge, so a "‹ Today" back row above it never
 * sits over another chevron.
 */
function MonthSwitcher({
	month,
	current,
	onMonth,
}: {
	month: MonthKey;
	current: MonthKey;
	onMonth: (m: MonthKey) => void;
}) {
	const { formatMonthKey } = useFormat();
	const hasNext = month < current;
	return (
		<span className="-mr-1 flex items-center">
			<ButtonBase
				type="button"
				className={headerButton}
				aria-label={`Previous month, ${formatMonthKey(addMonths(month, -1))}`}
				title={formatMonthKey(addMonths(month, -1))}
				onClick={() => onMonth(addMonths(month, -1))}
			>
				<ChevronLeftIcon aria-hidden="true" />
			</ButtonBase>
			<ButtonBase
				type="button"
				className={cn(
					headerButton,
					"disabled:pointer-events-none disabled:opacity-30",
				)}
				disabled={!hasNext}
				aria-label={
					hasNext
						? `Next month, ${formatMonthKey(addMonths(month, 1))}`
						: "Next month"
				}
				title={hasNext ? formatMonthKey(addMonths(month, 1)) : undefined}
				onClick={() => onMonth(addMonths(month, 1))}
			>
				<ChevronRightIcon aria-hidden="true" />
			</ButtonBase>
		</span>
	);
}

/** The viewed budget month as an Activity period: an envelope opens its transactions for that month. */
type Period = { from: string; to: string };

/** One row's frame in a card list: the leading glyph, the name and figure over an optional bar, the
 * trailing chevron (about 56 px, the whole row pressable, edge to edge with the card's padding inside). */
const ROW =
	"pressable group flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5";
/** The same row inside a sheet body (the sheet keeps its own padding). */
const SHEET_ROW =
	"pressable group -mx-2 flex min-h-14 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring";
/** A card list: the line starts at the text column (padding, 36px tile, gap) and runs to the card edge. */
function CardList({ children }: { children: React.ReactNode }) {
	return <RowList insetSm={68}>{children}</RowList>;
}
/** A card whose list runs edge to edge: the body loses its side padding, the card clips the rows. */
const LIST_CARD = "overflow-hidden";
const LIST_BODY = "px-0 pt-1 pb-2 sm:px-0 sm:pb-3";

function Chevron({ className }: { className?: string }) {
	return (
		<ChevronRightIcon
			className={cn(
				"-mr-1 size-4 shrink-0 text-muted-foreground/70 transition-transform",
				className,
			)}
			aria-hidden="true"
		/>
	);
}

/** The middle of a row: the name and its figure on one line, the bar under them. */
function RowBody({
	name,
	figure,
	figureClassName,
	bar,
}: {
	name: React.ReactNode;
	figure: React.ReactNode;
	figureClassName?: string;
	bar?: React.ReactNode;
}) {
	return (
		<span className="flex min-w-0 flex-1 flex-col gap-1.5">
			<span className="flex w-full items-baseline gap-2">
				{/* a long name wraps to a second line rather than be cut */}
				<span className="min-w-0 flex-1 text-pretty break-words font-medium text-body leading-snug">
					{name}
				</span>
				<span
					className={cn(
						// one step smaller on a 360 px phone, so "Family, travel & gifts" keeps one line
						"amount shrink-0 text-right text-meta min-[400px]:text-body",
						figureClassName ?? "text-muted-foreground",
					)}
				>
					{figure}
				</span>
			</span>
			{bar ? <span className="block w-full">{bar}</span> : null}
		</span>
	);
}

/**
 * The colour of an envelope's bar. A closed month takes it from the figure the row writes (over is red,
 * anything else is ink), never a red bar beside "£33 left". The current month keeps the pace status,
 * except an envelope spent exactly to its plan (a covered overspend): done, not in the red.
 */
function rowStatus(
	e: EnvelopeStatus,
	isCurrent: boolean,
	format: MoneyFormat,
): StatusLevel {
	const f = envelopeFigure(e, format);
	if (f.over) return "alert";
	if (!isCurrent) return "good";
	if (f.left === 0 && !f.watchOnly && e.status === "alert") return "neutral";
	return e.status;
}

/**
 * One envelope: its name, ONE figure (left, available or over) and the bar. Plan, spent, the
 * projection and the engine's advice are a tap away (EnvelopeSheet).
 */
function EnvelopeRow({
	e,
	marker,
	isCurrent,
	onOpen,
}: {
	e: EnvelopeStatus;
	marker: number | null;
	isCurrent: boolean;
	onOpen: (e: EnvelopeStatus) => void;
}) {
	const format = useFormat();
	const f = envelopeFigure(e, format);
	const status = rowStatus(e, isCurrent, format);
	// over is red wherever it is written; a worrying pace (still in budget) is amber
	const tone = f.over
		? STATUS.alert.text
		: status === "watch" || status === "alert"
			? STATUS.watch.text
			: "";
	return (
		<li>
			<ButtonBase
				type="button"
				onClick={() => onOpen(e)}
				aria-haspopup="dialog"
				// one clear name for a screen reader instead of every number in the row
				aria-label={`${e.label}: ${f.text}${status === "watch" || status === "alert" ? `, ${STATUS_WORD[status].toLowerCase()}` : ""}. Details`}
				className={ROW}
			>
				<EnvelopeGlyph envelope={e.envelope} size="sm" className="size-9" />
				<RowBody
					name={e.label}
					figure={f.text}
					figureClassName={tone ? cn(tone, "font-medium") : undefined}
					bar={
						f.pot > 0 && !f.watchOnly ? (
							<PaceMeter
								value={e.spentCents / f.pot}
								// the list keeps the fill and the pace tick; the projection and its legend live
								// in the envelope's sheet. Red only when the money itself is over
								marker={e.kind === "flexible" ? marker : null}
								status={f.over ? "alert" : "good"}
								label={`${e.label}: ${format.percent(e.progress)} of plan`}
								size="row"
							/>
						) : null
					}
				/>
				<Chevron className="group-hover:translate-x-0.5" />
			</ButtonBase>
		</li>
	);
}

/** Uncategorised while transactions wait to be sorted: a caution dot beside the name and the count to
 * sort, opening that list (Activity). Its words differ from Activity's "To review" on purpose (that list
 * counts more). */
function ToSortRow({ count, label }: { count: number; label: string }) {
	return (
		<li>
			<Link
				to="/transactions"
				search={{ toReview: 1 }}
				state={FROM_MONTH}
				aria-label={`${label}: ${count} to sort. Sort them`}
				className={ROW}
			>
				<EnvelopeGlyph envelope="other" size="sm" className="size-9" />
				<RowBody
					name={
						<span className="inline-flex items-center gap-2">
							{label}
							<span
								aria-hidden="true"
								className="size-2 shrink-0 rounded-full bg-caution-dot"
							/>
						</span>
					}
					figure={`${count} to sort`}
					figureClassName="text-foreground"
				/>
				<Chevron className="group-hover:translate-x-0.5" />
			</Link>
		</li>
	);
}

/** Without a bank: what left the account and no line says, seen between two balances. Not a line of theirs:
 * nothing opens. */
function NotWrittenRow({ cents }: { cents: number }) {
	const { whole } = useFormat();
	return (
		<li className={cn("flex min-h-15 items-center gap-3 py-2.5", CARD_PAD_X)}>
			<EnvelopeGlyph icon="circle-help" size="sm" className="size-9" />
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="flex items-baseline justify-between gap-3">
					<span className="font-medium text-body">Not written down</span>
					<span className="amount text-body">{whole(cents)}</span>
				</span>
				<span className="text-pretty text-caption text-muted-foreground">
					Your balances show it, no line says it.
				</span>
			</div>
		</li>
	);
}

/** One fixed charge's figure: paid, over, or under plan (slack, not money still to pay). */
function fixedFigure(
	planCents: number,
	spentCents: number,
	{ whole }: MoneyFormat,
) {
	if (spentCents > planCents)
		return {
			text: `${whole(spentCents - planCents)} over`,
			over: true,
		};
	if (spentCents === planCents) return { text: "Paid", over: false };
	return {
		text: `${whole(planCents - spentCents)} under plan`,
		over: false,
	};
}

/** The receipt glyph of the fixed charges, the shape of EnvelopeGlyph. */
function FixedGlyph() {
	return (
		<span
			aria-hidden="true"
			className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground [&_svg]:size-4"
		>
			<ReceiptTextIcon />
		</span>
	);
}

/** The fixed envelopes folded into one row (they are projected on their dates): it opens a sheet with
 * one row per charge, each opening its transactions for the viewed month. */
function FixedRow({
	fixed,
	period,
}: {
	fixed: EnvelopeStatus[];
	period: Period;
}) {
	const [open, setOpen] = useState(false);
	const format = useFormat();
	const { percent, unit, whole } = format;
	// the totals add up the rows as shown (whole units), so the header is exactly their sum
	const shown = (c: number) => Math.round(c / unit) * unit;
	const plan = fixed.reduce((s, e) => s + shown(e.planCents), 0);
	const spent = fixed.reduce((s, e) => s + shown(e.spentCents), 0);
	const total = fixedFigure(plan, spent, format);
	const text = total.text === "Paid" ? "All paid" : total.text;
	const paid = percent(plan ? spent / plan : 0);

	const parts =
		total.text === "Paid"
			? null
			: figureParts(whole(Math.abs(plan - spent)), format);
	return (
		<li>
			<ButtonBase
				type="button"
				aria-haspopup="dialog"
				aria-label={`Fixed charges: ${text}, ${paid} paid. Details`}
				onClick={() => setOpen(true)}
				className={ROW}
			>
				<FixedGlyph />
				<RowBody
					name="Fixed charges"
					figure={text}
					figureClassName={
						total.over ? cn(STATUS.alert.text, "font-medium") : undefined
					}
					bar={
						<PaceMeter
							value={plan ? spent / plan : 0}
							status={total.over ? "alert" : "good"}
							label={`Fixed charges: ${paid} paid`}
							size="row"
						/>
					}
				/>
				<Chevron className="group-hover:translate-x-0.5" />
			</ButtonBase>
			<ResponsiveSheet
				open={open}
				onOpenChange={setOpen}
				title="Fixed charges"
				description="Paid on their dates"
			>
				<div className="flex flex-col gap-5">
					<div className="flex flex-col gap-3">
						{parts ? (
							<Figure
								value={parts.value}
								unit={parts.unit}
								suffix={total.over ? "over" : "under plan"}
								tone={total.over ? "negative" : undefined}
							/>
						) : (
							<Figure value="All paid" />
						)}
						<PaceMeter
							value={plan ? spent / plan : 0}
							status={total.over ? "alert" : "good"}
							label={`Fixed charges: ${paid} paid`}
							size="hero"
						/>
					</div>
					<RowList inset={48}>
						{fixed.map((e) => {
							const f = fixedFigure(
								shown(e.planCents),
								shown(e.spentCents),
								format,
							);
							return (
								<li key={e.envelope}>
									<Link
										to="/transactions"
										search={{ envelope: e.envelope, ...period }}
										state={FROM_MONTH}
										aria-label={`${e.label}: ${f.text}, ${whole(e.spentCents)} of ${whole(e.planCents)}. Its transactions`}
										className={SHEET_ROW}
									>
										<EnvelopeGlyph
											envelope={e.envelope}
											size="sm"
											className="size-9"
										/>
										<RowBody
											name={e.label}
											figure={f.text}
											figureClassName={
												f.over
													? cn(STATUS.alert.text, "font-medium")
													: undefined
											}
											bar={
												e.planCents > 0 ? (
													<PaceMeter
														value={e.spentCents / e.planCents}
														status={f.over ? "alert" : "good"}
														label={`${e.label}: ${percent(e.progress)} paid`}
														size="row"
													/>
												) : null
											}
										/>
										<Chevron className="group-hover:translate-x-0.5" />
									</Link>
								</li>
							);
						})}
					</RowList>
				</div>
			</ResponsiveSheet>
		</li>
	);
}

/** The data tones of the flow (one ink at three strengths, far enough apart that neighbours differ in
 * light and dark): spent is the light one, set aside (the pockets) the full one, the loan between
 * them. What is not spent yet is the faintest ink; the savings rate bar runs on the track. */
const SPENT = "bg-data/35";
const SET_ASIDE = "bg-data";
const TO_LOAN = "bg-data/65";
const REST = "bg-foreground/8";
const TRACK = "bg-foreground/12";
/** The savings status scoped to its metric, for a month whose Safe to spend is short, or that spent more
 * than its plan: "Savings on track" never reads as the whole month being fine. */
const SAVINGS_STATUS: Record<StatusLevel, string> = {
	good: "Savings on track",
	watch: "Savings to watch",
	alert: "Savings need a move",
	info: "Savings to watch",
	neutral: "Savings",
};

function monthTotals({ envelopes, notWrittenCents = 0 }: MonthView) {
	const planned = envelopes.reduce((s, e) => s + e.planCents, 0);
	const spent =
		envelopes.reduce((s, e) => s + e.spentCents, 0) +
		Math.max(0, notWrittenCents);
	return { planned, spent, over: spent > planned };
}

/**
 * What the month set aside, split into the pockets and the loan. The view gives one sum (pockets +
 * loan): the repayment goes out whole in one transfer, so the sum counts against the loan first
 * and the pockets get the rest (the split Today's Details and Settings show).
 */
function setAsideSplit(view: MonthView) {
	const sum = Math.max(0, view.flow.setAsideCents);
	const repaid = Math.min(sum, Math.max(0, view.plan.debtTargetCents));
	return { pockets: sum - repaid, repaid };
}

/**
 * Where what came in minus spent and set aside goes before payday: the fixed charges still to come,
 * what the envelopes still have planned, the pockets and the loan still to move, each with its cents
 * as Today's Details writes them, then what they leave ("Left before Today's holds"). Today also keeps
 * the one-offs, the buffer and the provisions, which the month view does not hold, so the sheet says so
 * and ends on Today's Safe to spend (a link, not a figure of its own: one fact has one number).
 * One-offs kept out of the savings rate follow.
 */
function RestSheet({
	open,
	onOpenChange,
	view,
	restCents,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	view: MonthView;
	restCents: number;
}) {
	const { loan } = useShown();
	const f = view.flow;
	const open_ = (e: EnvelopeStatus) => Math.max(0, e.planCents - e.spentCents);
	// a fixed envelope's projection is what it spent plus the charges still expected on their dates; its
	// slack under plan is not money still to pay
	const due = view.envelopes
		.filter((e) => e.kind === "fixed")
		.reduce((s, e) => s + Math.max(0, e.projectedCents - e.spentCents), 0);
	// groceries' plan holds the meal vouchers (a separate card, never in "In"): only the bank part counts
	const monthlyVouchers = (() => {
		const g = view.envelopes.find((e) => e.envelope === "groceries");
		const line =
			view.plan.lines.find((l) => l.envelope === "groceries")?.amountCents ?? 0;
		return g ? Math.max(0, g.planCents - line) : 0;
	})();
	const vouchersSpent = mealVoucherCents(view);
	const envelopesOpen = view.envelopes
		.filter((e) => e.kind !== "fixed" && e.kind !== "watch")
		.reduce(
			(s, e) =>
				s +
				(e.envelope === "groceries"
					? Math.max(
							0,
							e.planCents - monthlyVouchers - (e.spentCents - vouchersSpent),
						)
					: open_(e)),
			0,
		);
	const moved = setAsideSplit(view);
	const steps = [
		{ label: "Fixed charges to come", cents: due },
		{ label: "Envelopes still open", cents: envelopesOpen },
		{
			label: "Set aside, still to move",
			cents: Math.max(0, view.plan.savingsTargetCents - moved.pockets),
		},
		{
			label: `To ${loan}, still to move`,
			cents: loan ? Math.max(0, view.plan.debtTargetCents - moved.repaid) : 0,
		},
	].filter((x) => x.cents > 0);
	// what the rows above leave, printed so no number stays implied (Today then holds more from it)
	const left = restCents - steps.reduce((sum, x) => sum + x.cents, 0);
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Where the rest goes"
			description={`In, minus spent and set aside, before ${view.byPay === false ? "the month ends" : "payday"}`}
		>
			<div className="flex flex-col gap-5">
				<div className="flex flex-col divide-y divide-border">
					<dl className="flex flex-col divide-y divide-border">
						<Line label="Not spent yet">
							<Money cents={restCents} className="font-medium" />
						</Line>
						{steps.map((x) => (
							<Line key={x.label} label={x.label}>
								<Money cents={-x.cents} signed className="font-medium" />
							</Line>
						))}
						<Line label="Left before Today’s holds" strong>
							<Money
								cents={left}
								signed
								tone={left < 0 ? "negative" : "neutral"}
								className="font-semibold"
							/>
						</Line>
					</dl>
					{/* what Today holds besides: said, not summed (the view has none of it) */}
					<p className="py-2.5 text-meta text-muted-foreground">
						Also kept on Today: one-offs, buffer, provisions
					</p>
					{/* the bottom line is Today's: the same words, its figure there */}
					<Link
						to="/"
						state={FROM_MONTH}
						aria-label={`Safe to spend${view.short ? ": short this month" : ""}. On Today`}
						className="pressable group -mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 font-semibold text-body outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
					>
						<span className="min-w-0 flex-1">Safe to spend</span>
						{view.short ? <span className="text-negative">Short</span> : null}
						<Chevron className="group-hover:translate-x-0.5" />
					</Link>
				</div>
				{f.exceptionalInCents || f.exceptionalOutCents ? (
					<div className="flex flex-col gap-1">
						<h3 className="font-medium text-meta text-muted-foreground">
							One-offs, kept out of the savings rate
						</h3>
						<dl className="flex flex-col divide-y divide-border">
							{f.exceptionalInCents ? (
								<Line label="In">
									<Money cents={f.exceptionalInCents} className="font-medium" />
								</Line>
							) : null}
							{f.exceptionalOutCents ? (
								<Line label="Out">
									<Money
										cents={-f.exceptionalOutCents}
										signed
										className="font-medium"
									/>
								</Line>
							) : null}
						</dl>
					</div>
				) : null}
			</div>
		</ResponsiveSheet>
	);
}

/**
 * The flow tab's card: the projected savings rate (the figure Today shows) against the plan, then one
 * bar of what came in (the whole bar) split into spent, set aside and the rest, and a way to where the
 * rest goes.
 */
function FlowPanel({
	view,
	notStarted,
}: {
	view: MonthView;
	notStarted: boolean;
}) {
	const [restOpen, setRestOpen] = useState(false);
	const format = useFormat();
	const { formatDay, percent } = format;
	const { loan } = useShown();
	const r = view.savingsRate;
	const f = view.flow;
	// one bar: the whole of it is what came in (or what went out, if more did)
	const max = Math.max(f.inCents, f.outCents + f.setAsideCents, 1);
	const share = (v: number) => Math.max(0, v / max);
	const scale = Math.max(0.5, r.target * 1.6, r.projected * 1.15);
	const at = (v: number) => `${Math.max(0, Math.min(1, v / scale)) * 100}%`;
	const rate = figureParts(percent(r.projected), format);
	// a month only partly written has no rate to show: it would say they save everything, or nothing
	const noRate = view.source === "written" && !notStarted;
	const restCents = f.inCents - f.outCents - f.setAsideCents;
	// history is never judged in red or amber: a closed month only gets the good colour when it was good
	const dot = view.isCurrent
		? STATUS[r.status]
		: r.status === "good"
			? STATUS.good
			: null;
	const statusText = view.isCurrent
		? view.short || monthTotals(view).over
			? SAVINGS_STATUS[r.status]
			: STATUS_WORD[r.status]
		: r.status === "good"
			? r.projected >= r.target
				? "Plan reached"
				: "Close to plan"
			: null;
	// set aside is the pockets only; the loan is a segment of its own (as Settings and Review say it)
	const moved = setAsideSplit(view);
	const repays = loan && (moved.repaid > 0 || view.plan.debtTargetCents > 0);
	// the segments of the bar, a 2px gap between them; In is the whole bar, so its swatch is the track
	const segments = [
		{ key: "spent", width: share(f.outCents), tone: SPENT },
		{ key: "aside", width: share(moved.pockets), tone: SET_ASIDE },
		{ key: "loan", width: share(moved.repaid), tone: TO_LOAN },
		// fainter than the track, so the light Spent segment stays apart from it
		{ key: "rest", width: share(restCents), tone: REST },
	].filter((x) => x.width > 0);
	const flows = [
		// In is the whole bar, not one of its segments: an outline ring, never a filled dot
		{
			label: "In",
			cents: f.inCents,
			dot: "ring-1 ring-muted-foreground/70 ring-inset",
		},
		{ label: "Spent", cents: f.outCents, dot: SPENT },
		{ label: "Set aside", cents: moved.pockets, dot: SET_ASIDE },
		...(repays
			? [{ label: `To ${loan}`, cents: moved.repaid, dot: TO_LOAN }]
			: []),
	];
	return (
		<Card bodyClassName="flex flex-col gap-5">
			{notStarted ? (
				// not started: the plan only, no verdict
				<p className="text-pretty text-body text-muted-foreground">
					This month starts on {formatDay(view.start)}. Savings plan{" "}
					<span className="amount text-foreground">{percent(r.target)}</span>.
				</p>
			) : noRate ? null : (
				<div className="flex flex-col gap-3">
					<div className="flex flex-col gap-1">
						<p className="text-meta text-muted-foreground">
							{view.isCurrent ? "Projected savings rate" : "Savings rate"}
						</p>
						<Figure value={rate.value} unit={rate.unit} />
					</div>
					<div
						className="relative h-4"
						role="img"
						aria-label={`Savings rate ${percent(r.projected)}${view.isCurrent ? " projected" : ""}, plan ${percent(r.target)}`}
					>
						<div
							className={cn("absolute inset-x-0 top-1 h-2 rounded-full", TRACK)}
						/>
						<div
							className={cn(
								"absolute top-1 left-0 h-2 rounded-full",
								SET_ASIDE,
							)}
							style={{ width: at(r.projected) }}
						/>
						<div
							className="-translate-x-1/2 absolute top-0 h-4 w-0.5 rounded-full bg-foreground"
							style={{ left: at(r.target) }}
						/>
					</div>
					<p className="flex items-center gap-1.5 text-meta text-muted-foreground">
						{dot ? (
							<span
								aria-hidden="true"
								className={cn("size-2 shrink-0 rounded-full", dot.fill)}
							/>
						) : null}
						{statusText ? (
							<span className="font-medium text-foreground">{statusText}</span>
						) : null}
						{statusText ? <span aria-hidden="true">·</span> : null}
						<span>
							{statusText ? "plan" : "Plan"}{" "}
							<span className="amount text-foreground">
								{percent(r.target)}
							</span>
						</span>
					</p>
				</div>
			)}
			<div
				className={cn(
					"flex flex-col gap-3",
					!noRate && "border-border border-t pt-4",
				)}
			>
				<div
					className="flex h-2 gap-0.5 overflow-hidden rounded-full"
					aria-hidden="true"
				>
					{segments.map((x) => (
						<div
							key={x.key}
							className={cn(
								"h-full first:rounded-l-full last:rounded-r-full",
								x.tone,
							)}
							style={{ flexGrow: x.width, flexBasis: 0 }}
						/>
					))}
				</div>
				<dl
					className={cn(
						"grid gap-3",
						flows.length > 3
							? "grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
							: "grid-cols-3",
					)}
				>
					{flows.map((x) => (
						<div key={x.label} className="flex flex-col gap-0.5">
							<dt className="flex items-center gap-1.5 text-caption text-muted-foreground">
								<span
									className={cn("size-2 shrink-0 rounded-full", x.dot)}
									aria-hidden="true"
								/>
								{x.label}
							</dt>
							<dd>
								<Money
									cents={x.cents}
									whole
									className="font-semibold text-title"
								/>
							</dd>
						</div>
					))}
				</dl>
				{view.notWrittenCents ? (
					<p className="text-pretty text-meta text-muted-foreground">
						{view.notWrittenCents > 0 ? "Spent" : "In"} counts{" "}
						{format.whole(Math.abs(view.notWrittenCents))} that no line says:
						your balances show it.
					</p>
				) : null}
				{view.leftOut ? (
					<p className="text-pretty text-meta text-muted-foreground">
						{view.leftOut}
					</p>
				) : null}
				{view.isCurrent && view.short ? (
					// the status above is scoped to savings; the month's other fact, said once, links to
					// where its figure lives
					<Link
						to="/"
						state={FROM_MONTH}
						className="pressable group -mx-2 flex min-h-11 items-center gap-1 rounded-lg px-2 text-meta text-muted-foreground outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
					>
						<span className="min-w-0 flex-1">
							Safe to spend is short until{" "}
							{view.byPay === false ? "the month ends" : "payday"}
						</span>
						<Chevron className="group-hover:translate-x-0.5" />
					</Link>
				) : null}
				{view.isCurrent && restCents > 0 ? (
					<div className="flex justify-start">
						{/* it opens a sheet on this screen: no glyph */}
						<Button
							variant="quiet"
							size="sm"
							className="-ml-2.5 pointer-coarse:-ml-3.5"
							aria-haspopup="dialog"
							onClick={() => setRestOpen(true)}
						>
							Where the rest goes
						</Button>
					</div>
				) : null}
			</div>
			<RestSheet
				open={restOpen}
				onOpenChange={setRestOpen}
				view={view}
				restCents={restCents}
			/>
		</Card>
	);
}

/**
 * One "what moved" line read back from the engine's sentence ("Personal & shopping: £128 over (heading
 * for £612 for £484 planned), mostly Zara (£98)."): the envelope, the overrun and the merchant. Null
 * for any other sentence ("Every envelope is on pace for the plan.").
 */
function movedLine(line: string) {
	const m =
		/^(.+?): (.+?) over \((heading for|spent) [^)]*\)(?:, mostly (.+) \([^()]*\))?\.$/u.exec(
			line,
		);
	return m
		? {
				label: m[1],
				over: m[2],
				projected: m[3] === "heading for",
				merchant: m[4] ?? null,
			}
		: null;
}

/** A list card's total, on the right of its title (muted, whole units). */
function HeaderTotal({ children }: { children: React.ReactNode }) {
	return (
		<span className="amount text-body text-muted-foreground">{children}</span>
	);
}

/**
 * What moved this month: the envelopes explaining the gap to plan. Each writes the figure its Envelopes
 * row writes ("£68 over"), the projection under it as secondary text ("≈£119 by the end, mostly
 * Zara"), and opens its sheet. The total over sits on the right of the title.
 */
function MovedPanel({
	view,
	onOpen,
}: {
	view: MonthView;
	onOpen: (e: EnvelopeStatus) => void;
}) {
	const format = useFormat();
	const rows = view.explanation.flatMap((text) => {
		const row = movedLine(text);
		return row ? [{ text, ...row }] : [];
	});
	if (!rows.length) return null;
	const totalOver = rows.reduce((s, row) => {
		const env = view.envelopes.find((e) => e.label === row.label);
		const f = env ? envelopeFigure(env, format) : null;
		return s + (f?.over ? -f.left : 0);
	}, 0);
	return (
		<Card
			title="What moved this month"
			className={LIST_CARD}
			bodyClassName={LIST_BODY}
			action={
				totalOver > 0 ? (
					<HeaderTotal>{format.whole(totalOver)} over</HeaderTotal>
				) : null
			}
		>
			<CardList>
				{rows.map((row) => {
					const env = view.envelopes.find((e) => e.label === row.label);
					const f = env ? envelopeFigure(env, format) : null;
					const figure =
						f?.over || !f ? (f?.text ?? `${row.over} over`) : f.text;
					const over = f ? f.over : true;
					const projection = row.projected
						? `≈${row.over} over by the end`
						: null;
					const merchant = row.merchant ? `mostly ${row.merchant}` : null;
					const body = (
						<>
							<EnvelopeGlyph
								envelope={env?.envelope ?? "other"}
								size="sm"
								className="size-9"
							/>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="flex items-baseline gap-2">
									<span className="min-w-0 flex-1 text-pretty break-words font-medium text-body leading-snug">
										{row.label}
									</span>
									<span
										className={cn(
											"amount shrink-0 font-medium text-meta min-[400px]:text-body",
											over ? "text-negative" : "text-muted-foreground",
										)}
									>
										{figure}
									</span>
								</span>
								{projection || merchant ? (
									<span className="text-pretty text-meta text-muted-foreground">
										{projection ? (
											<span className="amount text-negative">{projection}</span>
										) : null}
										{projection && merchant ? ", " : null}
										{merchant && !projection
											? merchant.replace(/^m/, "M")
											: merchant}
									</span>
								) : null}
							</span>
						</>
					);
					return (
						<li key={row.text}>
							{env ? (
								<ButtonBase
									type="button"
									aria-haspopup="dialog"
									aria-label={`${row.label}: ${figure}${projection ? `, ${projection}` : ""}. Details`}
									onClick={() => onOpen(env)}
									className={ROW}
								>
									{body}
									<Chevron className="group-hover:translate-x-0.5" />
								</ButtonBase>
							) : (
								<div
									className={cn(
										CARD_PAD_X,
										"flex min-h-14 items-center gap-3 py-2.5",
									)}
								>
									{body}
								</div>
							)}
						</li>
					);
				})}
			</CardList>
		</Card>
	);
}

/**
 * The month's three biggest expenses, a payment list (every row signed, with its cents), no total (the
 * sum of a top three means nothing). A row opens the transaction's detail (TxDetail, as Activity does): the view
 * holds its id, the row itself is read when tapped.
 */
function BiggestPanel({ view }: { view: MonthView }) {
	const { formatDay, money } = useFormat();
	// envelope spending only: a fixed charge (rent, insurance) is not a choice to look back on
	const fixedIds = new Set(
		view.envelopes.filter((e) => e.kind === "fixed").map((e) => e.envelope),
	);
	const top = view.topExpenses
		.filter((t) => !t.envelope || !fixedIds.has(t.envelope))
		.slice(0, 3);
	const router = useRouter();
	const [picked, setPicked] = useState<(typeof top)[number] | null>(null);
	const [tx, setTx] = useState<TxRow | null>(null);
	const [failed, setFailed] = useState(false);
	const [changed, setChanged] = useState(false);
	// the transaction sheet's view state: the detail, or its category list swapped in ("‹ merchant" back)
	const detail = useTxDetailState(tx);
	useEffect(() => {
		if (!picked) return;
		let live = true;
		setTx(null);
		setFailed(false);
		actions
			.listTransactions({ from: picked.day, to: picked.day, limit: 200 })
			.then((p) => {
				if (!live) return;
				const row = p.items.find((t) => t.id === picked.txId) ?? null;
				setTx(row);
				setFailed(!row);
			})
			.catch(() => live && setFailed(true));
		return () => {
			live = false;
		};
	}, [picked]);
	if (!top.length) return null;
	const close = () => {
		detail.close();
		setPicked(null);
		// a category changed in the detail: the month's figures move with it
		if (changed) {
			setChanged(false);
			void router.invalidate();
		}
	};
	return (
		<Card
			id="top"
			className={cn("scroll-mt-32", LIST_CARD)}
			bodyClassName={LIST_BODY}
			title="Biggest expenses"
		>
			<CardList>
				{top.map((t) => (
					<li key={t.txId}>
						<ButtonBase
							type="button"
							aria-haspopup="dialog"
							aria-label={`${t.merchant}, ${formatDay(t.day)}: ${money(-t.amountCents)}. Details`}
							onClick={() => setPicked(t)}
							className={ROW}
						>
							<EnvelopeGlyph
								envelope={t.envelope}
								size="sm"
								className="size-9"
							/>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="text-pretty break-words font-medium text-body leading-snug">
									{t.merchant}
								</span>
								<span className="text-meta text-muted-foreground">
									{formatDay(t.day)}
								</span>
							</span>
							<Money cents={-t.amountCents} className="text-body" />
							<Chevron className="group-hover:translate-x-0.5" />
						</ButtonBase>
					</li>
				))}
			</CardList>
			<ResponsiveSheet
				open={Boolean(picked)}
				onOpenChange={(o) => !o && close()}
				{...detail.sheet}
				title={tx ? detail.sheet.title : (picked?.merchant ?? "")}
			>
				{tx ? (
					<TxDetail
						tx={tx}
						accounts={[]}
						onChange={(t) => {
							setTx(t);
							setChanged(true);
						}}
						onRemoved={close}
						state={detail}
					/>
				) : failed ? (
					<p className="py-6 text-center text-body text-muted-foreground">
						Couldn’t load this transaction.
					</p>
				) : (
					<div className="grid place-items-center py-10">
						<Spinner />
					</div>
				)}
			</ResponsiveSheet>
		</Card>
	);
}

const TABS = [
	{ value: "envelopes", label: "Envelopes" },
	{ value: "flow", label: "Flow" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const TAB_VALUES = TABS.map((t) => t.value);
// the old "Biggest" tab (a saved link): its list now sits under Flow
const TAB_ALIASES = { top: "flow" } as const;

export function MonthScreen({
	view,
	currentMonth,
	onMonth,
}: {
	view: MonthView;
	/** the budget month today is in (the switcher stops there) */
	currentMonth: MonthKey;
	onMonth: (m: MonthKey) => void;
}) {
	const format = useFormat();
	const { formatDay, formatMonthKey, percent } = format;
	const [tab, setTab] = useScreenTab<Tab>(
		"month",
		TAB_VALUES,
		"envelopes",
		TAB_ALIASES,
	);
	const [cover, setCover] = useState<EnvelopeStatus | null>(null);
	const [moveOpen, setMoveOpen] = useState(false);
	const [editOpen, setEditOpen] = useState(false);
	const [shown, setShown] = useState<EnvelopeStatus | null>(null);
	const [detailOpen, setDetailOpen] = useState(false);
	const fixed = view.envelopes.filter((e) => e.kind === "fixed");
	const rest = view.envelopes.filter((e) => e.kind !== "fixed");
	const marker =
		view.isCurrent && view.daysTotal ? view.daysElapsed / view.daysTotal : null;
	// a month after the current one (only through a stale link): nothing closed, nothing judged
	const notStarted = view.month > currentMonth;
	const { planned, spent, over: totalOver } = monthTotals(view);
	const unallocated = view.unallocatedCents ?? null;
	// the engine adds the meal vouchers to the groceries plan (they are spent on their own card): the
	// plan editor says so, or its total would not match "planned" here
	const vouchers =
		planned - view.plan.lines.reduce((s, l) => s + l.amountCents, 0);
	const period = { from: view.start, to: view.end };
	// cash and uncategorised are never covered (Cover overspending leaves watch envelopes out)
	const over = rest.filter(
		(e) => e.kind !== "watch" && envelopeFigure(e, format).over,
	);
	const coverable = over.some((e) => canCover(view, e.envelope));
	const toSort = view.toReview;
	const hasOther = rest.some((e) => e.envelope === "other");
	const openCover = () => {
		setCover(null);
		setMoveOpen(true);
	};

	const envelopes = (
		<Card className={LIST_CARD} bodyClassName="px-0 pt-4 pb-2 sm:px-0 sm:pb-3">
			{view.envelopes.length ? (
				<>
					<div className={cn(CARD_PAD_X, "flex flex-col gap-2 pb-2")}>
						<div className="flex items-center justify-between gap-3">
							{/* the total over is red, like every "over"; under the plan it is ink */}
							<p className="min-w-0 text-body text-muted-foreground">
								Spent{" "}
								<Money
									cents={spent}
									whole
									tone={totalOver ? "negative" : "neutral"}
									className={cn(
										"font-semibold",
										!totalOver && "text-foreground",
									)}
								/>{" "}
								of <Money cents={planned} whole />
							</p>
							<Button
								variant="quiet"
								size="sm"
								className="-mr-2.5 shrink-0 pointer-coarse:-mr-3.5"
								onClick={() => setEditOpen(true)}
							>
								Edit plan
							</Button>
						</div>
						<PaceMeter
							value={planned ? spent / planned : 0}
							status={totalOver ? "alert" : "good"}
							label={`${percent(planned ? spent / planned : 0)} of the plan spent`}
							size="row"
						/>
					</div>
					{planned === 0 && view.isCurrent ? (
						<p
							className={cn(CARD_PAD_X, "pb-2 text-meta text-muted-foreground")}
						>
							No plan yet. Edit plan is where you say what you are paid and what
							each envelope may take.
						</p>
					) : null}
					{unallocated !== null && unallocated < 0 ? (
						<p className={cn(CARD_PAD_X, "pb-2 text-caution text-meta")}>
							The plan promises <Money cents={-unallocated} whole /> more than
							the pay.
						</p>
					) : null}
					<CardList>
						{fixed.length ? <FixedRow fixed={fixed} period={period} /> : null}
						{rest.map((e) =>
							e.envelope === "other" && toSort > 0 ? (
								<ToSortRow key={e.envelope} count={toSort} label={e.label} />
							) : (
								<EnvelopeRow
									key={e.envelope}
									e={e}
									marker={marker}
									isCurrent={view.isCurrent}
									onOpen={(x) => {
										setShown(x);
										setDetailOpen(true);
									}}
								/>
							),
						)}
						{toSort > 0 && !hasOther ? (
							<ToSortRow count={toSort} label="Uncategorised" />
						) : null}
						{(view.notWrittenCents ?? 0) > 0 ? (
							<NotWrittenRow cents={view.notWrittenCents ?? 0} />
						) : null}
					</CardList>
				</>
			) : (
				<p className="px-4 py-6 text-center text-body text-muted-foreground">
					No plan for this month yet.
				</p>
			)}
			{/* nothing free to cover it: no button and no line (each envelope's sheet says why it waits) */}
			{view.isCurrent && over.length && coverable ? (
				<div className={cn(CARD_PAD_X, "flex justify-end pt-1")}>
					{/* it opens a sheet on this screen: no glyph */}
					<Button
						variant="quiet"
						size="sm"
						className="-mr-2.5 pointer-coarse:-mr-3.5"
						onClick={openCover}
					>
						Cover overspending
					</Button>
				</div>
			) : null}
		</Card>
	);

	return (
		<>
			<PageHeader
				title={formatMonthKey(view.month)}
				// the switcher sits on the trailing side, beside the gear
				actions={
					<MonthSwitcher
						month={view.month}
						current={currentMonth}
						onMonth={onMonth}
					/>
				}
				description={
					view.isCurrent
						? // the budget month is a pay cycle: its dates, then the days to payday
							`${formatDay(view.start)} to ${formatDay(view.end)} · ${plural(view.daysLeft ?? view.daysTotal - view.daysElapsed, "day")} left`
						: notStarted
							? `Starts ${formatDay(view.start)}`
							: `Closed, ${formatDay(view.start)} to ${formatDay(view.end)}`
				}
			/>
			<ScreenTabs
				tabs={TABS}
				value={tab}
				onChange={setTab}
				label="Month views"
				desktop="grid"
				className="-mt-2.5 gap-4 lg:mt-0"
			>
				<div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start lg:gap-5">
					<ScreenTabPanel value="envelopes" className={TAB_PANEL}>
						{envelopes}
					</ScreenTabPanel>
					<ScreenTabPanel value="flow" className={TAB_PANEL}>
						<FlowPanel view={view} notStarted={notStarted} />
						<MovedPanel
							view={view}
							onOpen={(x) => {
								setShown(x);
								setDetailOpen(true);
							}}
						/>
						<BiggestPanel view={view} />
					</ScreenTabPanel>
				</div>
			</ScreenTabs>

			<EnvelopeSheet
				envelope={shown}
				open={detailOpen}
				onOpenChange={setDetailOpen}
				view={view}
				period={period}
				marker={marker}
				voucherCents={mealVoucherCents(view)}
			/>
			<MoveBudgetSheet
				open={moveOpen}
				onOpenChange={setMoveOpen}
				view={view}
				to={cover?.envelope ?? null}
			/>
			<EditPlanSheet
				open={editOpen}
				onOpenChange={setEditOpen}
				plan={view.plan}
				month={view.month}
				voucherCents={vouchers > 0 ? vouchers : 0}
				showVersion
			/>
		</>
	);
}
