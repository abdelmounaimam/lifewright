// A nudge opened from its row on Today (or from the hero when the month is short): the move as the
// title (a short month: "How to cover £161", the hero button's words), the engine's one line (whole
// units) under it, the ways out of the sheet ("See the month ›", "Its transactions ›") as quiet links
// carrying `from: "Today"`, and the engine's Dismiss as "Hide for now", muted, set apart at the end of
// the body (it comes back when something changes: for a short month, when the gap moves by about
// £50, so not "for today"). A short month's sheet is guidance, not an alarm: a neutral info glyph,
// the red is the hero's. The footer only holds a move that changes
// something (move budget, categorise) as the filled primary; a nudge without one has no footer. A
// mutation runs here and closes the sheet once it lands; a link closes the sheet and goes to its screen.
//
// `useNudgeParts` gives the body and the footer apart, so the afford sheet can show a nudge in place
// (its "How to close it" step) without stacking a second sheet.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button, buttonVariants } from "@lifewright/ui/button";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon, InfoIcon } from "lucide-react";

import type { MonthKey, Nudge, NudgeAction } from "#/finance/contract";
import { actions } from "#/lib/actions";
import { glueNumbers, type MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import { AppLink } from "../app-link";
import { actionTitle, NudgeIcon, nudgeMessage } from "../nudge-card";
import { STATUS_WORD } from "../ui";

/** The amount a short month is short by, in whole units ("£161"), from R3's title. */
const shortAmount = (n: Nudge, f: MoneyFormat) =>
	/^(.+?) short until /.exec(f.wholeAmounts(n.title))?.[1];

/** The sheet title of a nudge: a short month says what the hero button said ("How to cover £161");
 *  else its move when the message names one, else the engine's title. */
export const nudgeTitle = (n: Nudge, f: MoneyFormat) =>
	glueNumbers(
		n.rule === "R3" && shortAmount(n, f)
			? `How to cover ${shortAmount(n, f)}`
			: actionTitle(n, f),
	);

/** The nudge's first action changes something (moves budget, categorises): only then is its button filled. */
export const nudgeChanges = (n: Nudge) => {
	const m = n.actions[0]?.mutation;
	return Boolean(m && m.type !== "dismiss");
};

/**
 * A short month's message as its one move: the lead (how short, why) is the title's and the hero's, so
 * "You are £161 short until payday on (...). What closes it: take £161 from the Family, travel & gifts
 * envelope (£250 left)." keeps "Take it from Family, travel & gifts: £250 left this month." Other
 * proposals (two ways, a combination) keep their own words after the lead.
 */
function shortfallLine(n: Nudge, text: string): string {
	if (n.rule !== "R3") return text;
	const t = text.replace(/^You are .+? short until [^:]+:.*?\)\.\s*/, "");
	const one = /^What closes it: (.+)$/.exec(t)?.[1];
	if (!one) return t;
	const pot =
		/^take .+? from (?:the )?(.+?)(?: envelope)? \((.+?) left\)\.$/.exec(one);
	if (pot) return `Take it from ${pot[1]}: ${pot[2]} left this month.`;
	return `${one[0].toUpperCase()}${one.slice(1)}`;
}

