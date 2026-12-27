// Today (/): the one number that changes a decision at the till (safe to spend per day, or how short
// the month is when it is), the days to payday as one quiet line under it; the three star figures as
// one strip (a tap gives the sentence behind each); at most three nudges as rows, each opening its
// sheet; what leaves the account in the next 7 days. The arithmetic and the plan's pace live in the
// "Details" sheet. When the month is short, the hero's main button opens the shortfall nudge ("How to
// cover £161", then left out of "Worth a look"): filled only when its move changes something, else an
// outline, and "Can I afford it?" turns quiet. Desktop: one grid of two columns for both rows (hero
// and stars, then nudges and upcoming), so the card edges line up; the hero's strip and buttons sit
// together at its foot. Phone: one short column, about one screen tall.

import { addDays, daysBetween } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { APP } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { EmptyState } from "@lifewright/ui/empty-state";
import { Figure } from "@lifewright/ui/figure";
import { ButtonLink } from "@lifewright/ui/link";
import { CARD_PAD, CARD_PAD_X, PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import { STATUS, StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import {
	CalendarClockIcon,
	CalendarIcon,
	ChevronDownIcon,
	ChevronRightIcon,
} from "lucide-react";
import { useState } from "react";

import type {
	Metric,
	Nudge,
	TodayView,
	UpcomingCharge,
} from "#/finance/contract";
import { type FigureParts, figureParts } from "#/lib/amounts";
import { glueNumbers, type MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { Freshness, FromWritten } from "../freshness";
import { StatusLine } from "../goals/goal-sheet";
import { NudgeRow } from "../nudge-card";
import { Money, STATUS_WORD } from "../ui";
import { AffordSheet } from "./afford-sheet";
import { BalanceCard, BalanceSheet } from "./balance-sheet";
import { BreakdownSheet } from "./breakdown-sheet";
import { NudgeSheet, nudgeChanges } from "./nudge-sheet";
import { payOf } from "./pay";
import { StartCard, WrittenToday } from "./written-cards";

function heroStatus({
	status,
	overPlanCents,
}: Pick<TodayView["safeToSpend"], "status" | "overPlanCents">) {
	// the month's total is in red on Month: the same word here, whatever is left beyond the plan
	if (overPlanCents > 0 && status !== "alert") return "Month over plan";
	if (status === "good") return "In rhythm";
	if (status === "watch") return "A little tight";
	if (status === "alert") return "Well below pace";
	return status === "neutral" ? "Waiting for data" : "Info";
}

/**
 * The month as a strip of days, payday to payday: past days filled, today a taller accent bar,
 * payday at the end. Reads at a glance how much of the month is left, without a number.
 * `paydayDate`: false when the line above already names the payday's date. `pay`: null when the pay does
 * not open the month, which then ends on its last day.
 */
function DayStrip({
	start,
	payday,
	daysLeft,
	paydayDate = true,
	pay,
}: {
	start: string;
	payday: string;
	daysLeft: number;
	paydayDate?: boolean;
	pay: TodayView["pay"];
}) {
	const { formatDay, formatWeekday } = useFormat();
	const total = Math.max(1, daysBetween(start, payday));
	const todayIndex = Math.max(0, total - daysLeft);
	return (
		<div className="flex flex-col gap-1.5">
			<div
				aria-hidden="true"
				className="flex h-2.5 items-center justify-between gap-0.5 sm:gap-[3px]"
			>
				{Array.from({ length: total }, (_, i) => (
					<span
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed positions
						key={i}
						className={cn(
							"h-1.5 min-w-0 flex-1 rounded-full",
							i < todayIndex
								? "bg-foreground/30"
								: i === todayIndex
									? "h-2.5 bg-primary"
									: "bg-foreground/10",
						)}
					/>
				))}
			</div>
			<div className="flex flex-wrap justify-between gap-x-3 text-caption text-muted-foreground">
				<span>{formatDay(start)}</span>
				{!pay.opensMonth && !pay.next && !pay.about && !paydayDate ? (
					<span>The last day of the month</span>
				) : !pay.opensMonth ? (
					<span>
						{pay.next ? "Next pay " : pay.about ? "About " : null}
						<span className="font-medium text-foreground">
							{formatWeekday(
								pay.toPay ? payday : (pay.next ?? addDays(payday, -1)),
							)}
						</span>
					</span>
				) : paydayDate ? (
					<span>
						Payday{" "}
						<span className="font-medium text-foreground">
							{formatWeekday(payday)}
						</span>
					</span>
				) : (
					<span>Payday</span>
				)}
			</div>
		</div>
	);
}

function Hero({
	view,
	onExplain,
	onAfford,
	cover,
}: {
	view: TodayView;
	onExplain: () => void;
	onAfford: () => void;
	/** the month is short and a nudge says how to close it: the hero's main button opens it, filled
	 *  only when its move changes something */
	cover?: { label: string; filled: boolean; onOpen: () => void };
}) {
	const format = useFormat();
	const { whole, formatWeekday } = format;
	const s = view.safeToSpend;
	const pay = payOf(view);
	const toPay = pay.opensMonth || pay.toPay;
	// below zero the figure is the gap itself ("£161 short"), not a negative amount a day
	const short = s.periodCents < 0;
	// what the figure rests on when it is less than what is known
	const there = view.balance?.thereCents ?? 0;
	const notes = [
		there < 0 ? `Your account is ${whole(-there)} below zero.` : null,
		s.daysAway
			? `No word from you for ${plural(s.daysAway, "day")}: what you usually spend is taken off.`
			: s.estimate
				? "Charges that had to leave your account are written nowhere: they are taken off."
				: null,
		s.chargesGuessed
			? "What must still leave your account comes from what you told and wrote. Say it with your balance when you know better."
			: null,
		view.leftOut,
	].filter((x): x is string => Boolean(x));
	const figure = figureParts(
		whole(short ? -s.periodCents : s.perDayCents),
		format,
	);
	return (
		<section
			aria-labelledby="sts-title"
			// no overflow clip on the card itself: a long figure wraps inside it instead of being cut
			className={cn(
				SURFACE,
				"@container flex min-w-0 flex-col gap-4 lg:h-full",
				CARD_PAD,
			)}
		>
			<div className="flex flex-col gap-2">
				<div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1">
					<h2
						id="sts-title"
						className="font-medium text-meta text-muted-foreground"
					>
						{short ? "Safe to spend" : "Safe to spend today"}
					</h2>
					{/* short, the red figure says it: no pill beside it */}
					{s.estimate ? (
						<StatusPill status="neutral" size="sm">
							Estimate
						</StatusPill>
					) : short ? null : (
						<StatusPill status={s.status} size="sm">
							{heroStatus(s)}
						</StatusPill>
					)}
				</div>
				<Figure
					className="gap-x-2"
					tone={short ? "negative" : undefined}
					value={
						<span className="text-[length:clamp(3rem,21cqi,6rem)] leading-none tracking-[-0.045em]">
							{figure.value}
						</span>
					}
					unit={
						figure.unit ? (
							<span className="lg:text-figure">{figure.unit}</span>
						) : undefined
					}
					suffix={short ? "short" : "/ day"}
				/>
				<p className="text-pretty text-body text-muted-foreground">
					{short ? (
						<>
							<span className="whitespace-nowrap">
								{toPay
									? "until payday "
									: pay.about
										? "until about "
										: "until the month ends "}
								<span className="font-medium text-foreground">
									{formatWeekday(
										toPay ? view.nextPayday : addDays(view.nextPayday, -1),
									)}
								</span>
							</span>
							{" · "}
							<span className="whitespace-nowrap">
								{plural(view.daysLeft, "day")}
							</span>
						</>
					) : (
						<>
							<span className="whitespace-nowrap">
								This week{" "}
								<span className="amount font-medium text-foreground">
									{whole(s.weekCents)}
								</span>
							</span>
							{" · "}
							<span className="whitespace-nowrap">
								{plural(view.daysLeft, "day")}{" "}
								{toPay ? (
									"to payday"
								) : pay.about ? (
									<>
										to about{" "}
										<span className="font-medium text-foreground">
											{formatWeekday(pay.about)}
										</span>
									</>
								) : (
									"left in the month"
								)}
							</span>
						</>
					)}
				</p>
				{notes.map((note) => (
					<p key={note} className="text-pretty text-meta text-muted-foreground">
						{note}
					</p>
				))}
			</div>

			{/* the strip and the buttons stay together at the hero's foot (on a desktop the hero is as tall
			    as the markers beside it: the room goes above the strip, never between it and the buttons) */}
			<div className="mt-auto flex flex-col gap-4">
				<DayStrip
					// it can run into the next month: it starts today then
					start={
						pay.about || pay.toPay
							? addDays(view.nextPayday, -view.daysLeft)
							: view.monthStart
					}
					payday={view.nextPayday}
					daysLeft={view.daysLeft}
					paydayDate={!short}
					pay={pay}
				/>

				{cover ? (
					// short: how to close the month is the main button (filled only for a real move), the rest quiet
					<div className="flex flex-col gap-1">
						<Button
							size="lg"
							variant={cover.filled ? "default" : "outline"}
							onClick={cover.onOpen}
							aria-haspopup="dialog"
							className="w-full px-5 lg:w-auto lg:self-start lg:px-6"
						>
							{cover.label}
						</Button>
						<div className="flex items-center justify-between gap-2">
							<Button
								variant="quiet"
								size="sm"
								onClick={onAfford}
								aria-haspopup="dialog"
								className="-my-2 -ml-2.5 pointer-coarse:-ml-3.5 min-h-11"
							>
								Can I afford it?
							</Button>
							<Button
								variant="quiet"
								size="sm"
								onClick={onExplain}
								aria-haspopup="dialog"
								className="-my-2 -mr-2.5 pointer-coarse:-mr-3.5 min-h-11"
							>
								Details
							</Button>
						</div>
					</div>
				) : (
					<div className="flex items-center justify-between gap-2">
						<Button size="lg" onClick={onAfford} className="px-5">
							Can I afford it?
						</Button>
						<Button
							variant="quiet"
							size="sm"
							onClick={onExplain}
							aria-haspopup="dialog"
							className="-my-2 -mr-2.5 pointer-coarse:-mr-3.5 min-h-11"
						>
							Details
						</Button>
					</div>
				)}
			</div>
		</section>
	);
}

/** One name per star, the same on the strip (phone and desktop), in its sheet and on Review. */
const STAR_NAME: Record<string, string> = {
	savings_rate: "Savings rate",
	emergency_months: "Emergency fund",
	net_worth: "Net worth",
};

const starName = (m: Metric, loan: string | null) =>
	m.id === "debt_left" && loan
		? `Owed to ${loan}`
		: (STAR_NAME[m.id] ?? m.label);

/** On a phone's three column strip the full name wraps: the same name cut to one line (the sheet,
 *  opened by a tap, and every wider screen keep the full one). */
const STAR_SHORT: Record<string, string> = {
	emergency_months: "Emergency",
	spent_written: "Spent",
	// "To Sam" is the monthly payment app wide: the strip's balance is what is still owed
	debt_left: "Still owed",
};

/**
 * The status a star shows (dot, figure colour, sheet line). The emergency fund is judged on Goals (its
 * row's dot): there, short of the target but on its way is amber, so the strip says the same and never
 * paints it red from the months count alone. The engine's star status counts months only; until it
 * reads the goal's status, red stays for the figures that are negative or over.
 */
function starStatus(m: Metric): Metric["status"] {
	// the engine already aligns the emergency fund with its goal's status
	return m.status;
}

/** A star needs attention: watch or alert (a fine one carries no colour). */
const flagged = (m: Metric) => {
	const s = starStatus(m);
	return s === "watch" || s === "alert";
};

/** Where a star's figure is worked out in full. */
const STAR_LINK: Record<
	string,
	{ to: "/month" | "/goals" | "/review"; hash: string; label: string }
> = {
	savings_rate: { to: "/month", hash: "flow", label: "See the month’s flow" },
	spent_written: { to: "/month", hash: "flow", label: "See the month’s flow" },
	lasts_until: { to: "/month", hash: "envelopes", label: "See your plan" },
	to_set_aside: { to: "/goals", hash: "goals", label: "See your goals" },
	emergency_months: { to: "/goals", hash: "goals", label: "See your goals" },
	debt_left: { to: "/goals", hash: "debt", label: "See the debt" },
	net_worth: { to: "/review", hash: "history", label: "See the history" },
};

/** Under a month of essentials, "0.1 months" says little: the same cover in days or weeks ("3 days",
 *  "2 weeks"), a length a person can picture. A month or more keeps the engine's figure. */
function starFigure(m: Metric, f: MoneyFormat): FigureParts {
	if (m.id !== "emergency_months") return figureParts(m.display, f);
	if (m.value !== undefined && m.value < 1) {
		const days = Math.floor(Math.max(0, m.value) * 30.4);
		if (days < 1) return { value: "< 1", unit: "day" };
		if (days < 14)
			return { value: String(days), unit: days === 1 ? "day" : "days" };
		return { value: String(Math.floor(days / 7)), unit: "weeks" };
	}
	return figureParts(m.display, f);
}

/** What the emergency fund's unit counts ("2 days covered"), said where there is room (its sheet, a
 *  desktop tile); a phone's strip keeps "2 days" on one line under "Emergency". */
const starQualifier = (m: Metric) =>
	m.id === "emergency_months" ? "covered" : "";

/** One figure of the star strip: its name (with a status dot) small above the number, and on a desktop
 *  the sentence behind it. */
function StarTile({ metric, onOpen }: { metric: Metric; onOpen: () => void }) {
	const { value: figure, unit } = starFigure(metric, useFormat());
	const qualifier = starQualifier(metric);
	const name = starName(metric, useShown().loan);
	const status = starStatus(metric);
	// the name a screen reader hears, spaced like a sentence (the visible spans are laid out by gaps)
	const label = [
		`${name}:`,
		figure,
		unit,
		qualifier,
		flagged(metric) ? `(${STATUS_WORD[status]})` : "",
	]
		.filter(Boolean)
		.join(" ");
	return (
		<ButtonBase
			type="button"
			onClick={onOpen}
			aria-haspopup="dialog"
			aria-label={label}
			className="pressable flex min-h-16 min-w-0 flex-col items-start justify-start gap-1 px-3 py-3 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted sm:px-4 lg:flex-1 lg:justify-center lg:gap-1.5 lg:px-5 lg:py-4"
		>
			{/* the figure card's label: small and muted, the status dot trailing it so the names share one edge */}
			<span
				aria-hidden="true"
				className="flex min-w-0 max-w-full items-center gap-1.5 text-meta text-muted-foreground leading-snug"
			>
				<span className="truncate sm:hidden">
					{STAR_SHORT[metric.id] ?? name}
				</span>
				<span className="hidden truncate sm:inline">{name}</span>
				{flagged(metric) ? (
					<span
						className={cn("size-2 shrink-0 rounded-full", STATUS[status].fill)}
					/>
				) : null}
			</span>
			{/* the figure and its unit on one line, the unit one step smaller and muted ("16%", "2 days") */}
			<span aria-hidden="true" className="whitespace-nowrap">
				{/* a third of a phone holds "+£7,549"; a longer amount steps down rather than be cut */}
				<span
					className={`amount font-semibold lg:text-figure ${
						figure.length > 9
							? "text-meta"
							: figure.length > 7
								? "text-body"
								: "text-title"
					}`}
				>
					{figure}
				</span>
				{unit ? (
					<span className="text-meta text-muted-foreground lg:text-body">
						{/* a narrow no break space before "%", a no break space before a word */}
						{unit === "%" ? "\u202f" : "\u00a0"}
						{unit}
						{qualifier ? (
							<span className="hidden lg:inline"> {qualifier}</span>
						) : null}
					</span>
				) : null}
			</span>
			{/* with room (desktop), the sentence behind it; on a phone it is one tap away */}
			<span
				aria-hidden="true"
				className="hidden text-pretty text-meta text-muted-foreground lg:block"
			>
				{glueNumbers(metric.detail)}
			</span>
		</ButtonBase>
	);
}

/** A star's sheet: the figure in neutral ink, a dot and the status word with the sentence
 *  behind it (the goal sheet's line), and where it is worked out in full. */
function StarSheet({
	metric,
	open,
	onOpenChange,
}: {
	metric: Metric | null;
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	const link = metric ? STAR_LINK[metric.id] : undefined;
	const status = metric ? starStatus(metric) : "neutral";
	const format = useFormat();
	const { loan } = useShown();
	const { value: figure, unit } = metric
		? starFigure(metric, format)
		: { value: "" };
	const qualifier = metric ? starQualifier(metric) : "";
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={metric ? starName(metric, loan) : ""}
		>
			{metric ? (
				<div className="flex flex-col gap-3">
					<div className="flex flex-col gap-1">
						<Figure
							value={figure}
							unit={unit}
							suffix={qualifier || undefined}
						/>
						<StatusLine status={flagged(metric) ? status : null}>
							{glueNumbers(metric.detail)}
						</StatusLine>
					</div>
					{link ? (
						<ButtonLink
							to={link.to}
							hash={link.hash}
							state={{ from: "Today" }}
							onClick={() => onOpenChange(false)}
							variant="quiet"
							size="sm"
							className="-ml-2.5 pointer-coarse:-ml-3.5 self-start"
						>
							{link.label}
							<ChevronRightIcon data-icon="inline-end" />
						</ButtonLink>
					) : null}
				</div>
			) : null}
		</ResponsiveSheet>
	);
}

function UpcomingRow({ c, today }: { c: UpcomingCharge; today: string }) {
	const { formatWeekday } = useFormat();
	const inDays = daysBetween(today, c.day);
	return (
		<li className={cn("flex min-h-14 items-center gap-3 py-2.5", CARD_PAD_X)}>
			<div className="flex w-9 shrink-0 flex-col items-center rounded-xl bg-muted py-1 text-center">
				<span className="font-medium text-caption text-muted-foreground uppercase">
					{formatWeekday(c.day).split(" ")[0]}
				</span>
				<span className="amount font-semibold text-meta leading-tight">
					{c.day.slice(8)}
				</span>
			</div>
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="line-clamp-2 break-words font-medium text-body leading-snug">
					{c.label}
				</span>
				<span className="text-caption text-muted-foreground">
					{inDays <= 0
						? "Today"
						: inDays === 1
							? "Tomorrow"
							: `In ${inDays} days`}
					{c.source === "expected"
						? " · expected"
						: c.source === "plan"
							? " · planned"
							: ""}
				</span>
			</div>
			{/* a payment list: cents on every row, the minus on what goes out */}
			<Money cents={-c.amountCents} className="font-medium text-body" />
		</li>
	);
}

/** The next 7 days: three charges, the rest one tap away. */
function Upcoming({ view, today }: { view: TodayView; today: string }) {
	const [all, setAll] = useState(false);
	const total = view.upcoming.reduce((s, c) => s + c.amountCents, 0);
	const shown = all ? view.upcoming : view.upcoming.slice(0, 3);
	const more = view.upcoming.length - shown.length;
	return (
		<Card
			title="Next 7 days"
			action={
				view.upcoming.length > 1 ? (
					<Money
						cents={-total}
						whole
						className="pt-0.5 text-body text-muted-foreground"
					/>
				) : undefined
			}
			className="overflow-hidden"
			bodyClassName={
				view.upcoming.length ? "px-0 pt-0 sm:px-0 pb-2 sm:pb-3" : "pt-0"
			}
		>
			{view.upcoming.length ? (
				<>
					{/* hairlines from the text column (after the 36px date tile) to the card edge */}
					<RowList insetSm={68}>
						{shown.map((c, i) => (
							// two subscriptions of one shop can leave the same day
							<UpcomingRow key={`${i}-${c.label}`} c={c} today={today} />
						))}
					</RowList>
					{more > 0 || all ? (
						<ButtonBase
							type="button"
							aria-expanded={all}
							onClick={() => setAll((a) => !a)}
							className="pressable flex min-h-11 w-full items-center justify-center gap-1.5 text-meta text-muted-foreground hover:bg-muted/60 hover:text-foreground"
						>
							{all ? "Show fewer" : `${plural(more, "more charge")}`}
							<ChevronDownIcon
								aria-hidden="true"
								className={cn(
									"size-4 transition-transform",
									all && "rotate-180",
								)}
							/>
						</ButtonBase>
					) : null}
				</>
			) : (
				<div className="flex items-center gap-3 py-3 text-body text-muted-foreground">
					<CalendarIcon className="size-5" aria-hidden="true" />
					{view.safeToSpend.chargesGuessed
						? "Nothing with a day that is known. What you told and wrote is kept all the same."
						: "Nothing due in the next 7 days."}
				</div>
			)}
		</Card>
	);
}

export function TodayScreen({
	view,
	today,
}: {
	view: TodayView;
	today?: string;
}) {
	const { whole } = useFormat();
	const [balance, setBalance] = useState(false);
	const [explain, setExplain] = useState(false);
	const [afford, setAfford] = useState(false);
	// the metric (and the nudge) stay set while their sheet slides away, so it does not empty as it closes
	const [star, setStar] = useState<Metric | null>(null);
	const [starOpen, setStarOpen] = useState(false);
	const [nudge, setNudge] = useState<Nudge | null>(null);
	const [nudgeOpen, setNudgeOpen] = useState(false);
	const day = today ?? addDays(view.nextPayday, -view.daysLeft);
	const written = view.source === "written";
	// an answer kept on the device by an older version has no lines of today
	const linesOfToday = view.written?.today ?? [];
	const noData =
		!written &&
		!view.freshness.lastSyncAt &&
		view.safeToSpend.breakdown.length === 0;
	const openNudge = (n: Nudge) => {
		setNudge(n);
		setNudgeOpen(true);
	};
	// the nudge that says the month is short and how to close it (R3, the engine puts it first)
	const shortfallNudge = view.nudges.find((n) => n.rule === "R3") ?? null;
	const short = view.safeToSpend.periodCents < 0;
	// short: the hero carries the shortfall's move, so "Worth a look" does not say it twice
	const heroNudge = short ? shortfallNudge : null;
	const asksPay = written && view.written.never && !view.told.planned;
	const nudges = view.nudges
		// the card of the start already asks for the pay
		.filter((n) => n !== heroNudge && !(asksPay && n.rule === "S1"))
		.slice(0, 3);
	const { estimate } = view.safeToSpend;

	return (
		<>
			<PageHeader
				title="Today"
				description={
					written ? (
						<FromWritten written={view.written} />
					) : (
						<Freshness
							lastSyncAt={view.freshness.lastSyncAt}
							consent={view.freshness.consent}
							stale={view.freshness.stale}
							isDemo={view.isDemo}
						/>
					)
				}
			/>
			<PageBody className="gap-4 lg:gap-4">
				{written && view.needsBalance ? (
					<BalanceCard onSay={() => setBalance(true)} />
				) : noData ? (
					<EmptyState
						icon={CalendarClockIcon}
						title="Waiting for your first sync"
						description="Once your bank has synced, this is where your safe-to-spend figure lives: what you can spend today without touching anything promised."
					/>
				) : (
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-stretch">
						<Hero
							view={view}
							onExplain={() => setExplain(true)}
							onAfford={() => setAfford(true)}
							cover={
								// an estimate: one tap makes it a figure again
								estimate
									? {
											label: "Say what is on your account",
											filled: true,
											onOpen: () => setBalance(true),
										}
									: heroNudge
										? {
												// the hero's own figure in its words: "How to cover £161"
												label: `How to cover ${whole(-view.safeToSpend.periodCents)}`,
												filled: nudgeChanges(heroNudge),
												onOpen: () => openNudge(heroNudge),
											}
										: undefined
							}
						/>
						<section
							aria-label="Your markers"
							className={cn(
								SURFACE,
								view.stars.length === 2 ? "grid-cols-2" : "grid-cols-3",
								"grid divide-x divide-border overflow-hidden lg:flex lg:h-full lg:flex-col lg:divide-x-0 lg:divide-y",
							)}
						>
							{view.stars.slice(0, 3).map((m) => (
								<StarTile
									key={m.id}
									metric={m}
									onOpen={() => {
										setStar(m);
										setStarOpen(true);
									}}
								/>
							))}
						</section>
					</div>
				)}

				{/* until there is a balance and a line, the ways in */}
				{written && (view.needsBalance || view.written.never) ? (
					<StartCard
						view={view}
						onBalance={view.needsBalance ? undefined : () => setBalance(true)}
					/>
				) : written || linesOfToday.length ? (
					<WrittenToday
						lines={linesOfToday}
						onBalance={written ? () => setBalance(true) : undefined}
					/>
				) : null}

				{/* the top row's columns, so the cards' edges line up across both rows. Before the balance is said
				    nothing is known to be calm */}
				{view.needsBalance ? null : (
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
						{/* one card like "Next 7 days": each nudge a row opening its sheet, the hairline at the title's column */}
						<Card
							id="nudges"
							title={
								nudges.length
									? "Worth a look"
									: estimate
										? "One thing to say"
										: written && short
											? "Nothing else today"
											: "All calm"
							}
							className="overflow-hidden"
							bodyClassName={nudges.length ? "p-0 sm:p-0" : "pt-0"}
						>
							{nudges.length ? (
								// hairlines from the text column (after the 20px icon) to the card edge
								<RowList inset={48} insetSm={52}>
									{nudges.map((n) => (
										<li key={n.key}>
											<NudgeRow nudge={n} onOpen={() => openNudge(n)} />
										</li>
									))}
								</RowList>
							) : (
								<p className="text-pretty text-body text-muted-foreground">
									{written && short
										? "Nothing else needs you: how to cover it is above."
										: estimate
											? "What is on your account right now: the figure is then exact again."
											: `Nothing needs you today. ${APP.name} speaks up when a move would help.`}
								</p>
							)}
						</Card>

						<Upcoming view={view} today={day} />
					</div>
				)}
			</PageBody>

			{written ? (
				<BalanceSheet open={balance} onOpenChange={setBalance} view={view} />
			) : null}
			<BreakdownSheet open={explain} onOpenChange={setExplain} view={view} />
			<AffordSheet
				open={afford}
				onOpenChange={setAfford}
				closeNudge={shortfallNudge}
				month={view.month}
			/>
			<StarSheet metric={star} open={starOpen} onOpenChange={setStarOpen} />
			<NudgeSheet
				nudge={nudge}
				month={view.month}
				open={nudgeOpen}
				onOpenChange={setNudgeOpen}
			/>
		</>
	);
}
