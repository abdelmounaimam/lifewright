// Zakat: until the settings are decided with a religious reference (nisab on gold or silver, hawl
// continuity, debts deducted), both readings, without choosing for the person. The card gives one answer as a
// standard figure block (a muted "Zakat due by 20 Mar", the highest reading "£26 at most", then "Based
// on silver prices of 17 Nov") and one row to the settings; both readings, the nisab, the wealth
// counted, the hawl and how it is read open in a sheet.

import { dayIn, daysBetween } from "@lifewright/app/dates";
import { APP, useViewer } from "@lifewright/app/screen";
import { ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { Disclosure } from "@lifewright/ui/disclosure";
import { Figure } from "@lifewright/ui/figure";
import { ButtonLink, Link } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import { cn } from "@lifewright/ui/utils";
import { Line } from "@lifewright/ui/well";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import type { ZakatReading, ZakatView } from "#/finance/contract";
import { figureParts } from "#/lib/amounts";
import { type MoneyFormat } from "#/lib/money";
import { useFormat } from "#/lib/use-format";
import { type ZakatLine, zakatLines } from "#/lib/zakat-lines";

import { Money } from "../ui";

const readingName = (r: ZakatReading, single: boolean) =>
	single ? "Your zakat" : r.basis === "silver" ? "Silver nisab" : "Gold nisab";

const BASIS = { silver: "Silver", gold: "Gold" } as const;

/** A due amount in whole units of the currency, as the card shows it. */
const wholeDue = (r: ZakatReading, unit: number) =>
	Math.round(r.estimatedDueCents / unit) * unit;

/** "20 Mar", with the year only when the date is far. */
const dueDate = (day: string, today: string, f: MoneyFormat) =>
	f.formatDay(day, daysBetween(today, day) > 300);

/**
 * The card's one answer: a label ("Zakat due by 20 Mar"), the highest reading's amount ("£26", with
 * "at most" while both readings stand) and one meta line ("Based on silver prices of 17 Nov"). The other
 * reading and the details are in the sheet.
 */
function answer(zakat: ZakatView, today: string, f: MoneyFormat) {
	const single = zakat.decided && zakat.readings.length === 1;
	const [top] = [...zakat.readings].sort(
		(a, b) => b.estimatedDueCents - a.estimatedDueCents,
	);
	const prices = zakat.pricesAsOf
		? `prices of ${f.formatDay(zakat.pricesAsOf)}`
		: "prices";
	// no reading without a price: say what is missing, never "nothing due"
	if (!top)
		return {
			due: 0,
			label: "Zakat",
			suffix: null,
			none: "Not counted yet",
			meta: zakat.pricesAsOf
				? `Based on ${prices}`
				: "Add the price of gold and silver in Settings",
		};
	const due = wholeDue(top, f.unit);
	const basis = `Based on ${BASIS[top.basis].toLowerCase()} ${prices}`;
	if (due <= 0)
		return {
			due,
			label: "Zakat",
			suffix: null,
			none: "Nothing due",
			meta: `${top.aboveNisab ? "Above nisab, not due yet" : "Below nisab"} · ${basis}`,
		};
	return {
		due,
		label: top.dueDay
			? `Zakat due by ${dueDate(top.dueDay, today, f)}`
			: "Zakat due",
		suffix: single ? null : "at most",
		none: "Nothing due",
		meta: basis,
	};
}

function LineItem({ l }: { l: ZakatLine }) {
	return (
		<li className="flex flex-col gap-1">
			<p className="text-pretty">
				{l.label ? (
					<span className="font-medium text-foreground">
						{l.label}
						{l.text ? ": " : ""}
					</span>
				) : null}
				{l.text}
			</p>
			{l.sub.length ? (
				<ul className="flex flex-col gap-1 pl-4">
					{l.sub.map((x) => (
						<li key={`${x.label}${x.text}`} className="flex gap-2">
							<span
								aria-hidden="true"
								className="mt-[0.6rem] size-1 shrink-0 rounded-full bg-muted-foreground/60"
							/>
							<ul className="min-w-0 flex-1">
								<LineItem l={x} />
							</ul>
						</li>
					))}
				</ul>
			) : null}
		</li>
	);
}

/** The detail behind the rows: each reading's nisab, wealth and hawl, and how it is read. */
function ZakatSheet({
	zakat,
	open,
	onOpenChange,
}: {
	zakat: ZakatView;
	open: boolean;
	onOpenChange: (o: boolean) => void;
}) {
	const { formatDay, percent, whole } = useFormat();
	const single = zakat.decided && zakat.readings.length === 1;
	const { summary, lines } = zakatLines(zakat.message);
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Zakat"
			description={summary}
		>
			<div className="flex flex-col gap-6">
				{zakat.readings.map((r) => (
					<section key={r.basis} className="flex flex-col gap-1">
						<h3 className="font-medium text-meta text-muted-foreground">
							{readingName(r, single)}
						</h3>
						<dl className="flex flex-col divide-y divide-border">
							<Line label={`Estimate (${percent(0.025, 1)})`}>
								{r.estimatedDueCents > 0 ? (
									<Money
										cents={r.estimatedDueCents}
										whole
										className="font-medium"
									/>
								) : (
									"Nothing due"
								)}
							</Line>
							<Line
								label={`Nisab (${r.basis === "silver" ? "595 g" : "85 g"})`}
							>
								<span className="amount">{whole(r.nisabCents)}</span>
							</Line>
							<Line label="Wealth counted">
								<span className="amount">{whole(r.zakatableCents)}</span>
							</Line>
							<Line label="Hawl started">
								{r.hawlStart ? formatDay(r.hawlStart, true) : "Not yet"}
							</Line>
							<Line label="Due">
								{r.dueDay ? formatDay(r.dueDay, true) : "Not yet"}
							</Line>
						</dl>
					</section>
				))}
				<p
					className={cn(
						"text-caption text-muted-foreground",
						zakat.readings.length > 0 && "-mt-3",
					)}
				>
					{zakat.pricesAsOf
						? `Gold and silver prices as of ${formatDay(zakat.pricesAsOf, true)}`
						: zakat.readings.length
							? "Gold and silver prices, no date given"
							: "No price of gold or silver yet: add them in Settings"}
					{zakat.deductedDebtCents ? (
						<>
							{" "}
							· <Money cents={zakat.deductedDebtCents} whole /> of debt deducted
						</>
					) : null}
				</p>
				{lines.length || !zakat.decided ? (
					<Disclosure label="How it is read" className="-mt-2">
						<div className="flex flex-col gap-3 pb-1 text-body leading-relaxed">
							{lines.length ? (
								<ul className="flex flex-col gap-2">
									{lines.map((l) => (
										<LineItem key={`${l.label}${l.text}`} l={l} />
									))}
								</ul>
							) : null}
							{!zakat.decided ? (
								<p className="text-pretty text-muted-foreground">
									The nisab basis, whether the hawl must stay above the nisab
									all year, and whether the debt is deducted give different
									dates. {APP.name} does not choose for you: decide them with
									your reference.
								</p>
							) : null}
						</div>
					</Disclosure>
				) : null}
				<ButtonLink
					to="/settings"
					hash="zakat"
					state={{ from: "Goals" }}
					variant="quiet"
					size="sm"
					className="-ml-2.5 -mt-3 self-start pointer-coarse:-ml-3.5"
				>
					{zakat.decided ? "Zakat settings" : "Choose nisab and hawl"}
					<ChevronRightIcon data-icon="inline-end" />
				</ButtonLink>
			</div>
		</ResponsiveSheet>
	);
}