/** A nudge's body and footer, for its own sheet or shown in place inside another one. */
export function useNudgeParts(
	nudge: Nudge | null,
	month: MonthKey,
	/** the move landed, or a link was followed: close the sheet */
	onDone: () => void,
	/** false where the nudge is a step of another question (the afford sheet): no Dismiss there */
	dismissable = true,
): { body: React.ReactNode; footer: React.ReactNode } {
	const format = useFormat();
	const { run, busy } = useWrite();
	const today = dayIn(useViewer().timeZone);

	const perform = async (n: Nudge, a: NudgeAction) => {
		const m = a.mutation;
		if (!m) return;
		let ok: boolean | undefined;
		if (m.type === "dismiss")
			ok = await run(
				async () => {
					await actions.dismissNudge(m.key);
					return true;
				},
				{ success: n.win ? undefined : "Hidden until something changes" },
			);
		else if (m.type === "categorize")
			ok = await run(
				async () => {
					await actions.categorize({
						txId: m.txId,
						category: m.category,
						always: m.always ?? false,
					});
					return true;
				},
				{ success: "Category saved" },
			);
		else if (m.type === "is_pay")
			ok = await run(
				async () => {
					await actions.sayPay({ txId: m.txId, isPay: m.isPay });
					return true;
				},
				{
					success: m.isPay
						? "Counted as your pay"
						: "Counted on top of your pay",
				},
			);
		else if (m.type === "pay_came")
			ok = await run(
				async () => {
					if (m.came)
						await actions.recordManual({
							kind: "income",
							day: m.day,
							amountCents: m.amountCents,
							label: "Pay",
							envelope: null,
							note: null,
						});
					else await actions.updateSettings({ payday: { settledDay: today } });
					return true;
				},
				{
					success: m.came
						? "Your pay is written"
						: "Nothing is expected before the next one",
				},
			);
		else if (m.type === "charge_left")
			ok = await run(
				async () => {
					if (m.left)
						await actions.recordManual({
							kind: "expense",
							day: m.day,
							...m.left,
							envelope: null,
							note: null,
						});
					else
						await actions.sayBalance({ notLeft: { what: m.what, day: m.day } });
					return true;
				},
				{
					success: m.left ? "It is written" : "No longer taken off",
				},
			);
		else if (m.type === "repays_loan")
			ok = await run(
				async () => {
					await actions.markDebtRepayment({
						txId: m.txId,
						isDebtRepayment: m.repays,
					});
					return true;
				},
				{
					success: m.repays ? "Counted as your loan" : "Counted as spending",
				},
			);
		else if (m.type === "pay_in_balance")
			ok = await run(
				async () => {
					await actions.sayBalance({ payIn: m.payIn });
					return true;
				},
				{
					success: m.payIn
						? "Counted as in it"
						: "Your pay counts once it is written",
				},
			);
		else
			ok = await run(
				async () => {
					await actions.moveBudget({
						month,
						from: m.from,
						to: m.to,
						amountCents: m.amountCents,
					});
					return true;
				},
				{ success: "Budget moved" },
			);
		if (ok) onDone();
	};

	if (!nudge) return { body: null, footer: null };

	const [change, other] = nudge.actions.filter(
		(a) => a.mutation && a.mutation.type !== "dismiss",
	);
	// leaving the sheet is not an action: every link is a quiet "›" under the message
	const links = nudge.actions.filter((a) => a.href && !a.mutation);
	const dismiss = nudge.actions.find((a) => a.mutation?.type === "dismiss");

	const line = shortfallLine(
		nudge,
		nudgeMessage(format.wholeAmounts(nudge.message)),
	);

	const body = (
		<div className="flex flex-col gap-4">
			<div className="flex items-start gap-3">
				{nudge.rule === "R3" ? (
					<InfoIcon
						aria-hidden="true"
						className="mt-0.5 size-5 shrink-0 text-muted-foreground"
						strokeWidth={2.25}
					/>
				) : (
					<NudgeIcon nudge={nudge} className="mt-0.5" />
				)}
				<div className="flex min-w-0 flex-1 flex-col items-start gap-1">
					<p className="text-pretty text-body">
						<span className="sr-only">
							{nudge.win ? "Win: " : `${STATUS_WORD[nudge.status]}: `}
						</span>
						{line}
					</p>
					{links.map((a) => (
						<AppLink
							key={a.label}
							href={a.href ?? "/"}
							state={{ from: "Today" }}
							onNavigate={onDone}
							className={cn(
								buttonVariants({ variant: "quiet", size: "sm" }),
								"-ml-2.5 pointer-coarse:-ml-3.5 min-h-11",
							)}
						>
							{a.label}
							<ChevronRightIcon data-icon="inline-end" />
						</AppLink>
					))}
				</div>
			</div>
			{dismiss && dismissable ? (
				// not a move: muted ink (indigo is for the way out), apart from the links
				<Button
					variant="quiet"
					size="sm"
					disabled={busy}
					onClick={() => void perform(nudge, dismiss)}
					className="-ml-2.5 pointer-coarse:-ml-3.5 min-h-11 self-start text-muted-foreground hover:text-foreground dark:text-muted-foreground"
				>
					Hide for now
				</Button>
			) : null}
		</div>
	);

	return {
		body,
		footer: change ? (
			<SheetActions
				primary={
					<Button
						size="lg"
						disabled={busy}
						onClick={() => void perform(nudge, change)}
					>
						{change.label}
					</Button>
				}
				secondary={
					other ? (
						<Button
							size="lg"
							variant="outline"
							disabled={busy}
							onClick={() => void perform(nudge, other)}
						>
							{other.label}
						</Button>
					) : undefined
				}
			/>
		) : null,
	};
}

export function NudgeSheet({
	nudge,
	month,
	open,
	onOpenChange,
}: {
	nudge: Nudge | null;
	month: MonthKey;
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	const format = useFormat();
	const { body, footer } = useNudgeParts(nudge, month, () =>
		onOpenChange(false),
	);
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={nudge ? nudgeTitle(nudge, format) : ""}
			footer={footer ?? undefined}
		>
			{body}
		</ResponsiveSheet>
	);
}
