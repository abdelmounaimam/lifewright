// What is the person's own and not everyone's: one loan to pay back, no interest, zakat. The answers of
// the setup start them, and they change here. What is off shows nowhere else in the app.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { SettingsCard, SettingsRow } from "@lifewright/app/settings";
import { Button } from "@lifewright/ui/button";
import {
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { SwitchControl } from "@lifewright/ui/switch";
import { HandshakeIcon, PercentIcon, ScaleIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { MoneyInput } from "#/components/finance/form";
import type { MonthKey, Settings } from "#/finance/contract";
import { actions } from "#/lib/actions";
import { evenSchedule, monthlyOf } from "#/lib/loan-schedule";
import { addMonths } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

export function RulesCard({
	settings,
	currentMonth,
}: {
	settings: Settings;
	currentMonth: MonthKey;
}) {
	const id = useId();
	const { whole } = useFormat();
	const { run, busy } = useWrite();
	const [open, setOpen] = useState(false);
	const { loan, rules } = settings;
	const followed = loan.name.trim() !== "" && loan.initialCents > 0;
	const rule = (key: keyof Settings["rules"], name: string) => (
		<SwitchControl
			id={`${id}-${key}`}
			checked={rules[key]}
			readOnly={busy}
			onCheckedChange={(on) =>
				void run(() => actions.updateSettings({ rules: { [key]: on } }), {
					success: `${name} ${on ? "on" : "off"}`,
				})
			}
		/>
	);
	return (
		<div id="rules" className="scroll-mt-24">
			<SettingsCard title="Your rules">
				<SettingsRow
					icon={HandshakeIcon}
					label="Loan to pay back"
					detail={
						followed ? (
							<>
								{loan.name} ·{" "}
								<span className="amount">{whole(loan.initialCents)}</span> at
								the start
							</>
						) : loan.monthlyCents ? (
							<>
								{loan.name || "To someone"} ·{" "}
								<span className="amount">{whole(loan.monthlyCents)}</span> a
								month
							</>
						) : (
							"None"
						)
					}
					onClick={() => setOpen(true)}
				/>
				<SettingsRow
					icon={PercentIcon}
					label="No interest"
					detail="Never suggested, and a warning when some lands or leaves"
					htmlFor={`${id}-interestFree`}
					control={rule("interestFree", "No interest")}
				/>
				<SettingsRow
					icon={ScaleIcon}
					label="Zakat"
					detail="An estimate of what is due, and when"
					htmlFor={`${id}-zakat`}
					control={rule("zakat", "Zakat")}
				/>
			</SettingsCard>
			<LoanSheet
				open={open}
				onOpenChange={setOpen}
				loan={loan}
				has={followed || Boolean(loan.monthlyCents)}
				currentMonth={currentMonth}
			/>
		</div>
	);
}

/** The loan: to whom, how much, how much a month. Emptied, nothing about a loan shows any more. */
function LoanSheet({
	open,
	onOpenChange,
	loan,
	has,
	currentMonth,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	loan: Settings["loan"];
	has: boolean;
	currentMonth: MonthKey;
}) {
	const id = useId();
	const { centsToInput, parseAmount } = useFormat();
	const today = dayIn(useViewer().timeZone);
	const { run, busy } = useWrite();
	const saved = {
		name: loan.name,
		amount: loan.initialCents ? centsToInput(loan.initialCents) : "",
		since: has ? loan.startDay : today,
		monthly: loan.plan.length
			? centsToInput(monthlyOf(loan.plan))
			: loan.monthlyCents
				? centsToInput(loan.monthlyCents)
				: "",
		bank: loan.matchers.join(", "),
	};
	const [form, setForm] = useState(saved);
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"name" | "amount" | "since" | "monthly"
	>();
	// each opening starts from what is saved
	useEffect(() => {
		if (!open) return;
		setForm(saved);
		reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- filled on opening, not at each reload
	}, [open]);
	const set = (key: keyof typeof form) => (value: string) => {
		setForm((f) => ({ ...f, [key]: value }));
		if (key !== "bank") clear(key);
	};
	const dirty = Object.keys(saved).some(
		(k) => form[k as keyof typeof form] !== saved[k as keyof typeof saved],
	);

	const submit = async () => {
		const cents = parseAmount(form.amount);
		const monthly = form.monthly.trim() === "" ? 0 : parseAmount(form.monthly);
		// a schedule already agreed month by month stays, unless one of its figures changes
		const same = form.amount === saved.amount && form.monthly === saved.monthly;
		const start = form.since.slice(0, 7);
		const plan = same
			? loan.plan
			: evenSchedule(
					cents ?? 0,
					monthly ?? 0,
					has && start < currentMonth
						? ([...loan.plan].map((p) => p.month).sort()[0] ?? currentMonth)
						: addMonths(start < currentMonth ? currentMonth : start, 1),
				);
		if (
			!check({
				name: !form.name.trim() && "Say to whom, like “Sam” or “the car loan”.",
				// what is left is not always known: what is paid back each month is enough
				amount:
					!cents &&
					(form.amount.trim() || !monthly) &&
					"Type the amount, like 1200.",
				since: !form.since && "Pick the day it started.",
				monthly:
					monthly === null
						? "Type an amount, or leave it empty."
						: plan === null &&
							"Too little a month: it would take over 10 years.",
			})
		)
			return;
		if (!plan) return;
		const done = await run(
			() =>
				actions.updateSettings({
					loan: {
						name: form.name.trim(),
						initialCents: cents ?? 0,
						startDay: form.since,
						plan,
						...((loan.monthlyCents || !cents) && {
							monthlyCents: monthly ?? 0,
						}),
						matchers: form.bank
							.split(",")
							.map((s) => s.trim())
							.filter(Boolean),
					},
				}),
			{ success: "Loan saved" },
		);
		if (done) onOpenChange(false);
	};
	const remove = async () => {
		const done = await run(
			() =>
				actions.updateSettings({
					loan: {
						name: "",
						initialCents: 0,
						plan: [],
						matchers: [],
						...(loan.monthlyCents && { monthlyCents: 0 }),
					},
				}),
			{
				success: "Loan removed",
				undo: () => actions.updateSettings({ loan }),
				undone: "Loan back",
			},
		);
		if (done) onOpenChange(false);
	};

	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			dirty={dirty}
			title="Loan to pay back"
			description="One debt, with a person or a lender. What you pay back is followed until nothing is left."
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							disabled={busy || !dirty}
							data-agent-confirm="Saves the loan to pay back"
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
					label="To whom"
					htmlFor={`${id}-name`}
					hint="As you say it in a sentence: Sam, the car loan."
					error={errors.name}
				>
					<InputBase
						id={`${id}-name`}
						value={form.name}
						maxLength={80}
						onChange={(e) => set("name")(e.target.value)}
						{...invalidProps(`${id}-name`, errors.name)}
						className={fieldClass}
					/>
				</FormField>
				<FormField
					label="Owed at the start"
					htmlFor={`${id}-amount`}
					error={errors.amount}
				>
					<MoneyInput
						id={`${id}-amount`}
						value={form.amount}
						onChange={set("amount")}
						invalid={Boolean(errors.amount)}
					/>
				</FormField>
				<FormField
					label="Since"
					htmlFor={`${id}-since`}
					hint="What was paid back after this day counts."
					error={errors.since}
				>
					<InputBase
						id={`${id}-since`}
						type="date"
						value={form.since}
						onChange={(e) => set("since")(e.target.value)}
						{...invalidProps(`${id}-since`, errors.since)}
						className={fieldClass}
					/>
				</FormField>
				<FormField
					label="Paid back each month"
					htmlFor={`${id}-monthly`}
					hint="It gives the date when it is over. Set it aside in the plan too."
					error={errors.monthly}
				>
					<MoneyInput
						id={`${id}-monthly`}
						value={form.monthly}
						onChange={set("monthly")}
						invalid={Boolean(errors.monthly)}
					/>
				</FormField>
				<FormField
					label="Name on the transfer"
					htmlFor={`${id}-bank`}
					hint="As the bank writes it, separated by commas: these transfers count as paid back."
				>
					<InputBase
						id={`${id}-bank`}
						value={form.bank}
						onChange={(e) => set("bank")(e.target.value)}
						className={fieldClass}
					/>
				</FormField>
				{has ? (
					<Button
						variant="quiet"
						size="lg"
						className="-ml-3 h-11 self-start px-3 text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
						disabled={busy}
						data-agent-confirm="Removes the loan: nothing about it shows any more"
						onClick={() => void remove()}
					>
						Remove the loan
					</Button>
				) : null}
				<HiddenSubmit />
			</form>
		</ResponsiveSheet>
	);
}
