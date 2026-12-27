// "How is this computed?": the safe-to-spend arithmetic as one flat ledger,
// then the division by the days left, the week's horizon and the plan's pace, with today's allowance
// on the balance (money) above it. The engine's long row labels are said short here (the full wording
// stays for a screen reader); the rules behind it sit behind one "How it works" disclosure. When the
// month is short there is no daily amount to place: the sheet is the ledger and its total, nothing
// that repeats it (no balance, no per day, no week line).

import { addDays } from "@lifewright/app/dates";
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
import { payOf } from "./pay";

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
		// without a bank
		"Money in written since": "In since, as written",
		"Money out written since": "Out since, as written",
		"What must still leave it, as you said": "Still to leave, as you said",
		"Not there before your next pay": "Waits for your next pay",
	};
	// without a bank: what comes from the plan says so under its name
	const told = /^On your account, as you said (on .+)$/.exec(label);
	if (told)
		return { label: "On your account", detail: `As you said ${told[1]}` };
	const cover =
		/^(.+) \((.+)\), (what no pay before covers|as far as the money goes)$/.exec(
			label,
		);
	if (cover)
		return {
			label: shortLabel(cover[1], f, loan).label,
			detail: `Of ${cover[2]}, ${cover[3]}`,
		};
	const kept = /^(.+) of (.+) is kept$/.exec(label);
	if (kept)
		return {
			label: kept[1],
			detail: `Kept for ${kept[2]}: you said less leaves`,
		};
	const seen = /^Charges your lines show: (.+)$/.exec(label);
	if (seen) return { label: "Charges seen before", detail: seen[1] };
	const due = /^Overdue or due today: (.+)$/.exec(label);
	if (due) return { label: "Overdue or due today", detail: due[1] };
	const guess = /^(.+) \(estimate\)$/.exec(label);
	if (guess) {
		const days = /^Usual spending of the (\d+) days not written$/.exec(
			guess[1],
		);
		return days
			? {
					label: "Usual spending",
					detail: `${days[1]} days not written, estimate`,
				}
			: { label: "Charges not written", detail: "They had to leave, estimate" };
	}
	if (label === "For the months after, on your plan")
		return {
			label: "For the months after",
			detail: "Beyond this month’s plan",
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
	const { whole, formatDay, formatWeekday } = format;
	const { loan, mealVouchers } = useShown();
	const s = view.safeToSpend;
	const { opensMonth, toPay, about } = payOf(view);
	const byPay = opensMonth || toPay;
	const last = byPay ? view.nextPayday : addDays(view.nextPayday, -1);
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
								label={`÷ ${plural(view.daysLeft, "day")} to ${formatDay(last)}`}
								full={`Divided by ${plural(view.daysLeft, "day")} until ${byPay ? "payday on" : about ? "about" : "the month ends on"} ${formatDay(last)}`}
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
								<Line label={`This week, to ${formatWeekday(s.weekEnd)}`}>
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
									From the balance you said, with what you wrote since, minus
									what must still leave your account{" "}
									{view.told.irregular
										? "in the month to come"
										: "before your next pay"}
									.
								</li>
								<li>
									{view.told.irregular
										? "No pay is expected: a day of it is never more than what your plan still has for a day of this month."
										: "A pay counts once it is on your account. One still to come pays the charges after it, never a purchase of today: what it does not cover is kept already."}
								</li>
								<li>
									Your home, a loan and what your lines have shown are kept. A
									charge whose day is not known is taken to leave before your
									next pay.
								</li>
								<li>
									An expense you did not write is still in it, until you say
									your balance again.
								</li>
							</>
						) : (
							<>
								<li>
									From the real balance of your main account, minus everything
									already promised before {byPay ? "payday" : "the month ends"}{" "}
									(carry-over of provisions included).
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