export function ZakatCard({ zakat }: { zakat: ZakatView }) {
	const [open, setOpen] = useState(false);
	const format = useFormat();
	const a = answer(zakat, dayIn(useViewer().timeZone), format);
	const settings = zakat.decided ? "Zakat settings" : "Choose nisab and hawl";
	return (
		<Card id="zakat" bodyClassName="p-0 sm:p-0">
			{/* the tab (phone) and the answer's own label ("Zakat due by 20 Mar", desktop) say it */}
			<h2 className="sr-only">Zakat</h2>
			<RowList inset={16}>
				<li className="relative">
					{/* the whole answer opens the detail; the button sits under the text (a Figure is a block) */}
					<ButtonBase
						type="button"
						onClick={() => setOpen(true)}
						aria-haspopup="dialog"
						aria-label={`${a.label}: ${a.due > 0 ? `${format.whole(a.due)}${a.suffix ? ` ${a.suffix}` : ""}` : a.none.toLowerCase()}. ${a.meta}. Details`}
						className="pressable absolute inset-0 outline-none hover:bg-muted/40 focus-visible:bg-muted/60"
					/>
					<div className="pointer-events-none relative flex min-h-20 items-center gap-3 py-3 pr-3 pl-4 sm:pr-4">
						{/* the standard figure block: muted label, figure, one meta line */}
						<div className="flex min-w-0 flex-1 flex-col gap-0.5">
							<p className="text-meta text-muted-foreground">{a.label}</p>
							{a.due > 0 ? (
								<Figure
									{...figureParts(format.whole(a.due), format)}
									suffix={a.suffix}
								/>
							) : (
								<p className="font-semibold text-title">{a.none}</p>
							)}
							<p className="text-pretty text-meta text-muted-foreground">
								{a.meta}
							</p>
						</div>
						<ChevronRightIcon
							className="-mr-1 size-4 shrink-0 text-muted-foreground/70"
							aria-hidden="true"
						/>
					</div>
				</li>
				<li>
					<Link
						to="/settings"
						hash="zakat"
						state={{ from: "Goals" }}
						className="pressable flex min-h-14 w-full items-center gap-3 py-2.5 pr-3 pl-4 outline-none hover:bg-muted/40 focus-visible:bg-muted/60 sm:pr-4"
					>
						<span className="min-w-0 flex-1 font-medium text-body">
							{settings}
						</span>
						<ChevronRightIcon
							className="-mr-1 size-4 shrink-0 text-muted-foreground/70"
							aria-hidden="true"
						/>
					</Link>
				</li>
			</RowList>
			<ZakatSheet zakat={zakat} open={open} onOpenChange={setOpen} />
		</Card>
	);
}
