// "How is this computed?": the safe-to-spend arithmetic as one flat ledger,
// then the division by the days left, the week's horizon and the plan's pace, with today's allowance
// on the balance (money) above it. The engine's long row labels are said short here (the full wording
// stays for a screen reader); the rules behind it sit behind one "How it works" disclosure. When the
// month is short there is no daily amount to place: the sheet is the ledger and its total, nothing
// that repeats it (no balance, no per day, no week line).

import { plural } from "@lifewright/app/numbers";
import { Disclosure } from "@lifewright/ui/disclosure";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { STATUS } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";

import type { TodayView } from "#/finance/contract";
import { amountSource } from "#/lib/amounts";
import { type MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { Money } from "../ui";

/**
 * A breakdown label said in a few words that never wrap, with what it lists (names, amounts) as an
 * optional second line. Presentation only: unknown labels pass through untouched.
 */
export function shortLabel(
	label: string,
	f: MoneyFormat,
	loan: string | null,
): { label: string; detail?: string } {
	const exact: Record<string, string> = {
		"Main account balance (after pending)": "Balance after pending",
		"Fixed charges still to come": "Fixed charges to come",
		"Savings transfer still to make": "Set aside, still to move",
		"Provisions and giving kept (carry-over included)": "Provisions & giving",
		"Exceptional income to move to the pockets": "Extra income to pockets",
		"Left over from earlier months, to move to the emergency fund":
			"Leftover to emergency fund",
		"Set aside and paid back, as written": "Set aside, as written",
	};
	// without a bank: what comes from the plan says so under its name
	if (label === "Everyday spending before you started, as in the plan")
		return {
			label: "The days before you started",
			detail: "Everyday spending, as in the plan",
		};
	if (label === "Kept for family, the unexpected and giving, in the plan")
		return { label: "Provisions & giving", detail: "In the plan" };
	const planned = /^(.+), in the plan$/.exec(label);
	if (planned) return { label: planned[1], detail: "In the plan" };
	if (exact[label]) return { label: exact[label] };
	// "Repayment to Sam still to make", and when the schedule asks for more than the plan
	const repayment = /^Repayment to .+? still to make( \(.+\))?$/.exec(label);
	if (repayment && loan)
		return {
			label: `To ${loan}`,
			detail: repayment[1] ? "The schedule agreed" : undefined,
		};
	const withPay = /^Expected with the pay: (.+)$/.exec(label);
	if (withPay)
		return withPay[1].includes(", ")
			? { label: "Expected with the pay", detail: withPay[1] }
			: { label: `${withPay[1]} (expected)` };
	const overdue = /^Overdue: (.+?) \((.+)\)$/.exec(label);
	if (overdue) return { label: `${overdue[1]} (overdue)`, detail: overdue[2] };
	const oneOffs = /^Expected one-offs: (.+)$/.exec(label);
	if (oneOffs) {
		// one item: its name is the label ("Passport (expected)"), the amount is on the right
		const one = new RegExp(`^([^,]+?)\\s${amountSource(f)}$`, "u").exec(
			oneOffs[1],
		);
		return one
			? { label: `${one[1]} (expected)` }
			: { label: "Expected one-offs", detail: oneOffs[1] };
	}
	return { label };
}

/**
 * The balance (money): plan pace is the fulcrum in the middle, today's allowance the weight. Right of
 * the fulcrum, more than the plan; left, less.
 */
function PaceBalance({
	perDay,
	pace,
	status,
}: {
	perDay: number;
	pace: number;
	status: TodayView["safeToSpend"]["status"];
}) {
	const ratio = pace > 0 ? perDay / (2 * pace) : 0.5;
	const x = Math.max(0.03, Math.min(0.97, ratio));
	const s = STATUS[status];
	return (
		<div className="flex flex-col gap-1.5" aria-hidden="true">
			<div className="relative h-6">
				<div className="absolute inset-x-0 top-1/2 h-px bg-border" />
				<div className="-translate-x-1/2 absolute top-0 left-1/2 h-6 w-px bg-foreground/40" />
				<div
					className={cn(
						"-translate-x-1/2 -translate-y-1/2 absolute top-1/2 size-3.5 rounded-full ring-4 ring-popover",
						status === "good" || status === "neutral" || status === "info"
							? "bg-foreground"
							: s.fill,
					)}
					style={{ left: `${x * 100}%` }}
				/>
			</div>
			<div className="grid grid-cols-[1fr_auto_1fr] gap-2 text-caption text-muted-foreground">
				<span>Less</span>
				<span className="text-center">Plan pace</span>
				<span className="text-right">More</span>
			</div>
		</div>
	);
}

/** One ledger line: label left (one line, never wrapped), amount right. */
function Line({
	label,
	detail,
	full,
	children,
	strong,
}: {
	label: string;
	detail?: string;
	/** the engine's full wording, for a screen reader when the visible label is shortened */
	full?: string;
	children: React.ReactNode;
	strong?: boolean;
}) {
	const shortened = full && full !== label;
	return (
		<div
			className={cn(
				"flex min-h-11 items-center justify-between gap-4 py-2 text-body",
				strong && "font-semibold",
			)}
		>
			<dt className="flex min-w-0 flex-col">
				<span
					className={cn("truncate", !strong && "text-muted-foreground")}
					aria-hidden={shortened ? true : undefined}
				>
					{label}
				</span>
				{shortened ? <span className="sr-only">{full}</span> : null}
				{detail ? (
					<span
						className="truncate text-caption text-muted-foreground"
						aria-hidden="true"
					>
						{detail}
					</span>
				) : null}
			</dt>
			<dd className="shrink-0 whitespace-nowrap text-right">{children}</dd>
		</div>
	);
}

export function BreakdownSheet({
	open,
	onOpenChange,
	view,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	view: TodayView;
}) {
	const format = useFormat();
	const { whole, formatDay } = format;
	const { loan, mealVouchers } = useShown();
	const s = view.safeToSpend;
	const short = s.periodCents < 0;
	const written = view.source === "written";
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Safe to spend"
		>
			<div className="flex flex-col gap-4">
				{short ? null : (
					<PaceBalance
						perDay={s.perDayCents}
						pace={s.paceCents}
						status={s.status}
					/>
				)}
				<dl className="flex flex-col divide-y divide-border">
					{s.breakdown.map((b) => {
						const l = shortLabel(b.label, format, loan);
						return (
							<Line
								key={b.label}
								label={l.label}
								detail={l.detail}
								full={b.label}
							>
								<Money cents={b.amountCents} signed className="font-medium" />
							</Line>
						);
					})}
					<Line label="Safe to spend" strong>
						<Money
							cents={s.periodCents}
							tone={s.periodCents < 0 ? "negative" : "neutral"}
						/>
					</Line>
					{short ? null : (
						<>
							<Line
								label={`÷ ${plural(view.daysLeft, "day")} to ${formatDay(view.nextPayday)}`}
								full={`Divided by ${plural(view.daysLeft, "day")} until payday on ${formatDay(view.nextPayday)}`}
								strong
							>
								<Money
									cents={s.perDayCents}
									tone={s.perDayCents < 0 ? "negative" : "neutral"}
								/>{" "}
								<span className="font-normal text-meta text-muted-foreground">
									/ day
								</span>
							</Line>
							{/* the week only when it says something the total does not */}
							{s.weekCents !== s.periodCents ? (
								<Line label="This week, to Sunday">
									<Money cents={s.weekCents} className="font-medium" />
								</Line>
							) : null}
							<Line label="Plan pace">
								<Money cents={s.paceCents} className="font-medium" />{" "}
								<span className="text-meta text-muted-foreground">/ day</span>
							</Line>
						</>
					)}
				</dl>

				<Disclosure label="How it works">
					<ul className="flex list-disc flex-col gap-1.5 pl-5 text-meta text-muted-foreground">
						{written ? (
							<>
								<li>
									From your pay, minus what you wrote since pay day and what
									your plan keeps for the home, the bills and what you set
									aside.
								</li>
								<li>
									It counts only what is written: an expense you did not write
									is still in it.
								</li>
							</>
						) : (
							<>
								<li>
									From the real balance of your main account, minus everything
									already promised before payday (carry-over of provisions
									included).
								</li>
								<li>
									The balance is the truth: it stays right even when a
									transaction is in the wrong category.
								</li>
							</>
						)}
						{mealVouchers ? (
							<li>
								Meal vouchers are left out: they live on a separate card, for
								food only.
							</li>
						) : null}
						{written ? null : (
							<li>
								The buffer stays untouched so a late charge never dips into
								savings.
							</li>
						)}
						{short ? null : (
							<li>
								On the balance above, the middle is your plan’s pace (
								{whole(s.paceCents)} a day). Green at or above it, amber from{" "}
								{format.percent(0.7)}, red below that or under zero.
							</li>
						)}
					</ul>
				</Disclosure>
			</div>
		</ResponsiveSheet>
	);
}
