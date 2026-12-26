// The Activity filters: envelope, category, account, period, amount range. Applied together with one
// button; each active filter also shows as a chip that removes it. "To review" is not here: it is the
// chip beside the Filters button (activeFilters still lists it, the screen leaves it out of the count).

import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Segmented } from "@lifewright/ui/segmented";
import { useEffect, useId, useState } from "react";

import type { CategoryCode } from "#/bank/categorize";
import {
	type AccountRow,
	ENVELOPES,
	type EnvelopeId,
	type TransactionQuery,
} from "#/finance/contract";
import { categoryGroups, categoryLabel, envelopeLabel } from "#/lib/categories";
import { addDays, type MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { fieldClass, MoneyInput, NativeSelect } from "../form";
import { FormField, ResponsiveSheet, SheetActions } from "../sheet";

export function activeFilters(
	q: TransactionQuery,
	accounts: AccountRow[],
	{ formatDay, whole }: MoneyFormat,
) {
	const chips: {
		key: string;
		label: string;
		clear: (q: TransactionQuery) => TransactionQuery;
	}[] = [];
	if (q.toReview)
		chips.push({
			key: "toReview",
			label: "To review",
			clear: (x) => ({ ...x, toReview: undefined }),
		});
	if (q.envelope)
		chips.push({
			key: "envelope",
			label: q.envelope === "none" ? "Not spending" : envelopeLabel(q.envelope),
			clear: (x) => ({ ...x, envelope: undefined }),
		});
	if (q.category)
		chips.push({
			key: "category",
			label: categoryLabel(q.category),
			clear: (x) => ({ ...x, category: undefined }),
		});
	if (q.accountId)
		chips.push({
			key: "account",
			label: accounts.find((a) => a.id === q.accountId)?.name ?? "Account",
			clear: (x) => ({ ...x, accountId: undefined }),
		});
	if (q.from || q.to)
		chips.push({
			key: "period",
			label:
				q.from && q.to
					? `${formatDay(q.from)} to ${formatDay(q.to)}`
					: q.from
						? `Since ${formatDay(q.from)}`
						: `Until ${formatDay(q.to ?? "")}`,
			clear: (x) => ({ ...x, from: undefined, to: undefined }),
		});
	if (q.minCents !== undefined || q.maxCents !== undefined)
		chips.push({
			key: "amount",
			label:
				q.minCents !== undefined && q.maxCents !== undefined
					? `${whole(q.minCents)} to ${whole(q.maxCents)}`
					: q.minCents !== undefined
						? `From ${whole(q.minCents)}`
						: `Up to ${whole(q.maxCents ?? 0)}`,
			clear: (x) => ({ ...x, minCents: undefined, maxCents: undefined }),
		});
	return chips;
}

type Period = "all" | "7" | "30" | "90" | "custom";

export function FiltersSheet({
	open,
	onOpenChange,
	query,
	accounts,
	today,
	onApply,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	query: TransactionQuery;
	accounts: AccountRow[];
	today: string;
	onApply: (q: TransactionQuery) => void;
}) {
	const id = useId();
	const format = useFormat();
	const { centsToInput, parseAmount } = format;
	const shown = useShown();
	const [envelope, setEnvelope] = useState<string>("");
	const [category, setCategory] = useState<string>("");
	const [account, setAccount] = useState<string>("");
	const [period, setPeriod] = useState<Period>("all");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [min, setMin] = useState("");
	const [max, setMax] = useState("");

	useEffect(() => {
		if (!open) return;
		setEnvelope(query.envelope ?? "");
		setCategory(query.category ?? "");
		setAccount(query.accountId ?? "");
		setFrom(query.from ?? "");
		setTo(query.to ?? "");
		const preset = (["7", "30", "90"] as const).find(
			(d) => query.from === addDays(today, -Number(d) + 1) && !query.to,
		);
		setPeriod(preset ?? (query.from || query.to ? "custom" : "all"));
		setMin(centsToInput(query.minCents));
		setMax(centsToInput(query.maxCents));
	}, [open, query, today, centsToInput]);

	const apply = () => {
		const range =
			period === "all"
				? {}
				: period === "custom"
					? { from: from || undefined, to: to || undefined }
					: { from: addDays(today, -Number(period) + 1) };
		onApply({
			envelope: (envelope || undefined) as EnvelopeId | "none" | undefined,
			category: (category || undefined) as CategoryCode | undefined,
			accountId: account || undefined,
			...range,
			minCents: parseAmount(min) ?? undefined,
			maxCents: parseAmount(max) ?? undefined,
			// "To review" is the chip beside Filters, not in this sheet: kept as it is
			toReview: query.toReview,
		});
		onOpenChange(false);
	};

	// nothing set, here or on the list: "Clear all" has nothing to clear
	const anySet =
		activeFilters({ ...query, toReview: undefined }, accounts, format).length >
			0 ||
		Boolean(envelope || category || account || min || max) ||
		period !== "all";

	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Filters"
			footer={
				<SheetActions
					secondary={
						<Button
							variant="quiet"
							size="lg"
							className="-ml-3 h-11 px-3"
							disabled={!anySet}
							onClick={() => {
								onApply({ toReview: query.toReview });
								onOpenChange(false);
							}}
						>
							Clear all
						</Button>
					}
					primary={
						<Button size="lg" className="h-11" onClick={apply}>
							Show results
						</Button>
					}
				/>
			}
		>
			<form
				className="flex flex-col gap-5"
				onSubmit={(e) => {
					e.preventDefault();
					apply();
				}}
			>
				{/* four presets fit 360 px in full words; chosen dates are a quiet toggle under them (the
				    track then shows no preset) */}
				<FormField label="Period">
					<div className="flex flex-col items-start gap-1">
						<Segmented
							name={`${id}-period`}
							label="Period"
							className="w-full"
							value={period === "custom" ? null : period}
							onChange={setPeriod}
							options={[
								{ value: "all", label: "All" },
								{ value: "7", label: "7 days" },
								{ value: "30", label: "30 days" },
								{ value: "90", label: "90 days" },
							]}
						/>
						{period === "custom" ? null : (
							<Button
								type="button"
								variant="quiet"
								size="sm"
								className="-ml-2.5 pointer-coarse:-ml-3.5"
								onClick={() => setPeriod("custom")}
							>
								Choose dates
							</Button>
						)}
					</div>
				</FormField>
				{period === "custom" ? (
					<div className="grid grid-cols-2 gap-3">
						<FormField label="From" htmlFor={`${id}-from`}>
							<InputBase
								id={`${id}-from`}
								type="date"
								value={from}
								max={to || today}
								onChange={(e) => setFrom(e.target.value)}
								className={fieldClass}
							/>
						</FormField>
						<FormField label="To" htmlFor={`${id}-to`}>
							<InputBase
								id={`${id}-to`}
								type="date"
								value={to}
								min={from || undefined}
								max={today}
								onChange={(e) => setTo(e.target.value)}
								className={fieldClass}
							/>
						</FormField>
					</div>
				) : null}
				<FormField label="Envelope" htmlFor={`${id}-env`}>
					<NativeSelect
						id={`${id}-env`}
						value={envelope}
						onChange={setEnvelope}
					>
						<option value="">All envelopes</option>
						{ENVELOPES.map((e) => (
							<option key={e.id} value={e.id}>
								{e.label}
							</option>
						))}
						<option value="none">
							Not spending (income, savings, transfers)
						</option>
					</NativeSelect>
				</FormField>
				<FormField label="Category" htmlFor={`${id}-cat`}>
					<NativeSelect
						id={`${id}-cat`}
						value={category}
						onChange={setCategory}
					>
						<option value="">All categories</option>
						{categoryGroups(shown).map((g) => (
							<optgroup key={g.label} label={g.label}>
								{g.codes.map((c) => (
									<option key={c} value={c}>
										{categoryLabel(c)}
									</option>
								))}
							</optgroup>
						))}
					</NativeSelect>
				</FormField>
				{accounts.length > 1 ? (
					<FormField label="Account" htmlFor={`${id}-acc`}>
						<NativeSelect
							id={`${id}-acc`}
							value={account}
							onChange={setAccount}
						>
							<option value="">All accounts</option>
							{accounts.map((a) => (
								<option key={a.id} value={a.id}>
									{a.name}
								</option>
							))}
						</NativeSelect>
					</FormField>
				) : null}
				<div className="grid grid-cols-2 gap-3">
					<FormField label="Amount from" htmlFor={`${id}-min`}>
						<MoneyInput id={`${id}-min`} value={min} onChange={setMin} />
					</FormField>
					<FormField label="Up to" htmlFor={`${id}-max`}>
						<MoneyInput
							id={`${id}-max`}
							value={max}
							onChange={setMax}
							placeholder="Any"
						/>
					</FormField>
				</div>
				<ButtonBase type="submit" hidden />
			</form>
		</ResponsiveSheet>
	);
}
