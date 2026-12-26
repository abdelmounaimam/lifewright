// Zakat settings in three cards (Nisab with the metal prices, Hawl, Debt: the three choices to make with
// the person they ask about religion, a one line hint each, both readings explained behind one "How it
// works"), one form (its save bar is the screen's). Only for someone who follows zakat.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { SettingsCard, useDraft } from "@lifewright/app/settings";
import { ButtonBase } from "@lifewright/ui/button";
import { Disclosure } from "@lifewright/ui/disclosure";
import { fieldClass, FormField } from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { numberChars } from "@lifewright/ui/number-input";
import { Segmented } from "@lifewright/ui/segmented";
import { SwitchControl } from "@lifewright/ui/switch";
import { useEffect, useId, useState } from "react";

import type { Settings } from "#/finance/contract";
import { actions } from "#/lib/actions";
import type { MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

type Tri = "a" | "b" | "undecided";

/** The nisab weights (the same as src/finance/engine/zakat.ts). */
const SILVER_GRAMS = 595;
const GOLD_GRAMS = 85;

/** A threshold at the price being typed ("£922"), left out while there is no price. */
function about(grams: number, perGram: number | null, f: MoneyFormat) {
	return perGram ? f.whole(grams * perGram * f.unit) : null;
}

/** The nisab hint, one line: the two thresholds at today's prices. */
function nisabHint(
	silverPerGram: number | null,
	goldPerGram: number | null,
	f: MoneyFormat,
) {
	const silver = about(SILVER_GRAMS, silverPerGram, f);
	const gold = about(GOLD_GRAMS, goldPerGram, f);
	return silver && gold
		? `Silver ≈ ${silver}, gold ≈ ${gold}.`
		: `Silver ${SILVER_GRAMS} g, gold ${GOLD_GRAMS} g.`;
}

/** The full explanation of the three choices, behind the tab's one "How it works". */
function HowItWorks({
	silverPerGram,
	goldPerGram,
}: {
	silverPerGram: number | null;
	goldPerGram: number | null;
}) {
	const format = useFormat();
	const { loan } = useShown();
	const grams = (g: number, perGram: number | null) => {
		const worth = about(g, perGram, format);
		return worth ? `${g} g, about ${worth}` : `${g} g`;
	};
	const item = (title: string, text: string) => (
		<div className="flex flex-col gap-0.5">
			<dt className="font-medium text-meta">{title}</dt>
			<dd className="text-pretty text-meta text-muted-foreground">{text}</dd>
		</div>
	);
	return (
		<Disclosure label="How it works" className="px-1">
			<dl className="flex flex-col gap-3 pb-1">
				{item(
					"Nisab",
					`Silver (${grams(SILVER_GRAMS, silverPerGram)}) is crossed much sooner than gold (${grams(GOLD_GRAMS, goldPerGram)}): the two give different hawl dates. Until you decide, Goals shows both.`,
				)}
				{item(
					"Hawl",
					"Strict: your wealth stays above the nisab the whole lunar year. Start and end: only the first and the last day count. Left empty, the start date is suggested once you decide.",
				)}
				{loan
					? item(
							"Debt",
							`Deducting what you owe ${loan} lowers your zakatable wealth, so the hawl starts later.`,
						)
					: null}
			</dl>
		</Disclosure>
	);
}

export function ZakatSettingsCard({ settings }: { settings: Settings }) {
	const id = useId();
	const { loan } = useShown();
	const format = useFormat();
	const { symbol, unit, centsToInput, parseAmount } = format;
	const { run, busy } = useWrite();
	const today = dayIn(useViewer().timeZone);
	const z = settings.zakat;
	// a price per gram is kept in whole units, and typed like any amount
	const priceText = (price: number | null) =>
		price === null ? "" : centsToInput(Math.round(price * unit));
	const [nisab, setNisab] = useState<"silver" | "gold" | "undecided">(
		z.nisab ?? "undecided",
	);
	const [continuity, setContinuity] = useState<
		"strict" | "start_end" | "undecided"
	>(z.continuity ?? "undecided");
	const [debts, setDebts] = useState<Tri>(
		z.deductDebts === null ? "undecided" : z.deductDebts ? "a" : "b",
	);
	const [gold, setGold] = useState(priceText(z.goldPerGram));
	const [silver, setSilver] = useState(priceText(z.silverPerGram));
	const [asOf, setAsOf] = useState(z.pricesAsOf ?? "");
	const [hawl, setHawl] = useState(z.hawlStart ?? "");
	const [paid, setPaid] = useState(z.paidThisHawl);
	const [priceError, setPriceError] = useState<{
		gold?: string;
		silver?: string;
	}>({});

	// back to what is saved: when the settings change, and on Discard
	const reset = () => {
		setNisab(z.nisab ?? "undecided");
		setContinuity(z.continuity ?? "undecided");
		setDebts(z.deductDebts === null ? "undecided" : z.deductDebts ? "a" : "b");
		setGold(priceText(z.goldPerGram));
		setSilver(priceText(z.silverPerGram));
		setAsOf(z.pricesAsOf ?? "");
		setHawl(z.hawlStart ?? "");
		setPaid(z.paidThisHawl);
		setPriceError({});
	};
	// oxlint-disable-next-line react-hooks/exhaustive-deps -- only a saved change resets what is being typed
	useEffect(reset, [z]);

	/** null: no price, or not one */
	const num = (s: string) => {
		const cents = parseAmount(s);
		return cents ? cents / unit : null;
	};

	// Save stays off until something differs from what is saved (like the Plan tab)
	const dirty =
		nisab !== (z.nisab ?? "undecided") ||
		continuity !== (z.continuity ?? "undecided") ||
		debts !==
			(z.deductDebts === null ? "undecided" : z.deductDebts ? "a" : "b") ||
		num(gold) !== z.goldPerGram ||
		num(silver) !== z.silverPerGram ||
		asOf !== (z.pricesAsOf ?? "") ||
		hawl !== (z.hawlStart ?? "") ||
		paid !== z.paidThisHawl;

	/** false when a price is wrong (its field says so and gets focus) */
	const save = () => {
		const g = num(gold);
		const s = num(silver);
		const wrong = `A price per gram, like ${centsToInput(Math.round(95.3 * unit))}.`;
		// an empty field is a price not given yet: only a typo is wrong
		const badGold = !g && gold.trim() !== "";
		const badSilver = !s && silver.trim() !== "";
		if (badGold || badSilver) {
			setPriceError({
				gold: badGold ? wrong : undefined,
				silver: badSilver ? wrong : undefined,
			});
			document.getElementById(badGold ? `${id}-gold` : `${id}-silver`)?.focus();
			return false;
		}
		void run(
			() =>
				actions.updateSettings({
					zakat: {
						nisab: nisab === "undecided" ? null : nisab,
						continuity: continuity === "undecided" ? null : continuity,
						deductDebts: debts === "undecided" ? null : debts === "a",
						goldPerGram: g,
						silverPerGram: s,
						// a price typed without its day is today's
						pricesAsOf: asOf || (gold.trim() || silver.trim() ? today : null),
						hawlStart: hawl || null,
						paidThisHawl: paid,
					},
				}),
			{ success: "Zakat settings saved" },
		);
		return true;
	};

	// one save bar for the screen, kept while another tab is open
	useDraft("zakat", {
		tab: "zakat",
		label: "Zakat",
		dirty,
		busy,
		save,
		discard: reset,
	});

	const form = `${id}-form`;
	return (
		// one form across three cards (Nisab | Hawl, Debt on a desktop)
		<form
			id={form}
			className="flex scroll-mt-24 flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8"
			onSubmit={(e) => {
				e.preventDefault();
				save();
			}}
		>
			<div id="zakat" className="flex min-w-0 scroll-mt-24 flex-col gap-4">
				<SettingsCard title="Nisab">
					<div className="flex flex-col gap-4 px-4 pt-2 pb-4">
						<FormField
							label="Basis"
							hint={nisabHint(num(silver), num(gold), format)}
						>
							<Segmented
								name={`${id}-nisab`}
								label="Nisab basis"
								value={nisab}
								onChange={setNisab}
								options={[
									{ value: "silver", label: "Silver" },
									{ value: "gold", label: "Gold" },
									{ value: "undecided", label: "Undecided" },
								]}
							/>
						</FormField>
						<div className="grid grid-cols-2 gap-3">
							<FormField
								label={`Gold, ${symbol} / g`}
								htmlFor={`${id}-gold`}
								error={priceError.gold}
							>
								<InputBase
									id={`${id}-gold`}
									inputMode="decimal"
									value={gold}
									onChange={(e) => {
										setGold(numberChars(e.target.value));
										setPriceError((p) => ({ ...p, gold: undefined }));
									}}
									aria-invalid={priceError.gold ? true : undefined}
									aria-describedby={
										priceError.gold ? `${id}-gold-error` : undefined
									}
									className={`${fieldClass} amount`}
								/>
							</FormField>
							<FormField
								label={`Silver, ${symbol} / g`}
								htmlFor={`${id}-silver`}
								error={priceError.silver}
							>
								<InputBase
									id={`${id}-silver`}
									inputMode="decimal"
									value={silver}
									onChange={(e) => {
										setSilver(numberChars(e.target.value));
										setPriceError((p) => ({ ...p, silver: undefined }));
									}}
									aria-invalid={priceError.silver ? true : undefined}
									aria-describedby={
										priceError.silver ? `${id}-silver-error` : undefined
									}
									className={`${fieldClass} amount`}
								/>
							</FormField>
							<FormField
								label="Prices as of"
								htmlFor={`${id}-asof`}
								className="col-span-2"
							>
								<InputBase
									id={`${id}-asof`}
									type="date"
									value={asOf}
									onChange={(e) => setAsOf(e.target.value)}
									className={fieldClass}
								/>
							</FormField>
						</div>
					</div>
				</SettingsCard>
			</div>
			<div className="flex min-w-0 flex-col gap-4">
				<SettingsCard title="Hawl" inset={16}>
					<div className="flex flex-col gap-4 px-4 pt-2 pb-4">
						<FormField
							label="Continuity"
							hint="Which days of the lunar year count."
						>
							<Segmented
								name={`${id}-cont`}
								label="Hawl continuity"
								value={continuity}
								onChange={setContinuity}
								options={[
									{ value: "strict", label: "Strict" },
									{ value: "start_end", label: "Start & end" },
									{ value: "undecided", label: "Undecided" },
								]}
							/>
						</FormField>
						<FormField
							label="Started on"
							htmlFor={`${id}-hawl`}
							hint="Empty: suggested once you decide."
						>
							<InputBase
								id={`${id}-hawl`}
								type="date"
								value={hawl}
								onChange={(e) => setHawl(e.target.value)}
								className={fieldClass}
							/>
						</FormField>
					</div>
					<label
						htmlFor={`${id}-paid`}
						className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3"
					>
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="text-body">Paid for this hawl</span>
							<span className="text-meta text-muted-foreground">
								No more reminders until the next one
							</span>
						</span>
						<SwitchControl
							id={`${id}-paid`}
							checked={paid}
							onCheckedChange={setPaid}
						/>
					</label>
				</SettingsCard>
				{loan ? (
					<SettingsCard title="Debt">
						<div className="px-4 pt-2 pb-4">
							<FormField
								label={`Deduct what you owe ${loan}`}
								hint="Lowers your zakatable wealth."
							>
								<Segmented
									name={`${id}-debts`}
									label="Deduct debts"
									value={debts}
									onChange={setDebts}
									options={[
										{ value: "a", label: "Deduct" },
										{ value: "b", label: "Don’t" },
										{ value: "undecided", label: "Undecided" },
									]}
								/>
							</FormField>
						</div>
					</SettingsCard>
				) : null}
				<HowItWorks silverPerGram={num(silver)} goldPerGram={num(gold)} />
			</div>
			<ButtonBase type="submit" hidden disabled={!dirty || busy} />
		</form>
	);
}
