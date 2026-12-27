// Today for somebody without a bank. The first card says what is known, what is missing and the ways in;
// once something is written, the lines of today take its place, each one a tap from being corrected.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { FormField, HiddenSubmit, useFieldErrors } from "@lifewright/ui/form";
import { ButtonLink } from "@lifewright/ui/link";
import { CARD_PAD_X } from "@lifewright/ui/page";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { RowList, RowTile } from "@lifewright/ui/rows";
import { cn } from "@lifewright/ui/utils";
import {
	ChevronRightIcon,
	LandmarkIcon,
	type LucideIcon,
	MessageCircleIcon,
	PenLineIcon,
} from "lucide-react";
import { useId, useState } from "react";

import type { MonthKey, TodayView } from "#/finance/contract";
import { PAYS_A_MONTH } from "#/finance/engine/rhythm";
import { actions } from "#/lib/actions";
import { categoryLabel } from "#/lib/categories";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { LineSheet } from "../activity/line-sheet";
import { MoneyInput } from "../form";
import { EnvelopeGlyph } from "../icons";
import {
	noPayToCome,
	PayDaysFields,
	paydayFrom,
	payDaysOf,
} from "../pay-fields";
import { Money } from "../ui";
import { payOf } from "./pay";

function Way({
	icon,
	title,
	children,
	action,
}: {
	icon: LucideIcon;
	title: string;
	children: React.ReactNode;
	action?: React.ReactNode;
}) {
	return (
		<li className={cn("flex items-start gap-3 py-3", CARD_PAD_X)}>
			<RowTile icon={icon} />
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<h3 className="font-medium text-body">{title}</h3>
				<p className="text-pretty text-meta text-muted-foreground">
					{children}
				</p>
				{action ? <div className="pt-2">{action}</div> : null}
			</div>
		</li>
	);
}

/** They say again what is on the account: on Today as soon as a balance is known. */
function BalanceButton({ onSay }: { onSay: () => void }) {
	return (
		<Button
			variant="quiet"
			size="sm"
			aria-label="Say what is on your account"
			aria-haspopup="dialog"
			onClick={onSay}
		>
			Balance
		</Button>
	);
}

/** Under the balance that is asked for, and until something is written: what is known, and the ways in. */
export function StartCard({
	view,
	onBalance,
}: {
	view: TodayView;
	/** once a balance is known: they say it again */
	onBalance?: () => void;
}) {
	const { whole, formatWeekday } = useFormat();
	const { loan } = useShown();
	const [writing, setWriting] = useState(false);
	const [paying, setPaying] = useState(false);
	const { payCents, homeCents, livingCents, irregular, planned } = view.told;
	const { next } = payOf(view);
	const known = [
		payCents
			? `your pay (${whole(payCents)} a month${next ? `, next on ${formatWeekday(next)}` : ""})`
			: null,
		planned && livingCents
			? `what you live on (${whole(livingCents)} a month)`
			: null,
		homeCents ? `your home (${whole(homeCents)} a month)` : null,
		loan ? `what you owe to ${loan}` : null,
	].filter((x) => x !== null);
	return (
		<Card
			id="start"
			title={planned ? "What it knows of you" : "Start with your pay"}
			action={
				onBalance ? (
					<div className="-mt-1 -mr-2.5 pointer-coarse:-mr-3.5">
						<BalanceButton onSay={onBalance} />
					</div>
				) : undefined
			}
			className="overflow-hidden"
			bodyClassName="px-0 pt-0 sm:px-0 pb-1 sm:pb-2"
		>
			<div
				className={cn(
					"flex flex-col gap-2 pb-2 text-pretty text-body text-muted-foreground",
					CARD_PAD_X,
				)}
			>
				<p>
					{known.length
						? `Known: ${known.join(", ")}.`
						: "Nothing is known yet."}{" "}
					{planned
						? "What you spend from now on is yours to write, or your bank’s to send."
						: "Missing: what you are paid and when, or what you live on. The plan of a month is made from it."}
				</p>
				{planned ? null : (
					<Button
						className="h-11 self-start"
						aria-haspopup="dialog"
						onClick={() => setPaying(true)}
					>
						{irregular ? "Say what you live on" : "Say what you are paid"}
					</Button>
				)}
			</div>
			<RowList inset={64} insetSm={68}>
				<Way
					icon={PenLineIcon}
					title="Write what you spend"
					action={
						<Button
							variant="outline"
							className="h-11"
							aria-haspopup="dialog"
							onClick={() => setWriting(true)}
						>
							Write an expense
						</Button>
					}
				>
					Each one you write makes today’s figure truer.
				</Way>
				<Way icon={MessageCircleIcon} title="Tell your assistant">
					“I spent 12 at the bakery.” Or give your assistant the file that your
					bank lets you download: it writes every line for you.
				</Way>
				<Way
					icon={LandmarkIcon}
					title="Connect your bank"
					action={
						<ButtonLink
							to="/settings"
							hash="bank"
							variant="quiet"
							size="sm"
							className="-ml-2.5 pointer-coarse:-ml-3.5"
						>
							See how
							<ChevronRightIcon data-icon="inline-end" />
						</ButtonLink>
					}
				>
					It then sends your lines by itself. This needs the app to be online.
				</Way>
			</RowList>
			<LineSheet open={writing} onOpenChange={setWriting} />
			<PaySheet open={paying} onOpenChange={setPaying} month={view.month} />
		</Card>
	);
}

