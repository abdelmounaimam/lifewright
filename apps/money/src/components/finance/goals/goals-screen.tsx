// Goals (/goals): what the money is for, in three tabs on a phone (Goals | Zakat | Recurring).
// Goals is one card of rows: the loan first, then each goal (its glyph tile, the amount
// against the target, the date at this pace on the right), and the goals starting later folded into one
// row. Tapping a row opens its sheet (the detail, whose Edit swaps in place; the debt's payments and
// its cash repayment form, also in place). Zakat: one answer and the way to its settings. Recurring:
// the active charges, each opening a sheet with its last payments, and the stopped ones folded into one
// row ("3 stopped") whose sheet lists them.
// Desktop: no tabs, goals on the left, zakat and recurring under it on the right.

import { dayIn } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { APP, useViewer } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { EmptyState } from "@lifewright/ui/empty-state";
import { Figure } from "@lifewright/ui/figure";
import { ButtonLink } from "@lifewright/ui/link";
import { headerButton, PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { Spinner } from "@lifewright/ui/spinner";
import { STATUS, StatusDot, StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { Line } from "@lifewright/ui/well";
import { useRouterState } from "@tanstack/react-router";
import {
	CalendarClockIcon,
	CheckIcon,
	ChevronRightIcon,
	CircleOffIcon,
	HandshakeIcon,
	HeartIcon,
	LifeBuoyIcon,
	PlusIcon,
	ReceiptIcon,
	RepeatIcon,
	ShoppingBagIcon,
	TargetIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
	AccountRow,
	DebtView,
	GoalKind,
	GoalStatus,
	GoalsView,
	ManualEntry,
	RecurringItem,
	StatusLevel,
	TxRow,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { figureParts } from "#/lib/amounts";
import { type MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { EnvelopeGlyph } from "../icons";
import { Money, STATUS_WORD } from "../ui";
import { DebtSheet, debtTitle } from "./debt-card";
import {
	GoalDetailSheet,
	GoalSheet,
	goalPace,
	SHEET_BLEED_TILE,
} from "./goal-sheet";
import { ZakatCard } from "./zakat-card";

/** A screen tab's panel: its cards in a column (all panels side by side from 1024 px). */
const TAB_PANEL = "flex min-w-0 flex-col gap-4 lg:gap-5";

/** "Jan 2027" from a day or a month key. */
const monthYear = (dayOrMonth: string, f: MoneyFormat) =>
	`${f.formatMonthKey(dayOrMonth.slice(0, 7), "short")} ${dayOrMonth.slice(0, 4)}`;

/** The status of a row, when it needs a look: a dot and a word under the date, never an icon or a pill. */
const rowFlag = (s: StatusLevel): "watch" | "alert" | null =>
	s === "watch" || s === "alert" ? s : null;

/**
 * One row of the Goals card: the goal's glyph tile, the name, the amount line, a short date on the
 * right (a small dot before it when the goal needs a look), a chevron. 64 px, the whole row opens the
 * sheet. The separators come from the RowList and start at the text column.
 */
function GoalRow({
	id,
	lead,
	name,
	amount,
	end,
	flag,
	flagWord,
	label,
	onOpen,
	fresh = false,
}: {
	id: string;
	lead: React.ReactNode;
	name: string;
	amount: React.ReactNode;
	end: React.ReactNode;
	flag?: "watch" | "alert" | null;
	/** the status word under the date when flagged ("Late") */
	flagWord?: string;
	/** one clear name for a screen reader instead of every piece of the row */
	label: string;
	onOpen: () => void;
	fresh?: boolean;
}) {
	return (
		<li>
			<ButtonBase
				type="button"
				id={id}
				onClick={onOpen}
				aria-haspopup="dialog"
				aria-label={label}
				className={cn(
					"pressable flex min-h-16 w-full scroll-mt-[calc(env(safe-area-inset-top)+8rem)] items-center gap-2 py-2.5 pr-3 pl-4 text-left outline-none transition-[background-color] duration-700 hover:bg-muted/40 focus-visible:bg-muted/60 sm:pr-4 lg:scroll-mt-24",
					fresh && "bg-primary-soft",
				)}
			>
				{/* 12 px after the tile (the text column at 64 px), 8 px between the other pieces at 360 px */}
				<span className="mr-1 flex shrink-0">{lead}</span>
				<span className="flex min-w-0 flex-1 flex-col">
					{/* one line: a long name ends on an ellipsis, the screen reader has it whole */}
					<span className="truncate font-medium text-body leading-snug">
						{name}
					</span>
					<span className="truncate text-meta text-muted-foreground">
						{amount}
					</span>
				</span>
				{/* the date in neutral ink; a goal that needs a look says so under it, a dot and a word */}
				{end ? (
					<span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
						<span className="text-meta text-muted-foreground">{end}</span>
						{flag ? (
							<span
								className={cn(
									"flex items-center gap-1.5 font-medium text-caption",
									STATUS[flag].text,
								)}
							>
								<StatusDot status={flag} />
								{flagWord ?? STATUS_WORD[flag]}
							</span>
						) : null}
					</span>
				) : null}
				<ChevronRightIcon
					className="-ml-1 size-4 shrink-0 text-muted-foreground/70"
					aria-hidden="true"
				/>
			</ButtonBase>
		</li>
	);
}

const KIND_ICON: Record<GoalKind, typeof TargetIcon> = {
	emergency: LifeBuoyIcon,
	debt: HandshakeIcon,
	purchase: ShoppingBagIcon,
	provision: ReceiptIcon,
	project: HeartIcon,
	custom: TargetIcon,
};

/** The leading tile of a row: the app's 36 px glyph circle (progress is in the subtitle, not a ring). */
function Tile({ icon: Icon }: { icon: typeof TargetIcon }) {
	return (
		<span
			aria-hidden="true"
			className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground"
		>
			<Icon className="size-4.5" />
		</span>
	);
}

const KindTile = ({ kind }: { kind: GoalKind }) => (
	<Tile icon={KIND_ICON[kind] ?? TargetIcon} />
);

/** "£130 of £3,000": the saved amount in ink, the target muted; "Not started · £80" at zero. */
function OfAmount({ cents, of }: { cents: number; of: number }) {
	if (cents <= 0)
		return (
			<>
				Not started · <Money cents={of} whole />
			</>
		);
	return (
		<>
			<Money cents={cents} whole className="font-medium text-foreground" />
			{" of "}
			<Money cents={of} whole />
		</>
	);
}

/** The date on the right of a goal's row: a projection reads "~Jan 2027" (the date at this pace), a
 *  deadline "by 30 Nov" (its target date, no pace yet), or none. */
function goalEnd(g: GoalStatus, today: string, f: MoneyFormat) {
	if (g.progress >= 1)
		return (
			<span className="flex items-center gap-1 text-positive">
				<CheckIcon className="size-3.5" aria-hidden="true" />
				Reached
			</span>
		);
	if (g.projectedDay) return `~${monthYear(g.projectedDay, f)}`;
	const t = g.goal.targetDay;
	if (t)
		return t.slice(0, 4) === today.slice(0, 4)
			? `by ${f.formatDay(t)}`
			: `by ${monthYear(t, f)}`;
	return "No date";
}

/** A goal flagged watch or alert is behind its target date: "Late", the dot's colour says how much. */
const GOAL_WORD = "Late";
/** The debt: behind the repayment plan (watch), or no repayment lately (alert). */
const DEBT_WORD = { watch: "Behind", alert: "Late" } as const;

function DebtRow({ debt, onOpen }: { debt: DebtView; onOpen: () => void }) {
	const format = useFormat();
	const title = debtTitle(debt.name);
	const flag = debt.leftCents > 0 ? rowFlag(debt.status) : null;
	const end =
		debt.leftCents <= 0
			? "Repaid"
			: debt.projectedPayoffMonth
				? `~${monthYear(debt.projectedPayoffMonth, format)}`
				: "No date";
	return (
		<GoalRow
			id="debt"
			lead={<KindTile kind="debt" />}
			name={title}
			amount={
				debt.leftCents > 0 ? (
					<>
						<Money
							cents={debt.leftCents}
							whole
							className="font-medium text-foreground"
						/>
						{" left of "}
						<Money cents={debt.initialCents} whole />
					</>
				) : (
					"Nothing left to repay"
				)
			}
			end={end}
			flag={flag}
			flagWord={flag ? DEBT_WORD[flag] : undefined}
			label={`${title}: ${format.whole(debt.leftCents)} left, ${end.replace("~", "about ")}${flag ? `, ${DEBT_WORD[flag].toLowerCase()}` : ""}. Details`}
			onOpen={onOpen}
		/>
	);
}

/** The goals starting later: one sheet listing their start date and amount; a tap opens the goal. */
function LaterSheet({
	goals,
	open,
	onOpenChange,
	onOpenGoal,
}: {
	goals: GoalStatus[];
	open: boolean;
	onOpenChange: (o: boolean) => void;
	onOpenGoal: (g: GoalStatus) => void;
}) {
	const { formatDay } = useFormat();
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Starting later"
			description="Nothing to do before their start date."
		>
			<RowList inset={68} className={SHEET_BLEED_TILE}>
				{goals.map((g) => (
					<li key={g.goal.id}>
						<ButtonBase
							type="button"
							onClick={() => onOpenGoal(g)}
							aria-haspopup="dialog"
							className="pressable flex min-h-16 w-full items-center gap-3 px-5 py-2.5 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted/60 lg:px-6"
						>
							<KindTile kind={g.goal.kind} />
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="text-pretty font-medium text-body">
									{g.goal.name}
								</span>
								<span className="text-meta text-muted-foreground">
									Starts{" "}
									{g.goal.activeFrom
										? formatDay(g.goal.activeFrom, true)
										: "later"}
								</span>
							</span>
							<Money
								cents={g.goal.targetCents}
								whole
								className="shrink-0 text-body"
							/>
							<ChevronRightIcon
								className="-mr-1 size-4 shrink-0 text-muted-foreground/70"
								aria-hidden="true"
							/>
						</ButtonBase>
					</li>
				))}
			</RowList>
		</ResponsiveSheet>
	);
}

/** A charge in a payment list: always the cents, always "−" (money out). */
const outflow = (cents: number, f: MoneyFormat) => f.money(-Math.abs(cents));

const CADENCE = { weekly: "Weekly", yearly: "Yearly" };
const PER = { weekly: "a week", monthly: "a month", yearly: "a year" };

/** What a weekly or yearly charge costs a month, the order of the list ("≈£6 a month", under its
 *  amount); null for a monthly one (its amount says it). */
const monthlyEquivalent = (i: RecurringItem, f: MoneyFormat) =>
	i.cadence === "monthly"
		? null
		: `≈${f.whole(Math.round(i.annualCents / 12))}\u00a0a\u00a0month`;

/** The line under a recurring charge's name: its next date (the rhythm first only when it is not
 *  monthly, the app's unit), or why it stopped (the dimmed row and the "Stopped" list already say it
 *  stopped). */
const recurringLine = (i: RecurringItem, { formatDay }: MoneyFormat) =>
	i.stopped && i.replacedBy
		? `Replaced by ${i.replacedBy}`
		: i.stopped
			? `Stopped since ${formatDay(i.lastDay)}`
			: i.cadence === "monthly"
				? `Next ${formatDay(i.nextDay)}`
				: `${CADENCE[i.cadence]} · next ${formatDay(i.nextDay)}`;

/**
 * One recurring charge's detail: the amount, the next date, what it costs a year, its last payments
 * (read from Activity), and a quiet way to all of them. Fills its own sheet or the stopped list's.
 */
function RecurringDetail({
	item,
	open,
}: {
	item: RecurringItem;
	open: boolean;
}) {
	const format = useFormat();
	const { formatDay, money } = format;
	const [payments, setPayments] = useState<TxRow[] | null>(null);
	const merchant = item.merchant;
	useEffect(() => {
		if (!open) return;
		let live = true;
		setPayments(null);
		actions
			.listTransactions({ q: merchant, limit: 12 })
			.then((p) => {
				if (!live) return;
				setPayments(
					p.items
						.filter((t) => t.amountCents < 0 && t.merchant === merchant)
						.slice(0, 6),
				);
			})
			.catch(() => live && setPayments([]));
		return () => {
			live = false;
		};
	}, [open, merchant]);
	return (
		<div className="flex flex-col gap-5">
			<Figure
				{...figureParts(money(item.amountCents), format)}
				suffix={PER[item.cadence]}
			/>
			<dl className="flex flex-col divide-y divide-border">
				{item.stopped ? (
					<Line label="Last payment">{formatDay(item.lastDay, true)}</Line>
				) : (
					<Line label="Next payment">{formatDay(item.nextDay, true)}</Line>
				)}
				<Line label={item.stopped ? "Back each year" : "Over a year"}>
					<Money cents={item.annualCents} whole className="font-medium" />
				</Line>
				{item.priceChange ? (
					<Line label="Before the change">
						<span className="amount">{money(item.priceChange.fromCents)}</span>
					</Line>
				) : null}
			</dl>
			<section className="flex flex-col gap-1">
				<h3 className="font-medium text-meta text-muted-foreground">
					Last payments
				</h3>
				{payments === null ? (
					<p className="flex min-h-11 items-center gap-2 text-body text-muted-foreground">
						<Spinner aria-hidden="true" />
						Loading
					</p>
				) : payments.length ? (
					<RowList inset={0}>
						{payments.map((t) => (
							<li
								key={t.id}
								className="flex min-h-11 items-center justify-between gap-3 py-2 text-body"
							>
								<span>{formatDay(t.bookingDate, true)}</span>
								<span className="amount text-right font-medium">
									{outflow(t.amountCents, format)}
								</span>
							</li>
						))}
					</RowList>
				) : (
					<p className="py-2 text-body text-muted-foreground">
						No payment found in Activity.
					</p>
				)}
				<ButtonLink
					to="/transactions"
					search={{ q: item.merchant }}
					state={{ from: "Goals" }}
					variant="quiet"
					size="sm"
					className="-ml-2.5 mt-1 self-start pointer-coarse:-ml-3.5"
				>
					Its transactions
					<ChevronRightIcon data-icon="inline-end" />
				</ButtonLink>
			</section>
		</div>
	);
}

/** One recurring charge, opened from its row. */
function RecurringSheet({
	item,
	open,
	onOpenChange,
}: {
	item: RecurringItem | null;
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	const format = useFormat();
	if (!item) return null;
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={item.merchant}
			// the next date and the rhythm are below; only a stopped charge says why here
			description={item.stopped ? recurringLine(item, format) : undefined}
		>
			<RecurringDetail item={item} open={open} />
		</ResponsiveSheet>
	);
}

/**
 * One row of a recurring list: the envelope glyph, the merchant and its line, the amount (cents and
 * "−", like every payment list), a chevron. Nothing truncates: a long name or line wraps.
 */
function RecurringRow({
	item: i,
	onOpen,
	inSheet = false,
}: {
	item: RecurringItem;
	onOpen: () => void;
	/** padded like a sheet (20 px, 24 on desktop) instead of a card */
	inSheet?: boolean;
}) {
	const format = useFormat();
	return (
		<li>
			<ButtonBase
				type="button"
				onClick={onOpen}
				aria-haspopup="dialog"
				className={cn(
					"pressable flex min-h-16 w-full items-center gap-3 py-2.5 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted/60",
					inSheet ? "px-5 lg:px-6" : "pr-3 pl-4 sm:pr-4",
				)}
			>
				{/* stopped: dimmed glyph and muted text, never the text faded under 4.5:1 */}
				<EnvelopeGlyph
					envelope={i.envelope}
					size="sm"
					className={cn("size-9", i.stopped && "opacity-50")}
				/>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
						<span
							className={cn(
								"text-pretty font-medium text-body leading-snug",
								i.stopped && "text-muted-foreground",
							)}
						>
							{i.merchant}
						</span>
						{i.isNew ? (
							<StatusPill status="info" size="sm">
								New
							</StatusPill>
						) : null}
					</span>
					<span className="text-pretty text-meta text-muted-foreground">
						{recurringLine(i, format)}
					</span>
				</span>
				<span className="flex shrink-0 flex-col items-end">
					<span
						className={cn(
							"amount text-right font-medium text-body",
							i.stopped && "text-muted-foreground",
						)}
					>
						{outflow(i.amountCents, format)}
					</span>
					{i.priceChange ? (
						<span className="amount text-caption text-caution">
							was {format.money(i.priceChange.fromCents)}
						</span>
					) : !i.stopped && monthlyEquivalent(i, format) ? (
						<span className="text-caption text-muted-foreground">
							{monthlyEquivalent(i, format)}
						</span>
					) : null}
				</span>
				<ChevronRightIcon
					className="-ml-1 size-4 shrink-0 text-muted-foreground/70"
					aria-hidden="true"
				/>
			</ButtonBase>
		</li>
	);
}

/**
 * The stopped charges, folded out of the Recurring card: their list, and one of them swapped in place
 * ("‹ Stopped" back to the list; X closes the whole sheet).
 */
function StoppedSheet({
	items,
	open,
	onOpenChange,
}: {
	items: RecurringItem[];
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	const format = useFormat();
	const [shown, setShown] = useState<RecurringItem | null>(null);
	// a sheet opens on its list, never on a charge left open last time
	useEffect(() => {
		if (open) setShown(null);
	}, [open]);
	if (shown)
		return (
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				onBack={() => setShown(null)}
				backLabel="Stopped"
				bodyKey={shown.merchant}
				title={shown.merchant}
				description={recurringLine(shown, format)}
			>
				<RecurringDetail item={shown} open={open} />
			</ResponsiveSheet>
		);
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			bodyKey="list"
			title="Stopped"
			description="No longer charged."
		>
			<RowList inset={68} className={SHEET_BLEED_TILE}>
				{items.map((i, n) => (
					<RecurringRow
						// two subscriptions of one shop are two rows
						key={`${i.merchant}-${n}`}
						item={i}
						inSheet
						onOpen={() => setShown(i)}
					/>
				))}
			</RowList>
		</ResponsiveSheet>
	);
}

function Subscriptions({ items }: { items: RecurringItem[] }) {
	const [shown, setShown] = useState<RecurringItem | null>(null);
	const [open, setOpen] = useState(false);
	const [stoppedOpen, setStoppedOpen] = useState(false);
	// by what each costs a month (a yearly £69.90 sits with the £6 ones, "≈£6 a month" under it)
	const active = items
		.filter((i) => !i.stopped)
		.sort((a, b) => b.annualCents - a.annualCents);
	const stopped = items
		.filter((i) => i.stopped)
		.sort((a, b) => b.lastDay.localeCompare(a.lastDay));
	// the app's unit is the month: what the active ones cost a month, a yearly charge counted for its
	// twelfth
	const monthly = Math.round(
		active.reduce((s, i) => s + i.annualCents, 0) / 12,
	);
	return (
		<Card id="recurring" bodyClassName="p-0 sm:p-0">
			{/* a list card's header: the title left, the total right. On a phone the tab already says
			    "Recurring": one line, "£835 a month · 11 active" */}
			<div className="flex items-baseline justify-between gap-3 px-4 pt-3.5 pb-1.5 lg:pt-5">
				<h2 className="sr-only lg:not-sr-only lg:font-semibold lg:text-body">
					Recurring
				</h2>
				{active.length ? (
					<p className="min-w-0 text-body text-muted-foreground lg:text-right lg:text-meta">
						<Money
							cents={monthly}
							whole
							className="font-semibold text-foreground lg:font-normal lg:text-muted-foreground"
						/>
						&nbsp;a month · {active.length} active
					</p>
				) : null}
			</div>
			{items.length ? (
				<RowList inset={64}>
					{active.map((i, n) => (
						<RecurringRow
							key={`${i.merchant}-${n}`}
							item={i}
							onOpen={() => {
								setShown(i);
								setOpen(true);
							}}
						/>
					))}
					{stopped.length ? (
						<li>
							<ButtonBase
								type="button"
								onClick={() => setStoppedOpen(true)}
								aria-haspopup="dialog"
								aria-label={`${stopped.length} stopped charges. Show them`}
								className="pressable flex min-h-14 w-full items-center gap-3 py-2.5 pr-3 pl-4 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted/60 sm:pr-4"
							>
								<Tile icon={CircleOffIcon} />
								<span className="min-w-0 flex-1 font-medium text-body">
									{stopped.length} stopped
								</span>
								<ChevronRightIcon
									className="-ml-1 size-4 shrink-0 text-muted-foreground/70"
									aria-hidden="true"
								/>
							</ButtonBase>
						</li>
					) : null}
				</RowList>
			) : (
				<p className="flex items-center gap-3 px-4 py-4 text-body text-muted-foreground">
					<RepeatIcon className="size-5" aria-hidden="true" />
					Recurring charges show up after three similar payments.
				</p>
			)}
			<RecurringSheet item={shown} open={open} onOpenChange={setOpen} />
			<StoppedSheet
				items={stopped}
				open={stoppedOpen}
				onOpenChange={setStoppedOpen}
			/>
		</Card>
	);
}

const TABS = [
	{ value: "goals", label: "Goals" },
	{ value: "zakat", label: "Zakat" },
	{ value: "recurring", label: "Recurring" },
] as const;
type Tab = (typeof TABS)[number]["value"];
// the debt was a tab: `/goals#debt` (nudges, Today) opens Goals and the debt's sheet
const TAB_ALIASES = { debt: "goals" } as const;

export function GoalsScreen({
	view,
	recurring,
	accounts,
	manual,
}: {
	view: GoalsView;
	recurring: RecurringItem[];
	accounts: AccountRow[];
	/** manual entries: the debt sheet deletes a cash repayment from its payments */
	manual?: ManualEntry[];
}) {
	const format = useFormat();
	const today = dayIn(useViewer().timeZone);
	const { debt, zakat } = view;
	// no zakat to count: no tab for it
	const tabs = zakat ? TABS : TABS.filter((t) => t.value !== "zakat");
	const [tab, setTab] = useScreenTab<Tab>(
		"goals",
		tabs.map((t) => t.value),
		"goals",
		TAB_ALIASES,
	);
	// the new goal form, the detail of a goal (its edit swaps in place), the debt, the goals starting later
	const [formOpen, setFormOpen] = useState(false);
	const [shown, setShown] = useState<GoalStatus | null>(null);
	const [detailOpen, setDetailOpen] = useState(false);
	const [debtOpen, setDebtOpen] = useState(false);
	const [laterOpen, setLaterOpen] = useState(false);

	const hash = useRouterState({ select: (s) => s.location.hash });
	useEffect(() => {
		if (hash === "debt") setDebtOpen(true);
	}, [hash]);

	// the goal just added: once it is on screen, scrolled into view and lit up for two seconds
	const [fresh, setFresh] = useState<string | null>(null);
	const freshShown = view.goals.some((g) => g.goal.id === fresh);
	useEffect(() => {
		if (!fresh || !freshShown) return;
		// after the sheet's closing animation, so the scroll is not undone by the focus going back
		const go = setTimeout(() => {
			const el =
				document.getElementById(`goal-row-${fresh}`) ??
				document.getElementById("later-goals");
			el?.scrollIntoView({
				block: "center",
				behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
					? "auto"
					: "smooth",
			});
		}, 350);
		const off = setTimeout(() => setFresh(null), 2400);
		return () => {
			clearTimeout(go);
			clearTimeout(off);
		};
	}, [fresh, freshShown]);

	const add = () => setFormOpen(true);
	const open = (g: GoalStatus) => {
		setShown(g);
		setDetailOpen(true);
	};
	const all = [...view.goals]
		.filter((g) => !g.goal.archived && g.goal.kind !== "debt")
		.sort((a, b) => a.goal.priority - b.goal.priority);
	const active = all.filter((g) => g.active);
	const later = all.filter((g) => !g.active);
	// the open sheet follows the data after an edit
	const current = shown
		? (all.find((g) => g.goal.id === shown.goal.id) ?? shown)
		: null;
	const laterFresh = later.some((g) => g.goal.id === fresh);
	return (
		<>
			<PageHeader
				title="Goals"
				actions={
					<>
						{/* a phone: a round "+" like the gear, only on the Goals tab */}
						<ButtonBase
							type="button"
							onClick={add}
							aria-label="New goal"
							title="New goal"
							className={cn(
								headerButton,
								"sm:hidden",
								tab !== "goals" && "hidden",
							)}
						>
							<PlusIcon aria-hidden="true" />
						</ButtonBase>
						{/* a wrapper hides it: the button's own display wins over a `hidden` on it */}
						<span
							className={cn(
								"max-sm:hidden",
								tab !== "goals" && "max-lg:hidden",
							)}
						>
							<Button
								size="lg"
								variant="outline"
								className="h-10 rounded-full pointer-coarse:h-11"
								onClick={add}
							>
								<PlusIcon data-icon="inline-start" />
								New goal
							</Button>
						</span>
					</>
				}
			/>
			<ScreenTabs
				tabs={tabs}
				value={tab}
				onChange={setTab}
				label="Goals views"
				desktop="grid"
				className="-mt-2.5 gap-4 lg:mt-0"
			>
				<div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start lg:gap-4">
					<div className="flex min-w-0 flex-col gap-4 max-lg:contents">
						<ScreenTabPanel value="goals" className={TAB_PANEL}>
							<section aria-label="Goals" className="flex flex-col gap-4">
								{debt || all.length ? (
									<Card bodyClassName="p-0 sm:p-0">
										{/* the tab (phone) and the page title (desktop) already say "Goals" */}
										<h2 className="sr-only">Goals</h2>
										<RowList inset={64}>
											{debt ? (
												<DebtRow debt={debt} onOpen={() => setDebtOpen(true)} />
											) : null}
											{active.map((g) => {
												const flag = g.progress < 1 ? rowFlag(g.status) : null;
												return (
													<GoalRow
														key={g.goal.id}
														id={`goal-row-${g.goal.id}`}
														lead={<KindTile kind={g.goal.kind} />}
														name={g.goal.name}
														amount={
															<OfAmount
																cents={g.currentCents}
																of={g.goal.targetCents}
															/>
														}
														end={goalEnd(g, today, format)}
														flag={flag}
														flagWord={GOAL_WORD}
														label={`${g.goal.name}: ${g.currentCents > 0 ? `${format.whole(g.currentCents)} of ` : "not started, "}${format.whole(g.goal.targetCents)}. ${goalPace(g, today, format)}${flag ? `, ${GOAL_WORD.toLowerCase()}` : ""}. Details`}
														onOpen={() => open(g)}
														fresh={g.goal.id === fresh}
													/>
												);
											})}
											{later.length ? (
												<GoalRow
													id="later-goals"
													lead={<Tile icon={CalendarClockIcon} />}
													name={`${plural(later.length, "goal")} starting later`}
													amount="Nothing to do yet"
													end={null}
													label={`${plural(later.length, "goal")} starting later. Show them`}
													onOpen={() => setLaterOpen(true)}
													fresh={laterFresh}
												/>
											) : null}
										</RowList>
									</Card>
								) : null}
								{all.length === 0 ? (
									<EmptyState
										icon={TargetIcon}
										title="No goals yet"
										description={`An emergency fund, a trip, a purchase: give it an amount and a date, and ${APP.name} tells you what to set aside each month.`}
										action={<Button onClick={add}>Add a goal</Button>}
									/>
								) : null}
							</section>
						</ScreenTabPanel>
					</div>
					{/* the right column: zakat, then recurring under it, so the two columns balance */}
					<div className="flex min-w-0 flex-col gap-4 max-lg:contents">
						{zakat ? (
							<ScreenTabPanel value="zakat" className={TAB_PANEL}>
								<ZakatCard zakat={zakat} />
							</ScreenTabPanel>
						) : null}
						<ScreenTabPanel value="recurring" className={TAB_PANEL}>
							<Subscriptions items={recurring} />
						</ScreenTabPanel>
					</div>
				</div>
			</ScreenTabs>
			<GoalDetailSheet
				open={detailOpen}
				onOpenChange={setDetailOpen}
				g={current}
				accounts={accounts}
			/>
			<LaterSheet
				goals={later}
				open={laterOpen}
				onOpenChange={setLaterOpen}
				onOpenGoal={(g) => {
					setLaterOpen(false);
					open(g);
				}}
			/>
			{debt ? (
				<DebtSheet
					debt={debt}
					manual={manual}
					open={debtOpen}
					onOpenChange={setDebtOpen}
				/>
			) : null}
			<GoalSheet
				open={formOpen}
				onOpenChange={setFormOpen}
				accounts={accounts}
				onAdded={(id) => {
					setTab("goals");
					setFresh(id);
				}}
			/>
		</>
	);
}
