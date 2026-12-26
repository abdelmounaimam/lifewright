// An envelope opened from Month: a plain title (its name, its kind under it), the figure the row shows,
// then what the row leaves out (spent against plan with its cents, the gap at the end of the month at
// this pace, how to read the bar, the engine's advice), a quiet "Its transactions ›" link for the viewed month, and in the
// footer "Cover it" when it went over and something can cover it: the cover form then swaps in place,
// "‹ Groceries" back to the envelope. A status pill only where the figure does not already say it (an
// envelope still in budget but on a worrying pace).

import { Button } from "@lifewright/ui/button";
import { Figure } from "@lifewright/ui/figure";
import { ButtonLink } from "@lifewright/ui/link";
import { PaceMeter } from "@lifewright/ui/pace-meter";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { Line, Well } from "@lifewright/ui/well";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import type { EnvelopeStatus, MonthView } from "#/finance/contract";
import { donorLeft } from "#/finance/engine";
import { figureParts } from "#/lib/amounts";
import { KIND_LABEL } from "#/lib/categories";
import { glueNumbers, type MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { Money, STATUS_WORD } from "../ui";
import { COVER_DESCRIPTION, canCover, CoverForm } from "./move-budget-sheet";

/** The history state of a link that leaves Month: the shell shows "‹ Month" on arrival. Not a literal at
 * the call site, so it type checks whether or not HistoryState declares `from`. */
export const FROM_MONTH: { from: string } = { from: "Month" };

/**
 * Groceries count the meal vouchers too, spent on a separate card the bank never shows: the engine adds
 * the monthly voucher budget to the plan line and spreads it evenly over the month in Spent. The gap
 * between the envelope's plan and its plan line is that budget; the share for the days gone is what
 * Spent holds beyond the bank transactions.
 */
export function mealVoucherCents(
	view: Pick<MonthView, "envelopes" | "plan" | "daysElapsed" | "daysTotal">,
): number {
	const groceries = view.envelopes.find((e) => e.envelope === "groceries");
	if (!groceries || view.daysTotal <= 0) return 0;
	const line =
		view.plan.lines.find((l) => l.envelope === "groceries")?.amountCents ?? 0;
	const monthly = groceries.planCents - line;
	if (monthly <= 0) return 0;
	return Math.round((monthly * view.daysElapsed) / view.daysTotal);
}

/** Whole units, as on every screen, unless that would turn a few cents over into "£0 over". */
const figure = (cents: number, f: MoneyFormat) =>
	Math.abs(cents) < f.unit / 2 ? f.money(cents) : f.whole(cents);

/** What an envelope row says in one figure, and whether that figure is a problem. */
export function envelopeFigure(e: EnvelopeStatus, f: MoneyFormat) {
	const provision = e.kind === "provision";
	const watchOnly = e.kind === "watch" && e.planCents === 0;
	// what is left (the engine's donorLeft: its plan, or a provision's whole pot with the carry-over,
	// minus what was spent), negative when over: the one figure the cover sheet and the server use too
	const left = donorLeft(e);
	// cash and uncategorised have no budget: they are not "over", they are to sort or to note
	const over = left < 0 && !watchOnly;
	const text = over
		? provision
			? `Over by ${figure(-left, f)}`
			: `${figure(-left, f)} over`
		: provision
			? `${f.whole(left)} left`
			: watchOnly
				? e.spentCents
					? `${f.whole(e.spentCents)} ${e.envelope === "other" ? "to sort" : "this month"}`
					: "Nothing yet"
				: `${f.whole(left)} left`;
	// a provision fills against its whole pot (this month plus what was carried over)
	const pot = provision ? e.availableCents : e.planCents;
	// the same figure as a headline: the amount and the word after it ("£8" "over")
	const headline = over
		? { ...figureParts(figure(-left, f), f), suffix: "over" }
		: watchOnly
			? e.spentCents
				? {
						...figureParts(f.whole(e.spentCents), f),
						suffix: e.envelope === "other" ? "to sort" : "this month",
					}
				: { value: "Nothing yet", unit: undefined, suffix: undefined }
			: { ...figureParts(f.whole(left), f), suffix: "left" };
	return { left, over, watchOnly, provision, text, pot, headline };
}

export function EnvelopeSheet({
	envelope: e,
	open,
	onOpenChange,
	view,
	period,
	marker,
	voucherCents = 0,
}: {
	envelope: EnvelopeStatus | null;
	open: boolean;
	onOpenChange: (o: boolean) => void;
	/** the month shown: the cover form reads its envelopes and the move rule */
	view: MonthView;
	period: { from: string; to: string };
	marker: number | null;
	/** groceries: the meal vouchers Spent holds beyond the bank transactions (mealVoucherCents) */
	voucherCents?: number;
}) {
	// "Cover it" swaps the cover form in place; "‹ Groceries" comes back to the envelope
	const [mode, setMode] = useState<"detail" | "cover">("detail");
	// a sheet reopened (or opened on another envelope) starts on the envelope
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset per opening and per envelope
	useEffect(() => {
		if (!open) setMode("detail");
	}, [open, e?.envelope]);
	const isCurrent = view.isCurrent;
	const format = useFormat();
	const f = e ? envelopeFigure(e, format) : null;
	const vouchers = e?.envelope === "groceries" ? voucherCents : 0;
	const flexible = e?.kind === "flexible";
	const projected =
		e && e.planCents > 0 ? e.projectedCents / e.planCents : null;
	// a pill only where it adds to the figure: "£12 over" in red already says it, and the note says
	// when it waits for payday
	const pill = e && !f?.over && (e.status === "watch" || e.status === "alert");
	// a note that only repeats the figure goes: the provision's "Over by £12", and its "Paid from the
	// pot: £250 left with the carry-over" (the headline already says "£250 left")
	const note =
		e?.note &&
		!/^Over by /.test(e.note) &&
		!(f?.provision && / left (with the carry-over|in the pot)$/.test(e.note))
			? e.note
			: null;
	// the end of the month at this pace, said as the gap to plan ("≈£80 over by the end")
	const gap =
		e && flexible && isCurrent && e.planCents > 0
			? e.projectedCents - e.planCents
			: null;
	// under half a unit the gap would read "0"
	const half = format.unit / 2;
	// the bar is red only when the money itself is over; a worrying pace is the pill's to say
	const barStatus = f?.over ? "alert" : "good";
	// only the current month, an envelope the move rule lets anything cover, with money free now
	const cover = Boolean(
		e &&
		f?.over &&
		isCurrent &&
		e.kind !== "fixed" &&
		e.kind !== "watch" &&
		canCover(view, e.envelope),
	);
	const covering = cover && mode === "cover";
	if (covering && e) {
		return (
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				onBack={() => setMode("detail")}
				backLabel={e.label}
				bodyKey="cover"
				title="Cover overspending"
				description={COVER_DESCRIPTION}
			>
				<CoverForm
					key={e.envelope}
					view={view}
					to={e.envelope}
					lockTo
					onDone={() => onOpenChange(false)}
				/>
			</ResponsiveSheet>
		);
	}
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			bodyKey="detail"
			title={e?.label ?? ""}
			description={e ? KIND_LABEL[e.kind] : undefined}
			// the footer is for the one action that changes something: covering the overrun
			footer={
				e && cover ? (
					<SheetActions
						primary={
							<Button
								size="lg"
								className="h-11"
								onClick={() => setMode("cover")}
							>
								Cover it
							</Button>
						}
					/>
				) : undefined
			}
		>
			{e && f ? (
				<div className="flex flex-col gap-5">
					<div className="flex flex-col gap-3">
						<div className="flex flex-wrap items-center justify-between gap-3">
							<Figure
								value={f.headline.value}
								unit={f.headline.unit}
								suffix={f.headline.suffix}
								tone={f.over ? "negative" : undefined}
							/>
							{pill ? (
								<StatusPill status={e.status}>
									{STATUS_WORD[e.status]}
								</StatusPill>
							) : null}
						</div>
						{f.pot > 0 && !f.watchOnly ? (
							<>
								<PaceMeter
									value={e.spentCents / f.pot}
									marker={flexible ? marker : null}
									projected={flexible ? projected : null}
									status={barStatus}
									label={`${e.label}: spent against plan`}
									size="hero"
								/>
								{flexible && isCurrent ? (
									<p className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
										<span className="flex items-center gap-1.5">
											<span
												aria-hidden="true"
												className="h-3 w-0.5 rounded-full bg-foreground"
											/>
											Plan pace today
										</span>
										{projected !== null && projected > e.progress + 0.01 ? (
											<span className="flex items-center gap-1.5">
												<span
													aria-hidden="true"
													className="size-2.5 rounded-full border-2 border-foreground/50"
												/>
												End of month at this pace
											</span>
										) : null}
									</p>
								) : null}
							</>
						) : null}
					</div>
					<dl className="flex flex-col divide-y divide-border">
						<Line label="Spent">
							<Money cents={e.spentCents} className="font-medium" />
						</Line>
						{vouchers > 0 ? (
							<>
								<Line label="Bank transactions" className="pl-4">
									<Money cents={e.spentCents - vouchers} />
								</Line>
								<Line
									label="Meal vouchers (estimated, separate card)"
									className="pl-4"
								>
									<Money cents={vouchers} />
								</Line>
							</>
						) : null}
						<Line label="Plan">
							<Money cents={e.planCents} className="font-medium" />
						</Line>
						{f.provision ? (
							<Line label="In the pot, with the carry-over">
								<Money cents={e.availableCents} className="font-medium" />
							</Line>
						) : null}
						{gap !== null ? (
							<Line label="At this pace">
								{/* the gap first (a projected overrun is red, like the overrun itself), the
								    projected total muted under it; an estimate, so whole units */}
								<span className="flex flex-col items-end">
									<span
										className={cn(
											"amount font-medium",
											gap >= half && "text-negative",
										)}
									>
										{Math.abs(gap) < half
											? "On plan by the end"
											: `≈${format.whole(Math.abs(gap))} ${gap > 0 ? "over" : "left"} by the end`}
									</span>
									<span className="amount text-meta text-muted-foreground">
										≈{format.whole(e.projectedCents)} spent in all
									</span>
								</span>
							</Line>
						) : null}
					</dl>
					{note ? (
						<Well className="text-pretty text-body">{glueNumbers(note)}</Well>
					) : null}
					{/* navigation out of the sheet: a quiet link in the body, never a footer button */}
					<div className="-mt-2 flex">
						<ButtonLink
							to="/transactions"
							search={{ envelope: e.envelope, ...period }}
							state={FROM_MONTH}
							variant="quiet"
							size="sm"
							className="-ml-2.5 pointer-coarse:-ml-3.5"
						>
							Its transactions
							<ChevronRightIcon data-icon="inline-end" />
						</ButtonLink>
					</div>
				</div>
			) : null}
		</ResponsiveSheet>
	);
}
