// Today for somebody without a bank. The first card says what is known, what is missing and the ways in;
// once something is written, the lines of today take its place, each one a tap from being corrected.

import { useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { FormField, HiddenSubmit, useFieldErrors } from "@lifewright/ui/form";
import { ButtonLink } from "@lifewright/ui/link";
import { CARD_PAD_X } from "@lifewright/ui/page";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { RowList, RowTile } from "@lifewright/ui/rows";
import { SelectField } from "@lifewright/ui/select-field";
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
import { actions } from "#/lib/actions";
import { categoryLabel } from "#/lib/categories";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { LineSheet } from "../activity/line-sheet";
import { MoneyInput } from "../form";
import { EnvelopeGlyph } from "../icons";
import { Money } from "../ui";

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

/** The first screen of an app nobody has written in yet. */
export function StartCard({ view }: { view: TodayView }) {
	const { whole, formatWeekday } = useFormat();
	const { loan } = useShown();
	const [writing, setWriting] = useState(false);
	const [paying, setPaying] = useState(false);
	const { payCents, homeCents } = view.told;
	const known = [
		payCents
			? `your pay (${whole(payCents)}, next on ${formatWeekday(view.nextPayday)})`
			: null,
		homeCents ? `your home (${whole(homeCents)} a month)` : null,
		loan ? `what you owe to ${loan}` : null,
	].filter((x) => x !== null);
	return (
		<Card
			id="start"
			title={payCents ? "It starts from what you told" : "Start with your pay"}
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
					{payCents
						? "Missing: what you already spent since your last pay, and what is on your accounts."
						: "Missing: what you are paid and when. It is all it takes to say what you can spend today."}
				</p>
				{payCents ? null : (
					<Button
						className="h-11 self-start"
						aria-haspopup="dialog"
						onClick={() => setPaying(true)}
					>
						Say what you are paid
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

const LAST = "last_business_day";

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
	const { parseAmount } = useFormat();
	const [pay, setPay] = useState("");
	const [day, setDay] = useState(LAST);
	const [home, setHome] = useState("");
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"pay" | "home"
	>();
	const submit = async () => {
		const payCents = parseAmount(pay);
		const homeCents = parseAmount(home);
		if (
			!check({
				pay: !payCents && "Type what lands each month, like 1800.",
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
					payday: { rule: day === LAST ? LAST : Number(day) },
				});
				return actions.updatePlan({
					fromMonth: month,
					expectedNetCents: payCents,
					...(homeCents
						? { lines: [{ envelope: "housing", amountCents: homeCents }] }
						: {}),
					reason: "First pay",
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
				setDay(LAST);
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
				<FormField
					label="What lands each month, after tax"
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
				<FormField label="On which day" htmlFor={`${id}-day`}>
					<SelectField
						id={`${id}-day`}
						value={day}
						onChange={setDay}
						options={[
							{ value: LAST, label: "Last working day" },
							...Array.from({ length: 30 }, (_, i) => ({
								value: String(i + 1),
								label: `Day ${i + 1} of the month`,
							})),
						]}
					/>
				</FormField>
				<FormField
					label="Your home, a month"
					htmlFor={`${id}-home`}
					hint="Rent or mortgage, energy, insurance. Left empty, it is estimated from the pay."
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
export function WrittenToday({ lines }: { lines: Line[] }) {
	const [writing, setWriting] = useState(false);
	const [line, setLine] = useState<Line | null>(null);
	const [open, setOpen] = useState(false);
	return (
		<Card
			id="written"
			title="Written today"
			action={
				<Button
					variant="quiet"
					size="sm"
					className="-mt-1 -mr-2.5 pointer-coarse:-mr-3.5"
					aria-label="Write an expense or an income"
					aria-haspopup="dialog"
					onClick={() => setWriting(true)}
				>
					Write
				</Button>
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
