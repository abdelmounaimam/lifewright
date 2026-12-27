// Without a bank: what is on the account, as they read it in their bank's app. Every figure starts from it,
// so Today asks for it before it shows any, and again when nobody wrote for a while.

import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { FormField, HiddenSubmit, useFieldErrors } from "@lifewright/ui/form";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { SwitchControl } from "@lifewright/ui/switch";
import { Well } from "@lifewright/ui/well";
import { useId, useState } from "react";

import type { TodayView } from "#/finance/contract";
import { actions } from "#/lib/actions";
import { useFormat } from "#/lib/use-format";

import { MoneyInput } from "../form";

interface Said {
	there: string;
	below: boolean;
	leave: string;
	/** is the pay of these days in it? null until they say: nobody answers for them */
	payIn: "yes" | "no" | null;
}

export function BalanceSheet({
	open,
	onOpenChange,
	view,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	view: TodayView;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const { parseAmount, centsToInput, formatWeekday, money } = useFormat();
	const now = view.balance;
	const [typed, setTyped] = useState<Said | null>(null);
	// what they said must still leave comes written as it stands, so that what they save is what they read
	const f: Said = typed ?? {
		there: "",
		below: false,
		leave: now?.toLeaveSaid ? centsToInput(now.toLeaveCents) : "",
		payIn: null,
	};
	const payDay = now?.payDay ?? null;
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"there" | "leave" | "payIn"
	>();
	const set = (part: Partial<Said>) => setTyped({ ...f, ...part });

	const submit = async () => {
		const there = parseAmount(f.there);
		const leave = parseAmount(f.leave);
		if (
			!check({
				there: there === null && "Type the amount, like 640. 0 is an answer.",
				leave: f.leave.trim() && leave === null && "Type the amount, like 300.",
				payIn: payDay && !f.payIn ? "Say yes or no." : null,
			}) ||
			there === null
		)
			return;
		const done = await run(
			() =>
				actions.sayBalance({
					cents: f.below ? -there : there,
					// left empty, what they told and wrote stands for it
					toLeaveCents: leave,
					...(payDay && { payIn: f.payIn === "yes" }),
				}),
			{ success: "Counted from here" },
		);
		if (done) close(false);
	};
	const close = (o: boolean) => {
		onOpenChange(o);
		if (o) return;
		reset();
		setTyped(null);
	};
	const until = view.told.irregular
		? "before the month ends"
		: "before your next pay";
	return (
		<ResponsiveSheet
			open={open}
			dirty={typed !== null}
			onOpenChange={close}
			title="What is on your account"
			description="As your bank shows it right now. What you write later moves it."
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							disabled={busy || !f.there.trim()}
							data-agent-confirm="Says what is on the account"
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
					label="On the account you pay from"
					htmlFor={`${id}-there`}
					error={errors.there}
				>
					<div data-autofocus className="contents">
						<MoneyInput
							id={`${id}-there`}
							large
							value={f.there}
							onChange={(there) => {
								set({ there });
								clear("there");
							}}
							invalid={Boolean(errors.there)}
						/>
					</div>
				</FormField>
				{payDay ? (
					<FormField
						label={`Is the pay of ${formatWeekday(payDay)} in it?`}
						htmlFor={`${id}-pay`}
						error={errors.payIn}
					>
						<Segmented
							name={`${id}-pay`}
							label={`Is the pay of ${formatWeekday(payDay)} in it?`}
							value={f.payIn}
							onChange={(payIn) => {
								set({ payIn });
								clear("payIn");
							}}
							options={[
								{ value: "yes", label: "Yes, it is in it" },
								{ value: "no", label: "Not yet" },
							]}
						/>
					</FormField>
				) : null}
				<FormField
					label={`What must still leave it ${until} (optional)`}
					htmlFor={`${id}-leave`}
					hint={
						now?.toLeaveSaid
							? now.toLeaveFrom
							: now?.toLeaveCents
								? `Left empty, ${money(now.toLeaveCents)}. ${now.toLeaveFrom}`
								: "Rent, bills, a loan. Left empty, what you told and wrote counts."
					}
					error={errors.leave}
				>
					<MoneyInput
						id={`${id}-leave`}
						value={f.leave}
						onChange={(leave) => {
							set({ leave });
							clear("leave");
						}}
						invalid={Boolean(errors.leave)}
					/>
				</FormField>
				<Well className="overflow-hidden p-0">
					<label
						htmlFor={`${id}-below`}
						className="pressable flex min-h-13 cursor-pointer items-center gap-3 px-3 py-2.5"
					>
						<span className="min-w-0 flex-1 text-body leading-snug">
							The account is below zero
						</span>
						<SwitchControl
							id={`${id}-below`}
							checked={f.below}
							onCheckedChange={(below) => set({ below })}
						/>
					</label>
				</Well>
				<HiddenSubmit />
			</form>
		</ResponsiveSheet>
	);
}

/** In place of the figure, until they say it: no other number stands for it. */
export function BalanceCard({ onSay }: { onSay: () => void }) {
	return (
		<Card id="balance" title="What is on your account right now?">
			<div className="flex flex-col items-start gap-4">
				<p className="text-pretty text-body text-muted-foreground">
					What you can spend starts from it, less what must still leave the
					account before your next pay. Nothing is shown until you say it.
				</p>
				<Button size="lg" aria-haspopup="dialog" onClick={onSay}>
					Say what is there
				</Button>
			</div>
		</Card>
	);
}