/** The three answers that make a plan: the pay, its day, the home. The rest is shared out as at setup. */
function PaySheet({
	open,
	onOpenChange,
	month,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	month: MonthKey;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const { parseAmount, whole } = useFormat();
	const today = dayIn(useViewer().timeZone);
	const [pay, setPay] = useState("");
	const [days, setDays] = useState(() => payDaysOf());
	// more than one a month: they say what one pay is, it is what they read on their bank
	const n = days.every === "month" ? 1 : PAYS_A_MONTH[days.every];
	const amount = parseAmount(pay);
	const [home, setHome] = useState("");
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"pay" | "home"
	>();
	const living = noPayToCome(days);
	const submit = async () => {
		const payCents = parseAmount(pay);
		const homeCents = parseAmount(home);
		if (
			!check({
				pay: !payCents && "Type the amount, like 1800.",
				home:
					home.trim() && homeCents === null
						? "Type the amount, like 700."
						: null,
			}) ||
			!payCents
		)
			return;
		const done = await run(
			async () => {
				await actions.updateSettings({
					payday: paydayFrom(days, n > 1 ? payCents : null),
				});
				return actions.updatePlan({
					fromMonth: month,
					...(living
						? { livingCents: payCents }
						: { expectedNetCents: payCents * n }),
					...(homeCents
						? { lines: [{ envelope: "housing", amountCents: homeCents }] }
						: {}),
					reason: living ? "What a month costs" : "First pay",
				});
			},
			{ success: "Your plan starts from it" },
		);
		if (done) onOpenChange(false);
	};
	return (
		<ResponsiveSheet
			open={open}
			dirty={Boolean(pay || home)}
			onOpenChange={(o) => {
				onOpenChange(o);
				if (o) return;
				reset();
				setPay("");
				setHome("");
				setDays(payDaysOf());
			}}
			title="What you are paid"
			description="A first plan is made from it. You can change every amount in Month."
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							disabled={busy || !parseAmount(pay)}
							data-agent-confirm="Makes the first plan from this pay"
							onClick={() => void submit()}
						>
							Save
						</Button>
					}
				/>
			}
		>
			<form
				ref={formRef}
				noValidate
				className="flex flex-col gap-5"
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<div className="grid grid-cols-2 items-start gap-x-3 gap-y-4">
					<PayDaysFields
						id={id}
						value={days}
						onChange={setDays}
						today={today}
					/>
				</div>
				<FormField
					label={
						n > 1
							? "One pay, after tax"
							: living
								? "What an ordinary month costs you, your home included"
								: "What lands each month, after tax"
					}
					hint={
						n > 1
							? `${amount ? `Counted as ${whole(amount * n)} a month: ` : "Counted as "}${n} pays. One more counts when it lands.`
							: undefined
					}
					htmlFor={`${id}-pay`}
					error={errors.pay}
				>
					<MoneyInput
						id={`${id}-pay`}
						large
						value={pay}
						onChange={(v) => {
							setPay(v);
							clear("pay");
						}}
						invalid={Boolean(errors.pay)}
					/>
				</FormField>
				<FormField
					label="Your home, a month"
					htmlFor={`${id}-home`}
					hint="Rent or mortgage, energy, insurance. Left empty, it is estimated from the amount above."
					error={errors.home}
				>
					<MoneyInput
						id={`${id}-home`}
						value={home}
						onChange={(v) => {
							setHome(v);
							clear("home");
						}}
						invalid={Boolean(errors.home)}
					/>
				</FormField>
				<HiddenSubmit />
			</form>
		</ResponsiveSheet>
	);
}

type Line = TodayView["written"]["today"][number];

/** What was written with today's date. */
export function WrittenToday({
	lines,
	onBalance,
}: {
	lines: Line[];
	/** without a bank: they say again what is on the account */
	onBalance?: () => void;
}) {
	const [writing, setWriting] = useState(false);
	const [line, setLine] = useState<Line | null>(null);
	const [open, setOpen] = useState(false);
	return (
		<Card
			id="written"
			title="Written today"
			action={
				<div className="-mt-1 -mr-2.5 flex pointer-coarse:-mr-3.5">
					{onBalance ? <BalanceButton onSay={onBalance} /> : null}
					<Button
						variant="quiet"
						size="sm"
						aria-label="Write an expense or an income"
						aria-haspopup="dialog"
						onClick={() => setWriting(true)}
					>
						Write
					</Button>
				</div>
			}
			className="overflow-hidden"
			bodyClassName={lines.length ? "px-0 pt-0 sm:px-0 pb-1" : "pt-0"}
		>
			{lines.length ? (
				<RowList inset={64} insetSm={68}>
					{lines.map((l) => (
						<li key={l.id}>
							<ButtonBase
								type="button"
								aria-haspopup="dialog"
								onClick={() => {
									setLine(l);
									setOpen(true);
								}}
								className={cn(
									"pressable flex min-h-14 w-full items-center gap-3 py-2.5 text-left hover:bg-muted/60",
									CARD_PAD_X,
								)}
							>
								<EnvelopeGlyph category={l.category} className="size-9" />
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="break-words font-medium text-body leading-snug">
										{l.merchant}
									</span>
									<span className="text-caption text-muted-foreground">
										{categoryLabel(l.category)}
									</span>
								</span>
								<Money
									cents={l.amountCents}
									className="font-medium text-body"
								/>
							</ButtonBase>
						</li>
					))}
				</RowList>
			) : (
				<p className="text-pretty text-body text-muted-foreground">
					Nothing yet today. What you write, or tell your assistant, shows here
					and in Activity.
				</p>
			)}
			<LineSheet open={writing} onOpenChange={setWriting} />
			<LineSheet
				key={line?.id ?? "none"}
				open={open}
				onOpenChange={setOpen}
				line={line}
			/>
		</Card>
	);
}
