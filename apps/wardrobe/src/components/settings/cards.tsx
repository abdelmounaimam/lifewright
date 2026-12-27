// The cards of Settings that belong to this app: what clothes are looked at and for what, the budget of the list, the
// pictures and what they may cost, the stylist. A choice saves at once with its Undo; what is typed waits for the
// screen's save bar.

import { parseNumber } from "@lifewright/app/numbers";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { SettingsCard, SettingsRow, useDraft } from "@lifewright/app/settings";
import {
	areaClass,
	fieldClass,
	FormField,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { Link } from "@lifewright/ui/link";
import { NumberInput } from "@lifewright/ui/number-input";
import { Segmented } from "@lifewright/ui/segmented";
import { TextareaBase } from "@lifewright/ui/textarea";
import {
	ArrowRightIcon,
	ImageIcon,
	RulerIcon,
	SparklesIcon,
	UsersRoundIcon,
	WalletIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { KeyHowTo } from "#/components/key-how-to";
import { changed, linesOf, NOT_SAID } from "#/lib/answers";
import type { Choices, ChoicesChange } from "#/lib/contract";
import { useHome, useMoney } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { useStylist } from "#/lib/stylist";
import { changeChoices } from "#/profile/profile.functions";

const SIDES = [
	{ value: "women", label: "Women’s" },
	{ value: "men", label: "Men’s" },
	{ value: "both", label: "Both" },
] as const;

/** Saves choices, and puts back what they were. */
function useChoices() {
	const choices = useHome().choices;
	const { run, busy } = useWrite();
	const save = (change: ChoicesChange, success: string) => {
		const before = Object.fromEntries(
			Object.keys(change).map((k) => [k, choices[k as keyof Choices]]),
		) as ChoicesChange;
		void run(() => changeChoices({ data: change }), {
			success,
			undo: () => changeChoices({ data: before }),
			undone: "As it was before",
		});
	};
	return { choices, save, busy };
}

/** A form's text, taken again from what is stored when that changes (saved, undone, another device). */
function useForm<T extends Record<string, string>>(stored: T) {
	const [form, setForm] = useState(stored);
	const key = JSON.stringify(stored);
	useEffect(() => {
		setForm(JSON.parse(key) as T);
	}, [key]);
	return {
		form,
		set: (change: Partial<T>) => setForm((f) => ({ ...f, ...change })),
		dirty: JSON.stringify(form) !== key,
		reset: () => setForm(stored),
	};
}

/** At the end of a label, while nobody said it: an empty field alone would read as "nothing". */
const unsaid = (value: unknown) =>
	value === null && (
		<span className="text-meta text-muted-foreground">{NOT_SAID}</span>
	);

export function TasteCard() {
	const { choices, save, busy } = useChoices();
	const { form, set, dirty, reset } = useForm({
		occasions: choices.occasions?.join("\n") ?? "",
		refuses: choices.refuses?.join("\n") ?? "",
		follows: choices.follows ?? "",
	});
	useDraft("taste", {
		tab: "wardrobe",
		label: "What you dress for",
		dirty,
		busy,
		save: () => {
			save(
				changed(
					{
						occasions: linesOf(form.occasions),
						refuses: linesOf(form.refuses),
						follows: form.follows.trim() || null,
					},
					choices,
				),
				"Saved",
			);
			return true;
		},
		discard: reset,
	});
	return (
		<SettingsCard title="What you dress for">
			<div className="flex flex-col gap-5 px-4 pt-3 pb-5">
				<div className="flex flex-col gap-2">
					<div className="flex items-baseline justify-between gap-3">
						<p className="text-meta text-muted-foreground">
							The clothes you look at
						</p>
						{unsaid(choices.side)}
					</div>
					<Segmented
						label="The clothes you look at"
						value={choices.side}
						options={SIDES}
						onChange={(side) => save({ side }, "Saved")}
					/>
				</div>
				<FormField
					htmlFor="occasions"
					label="Occasions"
					aside={unsaid(choices.occasions)}
					hint="One a line. The looks proposed are for these days."
				>
					<TextareaBase
						id="occasions"
						className={areaClass}
						value={form.occasions}
						placeholder={"Work\nA dinner\nA wedding in June"}
						onChange={(e) => set({ occasions: e.target.value })}
					/>
				</FormField>
				<FormField
					htmlFor="refuses"
					label="What you refuse to wear"
					aside={unsaid(choices.refuses)}
					hint="One a line: a colour, a cut, a material. It is never proposed."
				>
					<TextareaBase
						id="refuses"
						className={areaClass}
						value={form.refuses}
						onChange={(e) => set({ refuses: e.target.value })}
					/>
				</FormField>
				<FormField
					htmlFor="follows"
					label="Someone you follow for clothes"
					aside={unsaid(choices.follows)}
					hint="Your assistant can put in the app what they really said. The stylist then quotes them, with the link."
				>
					<InputBase
						id="follows"
						className={fieldClass}
						autoComplete="off"
						maxLength={200}
						value={form.follows}
						onChange={(e) => set({ follows: e.target.value })}
					/>
				</FormField>
			</div>
		</SettingsCard>
	);
}

export function BudgetCard() {
	const { choices, save, busy } = useChoices();
	const { locale, currency } = useViewer();
	const shown = (n: number | null) =>
		n === null
			? ""
			: n.toLocaleString(locale, {
					maximumFractionDigits: 2,
					useGrouping: false,
				});
	const { form, set, dirty, reset } = useForm({
		budget: shown(choices.budget),
		by: choices.budgetBy ?? "",
	});
	const { formRef, errors, check } = useFieldErrors<"budget">();
	useDraft("budget", {
		tab: "wardrobe",
		label: "Budget",
		dirty,
		busy,
		save: () => {
			const typed = form.budget.trim();
			const budget = typed ? parseNumber(typed, { locale }) : null;
			if (
				!check({
					budget:
						typed !== "" &&
						(budget === null || budget > 1_000_000) &&
						"Enter an amount, or leave it empty.",
				})
			)
				return false;
			save(
				{ budget, budgetBy: budget === null ? null : form.by || null },
				budget === null ? "No budget any more" : "Budget saved",
			);
			return true;
		},
		discard: reset,
	});
	return (
		<SettingsCard
			title="Budget"
			description="Your list to buy is held against it. Without one, the list only adds up."
		>
			<form
				ref={formRef}
				onSubmit={(e) => e.preventDefault()}
				className="grid grid-cols-1 gap-4 px-4 pt-3 pb-5 @sm:grid-cols-2"
			>
				<FormField
					htmlFor="budget"
					label="For clothes, in all"
					aside={unsaid(choices.budget)}
					error={errors.budget}
				>
					<NumberInput
						id="budget"
						unit={currency}
						value={form.budget}
						invalid={Boolean(errors.budget)}
						placeholder=""
						onChange={(budget) => set({ budget })}
					/>
				</FormField>
				<FormField
					htmlFor="budget-by"
					label="By when"
					aside={unsaid(choices.budgetBy)}
				>
					<InputBase
						id="budget-by"
						type="date"
						className={fieldClass}
						value={form.by}
						disabled={!form.budget.trim()}
						onChange={(e) => set({ by: e.target.value })}
					/>
				</FormField>
			</form>
		</SettingsCard>
	);
}

/** Where the rest is changed: the sizes and photos on their page, the people under Friends. */
export function ElsewhereCard() {
	return (
		<SettingsCard title="Elsewhere">
			<SettingsRow
				icon={RulerIcon}
				label="Photos, shape and sizes"
				detail="Your profile, and where your photos are removed"
				control={<Open to="/profile" what="your profile" />}
			/>
			<SettingsRow
				icon={UsersRoundIcon}
				label="Who dresses whom"
				detail="Between people of this copy: one asks, the other says yes"
				control={<Open to="/friends/stylists" what="who dresses whom" />}
			/>
		</SettingsCard>
	);
}
const Open = ({
	to,
	what,
}: {
	to: "/profile" | "/friends/stylists";
	what: string;
}) => (
	<Link
		to={to}
		aria-label={`Open ${what}`}
		className="-mr-2 flex size-11 items-center justify-center text-muted-foreground hover:text-foreground"
	>
		<ArrowRightIcon className="size-4" />
	</Link>
);

export function PicturesCard() {
	const { choices, save, busy } = useChoices();
	const money = useMoney();
	const { usd, usdLeft } = useFormat();
	const { locale } = useViewer();
	const { form, set, dirty, reset } = useForm({
		limit:
			choices.monthlyLimitUsd?.toLocaleString(locale, {
				maximumFractionDigits: 2,
				useGrouping: false,
			}) ?? "",
		street: choices.street,
	});
	const { formRef, errors, check } = useFieldErrors<"limit">();
	useDraft("pictures", {
		tab: "pictures",
		label: "Pictures",
		dirty,
		busy,
		save: () => {
			const typed = form.limit.trim();
			const limit = typed ? parseNumber(typed, { locale }) : null;
			if (
				!check({
					limit:
						typed !== "" &&
						(limit === null || limit > 1000) &&
						"Enter an amount from 0 to 1000 dollars, or leave it empty.",
				})
			)
				return false;
			save(
				changed(
					{ monthlyLimitUsd: limit, street: form.street.trim() },
					choices,
				),
				"Saved",
			);
			return true;
		},
		discard: reset,
	});
	return (
		<SettingsCard title="Pictures">
			<SettingsRow
				icon={ImageIcon}
				label={
					money.mock
						? "Drawn by the app"
						: money.on
							? "On your own key"
							: "No key yet"
				}
				detail={
					money.mock
						? "For trying the screens: nobody is billed"
						: money.on
							? `A draft ${usd(money.priceUsd.low)}, a picture ${usd(money.priceUsd.medium)}, a fine one ${usd(money.priceUsd.high)}`
							: "Outfits are laid flat, and everything else works"
				}
			/>
			<SettingsRow
				icon={WalletIcon}
				label={`${usd(money.spentUsd)} this month`}
				detail={
					money.waitingUsd > 0
						? `and ${usd(money.waitingUsd)} for pictures being made`
						: money.leftUsd === null
							? "No limit said yet"
							: `${usdLeft(money.leftUsd)} left`
				}
			/>
			<form
				ref={formRef}
				onSubmit={(e) => e.preventDefault()}
				className="flex flex-col gap-5 px-4 py-4"
			>
				<FormField
					htmlFor="limit"
					label="At most a month"
					aside={unsaid(choices.monthlyLimitUsd)}
					hint={`In dollars, the currency of the bill. ${choices.monthlyLimitUsd === null ? "It is asked before the first picture, and nothing is paid until then." : "At the limit, no picture is made until the next month. 0 stops them."}`}
					error={errors.limit}
				>
					<NumberInput
						id="limit"
						unit="$"
						unitFirst
						value={form.limit}
						placeholder=""
						invalid={Boolean(errors.limit)}
						onChange={(limit) => set({ limit })}
					/>
				</FormField>
				<FormField
					htmlFor="street"
					label="The street behind you"
					hint="For the outfits shown outside, in your words. Empty: a quiet street."
				>
					<InputBase
						id="street"
						className={fieldClass}
						autoComplete="off"
						maxLength={200}
						value={form.street}
						placeholder="A quiet street"
						onChange={(e) => set({ street: e.target.value })}
					/>
				</FormField>
			</form>
		</SettingsCard>
	);
}

/** How to add the key that is missing; nothing once both are there. */
export function KeysCard({ need }: { need: "pictures" | "stylist" }) {
	const { on } = useStylist();
	const money = useMoney();
	if (need === "pictures" ? money.on : on) return null;
	return (
		<SettingsCard
			label={
				need === "pictures" ? "A key for pictures" : "A key for the stylist"
			}
		>
			<div className="p-4 text-body">
				<KeyHowTo need={need} />
			</div>
		</SettingsCard>
	);
}

export function StylistCard() {
	const { on, fake } = useStylist();
	return (
		<SettingsCard title="Stylist">
			<SettingsRow
				icon={SparklesIcon}
				label={
					fake ? "Answers by a script" : on ? "On your own key" : "No key yet"
				}
				detail={
					fake
						? "For trying the screens: nobody is billed"
						: on
							? "It stops by itself at its limit of the day. It never makes a picture: only your tap does"
							: "Your assistant does the same, connected to the same rack"
				}
			/>
		</SettingsCard>
	);
}
