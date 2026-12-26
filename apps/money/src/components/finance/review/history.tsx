// The 12 months, looked back on without guilt: net worth against the
// planned trajectory first (dashed, drawn once it has two months, neutral ink even below zero), then the
// savings rate by month in one row under the plan's rate (green for a good month, every other month
// neutral: never amber or red in retrospect, and no count of the months that missed; months without a
// salary and special months folded into captions), and the spending by month (saved, paid back on a loan, spent) in
// a sheet one row away.

import { ButtonBase } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import {
	Bar,
	BarChart,
	CartesianGrid,
	type ChartConfig,
	ChartContainer,
	ChartLegend,
	ChartLegendContent,
	ChartTooltip,
	ChartTooltipContent,
	Line,
	LineChart,
	ReferenceLine,
	XAxis,
	YAxis,
} from "@lifewright/ui/chart";
import { Figure } from "@lifewright/ui/figure";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import type { HistoryPoint } from "#/finance/contract";
import { axisNumber, figureParts } from "#/lib/amounts";
import type { MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

/** A month without a pay: the engine's flag (an older server without it only says so in the label). */
const noSalary = (h: HistoryPoint) => h.noSalary ?? h.label === "No salary";

/** Consecutive months without a salary, as runs: "Nov to Mar" reads once instead of five empty tiles. */
function noSalaryRuns(
	cells: HistoryPoint[],
	formatMonthKey: MoneyFormat["formatMonthKey"],
) {
	const runs: HistoryPoint[][] = [];
	let run: HistoryPoint[] = [];
	for (const h of cells) {
		if (noSalary(h)) run.push(h);
		else if (run.length) {
			runs.push(run);
			run = [];
		}
	}
	if (run.length) runs.push(run);
	return runs.map((r) => {
		const from = formatMonthKey(r[0].month, "short");
		const to = formatMonthKey(r[r.length - 1].month, "short");
		return r.length > 1 ? `${from} to ${to}` : from;
	});
}

/** Special months ("One-off month", the person's own labels), grouped by label: "Aug, Sep: one-off month". */
function labelRuns(
	cells: HistoryPoint[],
	formatMonthKey: MoneyFormat["formatMonthKey"],
) {
	const by = new Map<string, string[]>();
	for (const h of cells) {
		if (!h.label) continue;
		by.set(h.label, [
			...(by.get(h.label) ?? []),
			formatMonthKey(h.month, "short"),
		]);
	}
	return [...by].map(
		([label, months]) =>
			`${months.join(", ")}: ${label.charAt(0).toLowerCase()}${label.slice(1)}`,
	);
}

/** A percent as written ("12%", "−4 %"): the unit one step smaller and muted, with a narrow no-break
 *  space where the locale puts one. */
export function PercentText({ text }: { text: string }) {
	const m = /^(.*?)([\s\u00a0\u202f]*)%$/u.exec(text);
	if (!m) return <>{text}</>;
	return (
		<>
			{m[1]}
			{m[2] ? "\u202f" : null}
			<span className="font-medium text-caption text-muted-foreground">%</span>
		</>
	);
}

/** "12%" from a ratio. */
function Rate({ ratio }: { ratio: number }) {
	const { percent } = useFormat();
	return <PercentText text={percent(ratio)} />;
}

/** A row longer than its card opens on its end: the latest month, never a year ago. */
const showLatest = (el: HTMLElement | null) => {
	if (el) el.scrollLeft = el.scrollWidth;
};

/**
 * The salary months in one row, oldest first: the month, then its savings rate. Only a good month is
 * coloured (positive); every other month and a negative rate stay neutral ink. Up to 7 months fill the
 * width; more scroll sideways, so a short last row never leaves one month alone.
 */
export function MonthGrid({ history }: { history: HistoryPoint[] }) {
	const { formatMonthKey } = useFormat();
	const all = history.slice(-12);
	const cells = all.filter((h) => !noSalary(h));
	const notes = [
		...labelRuns(cells, formatMonthKey),
		...noSalaryRuns(all, formatMonthKey).map((r) => `${r}: no salary`),
	];
	return (
		<div className="flex flex-col gap-2">
			{cells.length ? (
				<ol
					ref={showLatest}
					className="-mx-1 grid grid-flow-col auto-cols-[minmax(2.5rem,1fr)] overflow-x-auto"
					aria-label="Savings rate by month"
				>
					{cells.map((h) => (
						<li
							key={h.month}
							title={h.label ?? undefined}
							className="flex min-w-0 flex-col items-center gap-0.5 px-0.5 py-1.5"
						>
							<span className="text-caption text-muted-foreground">
								{formatMonthKey(h.month, "short")}
							</span>
							<span
								className={cn(
									"amount whitespace-nowrap font-semibold text-meta",
									h.verdict === "good" && "text-positive",
								)}
							>
								{h.incomeCents ? <Rate ratio={h.savingsRate} /> : "—"}
							</span>
							<span className="sr-only">
								{formatMonthKey(h.month)}
								{h.verdict === "good" ? ", good month" : ""}
								{h.label ? `, ${h.label}` : ""}
							</span>
						</li>
					))}
				</ol>
			) : null}
			{notes.length ? (
				<p className="text-meta text-muted-foreground">{notes.join(" · ")}</p>
			) : null}
		</div>
	);
}

/**
 * The month labels of a chart's axis, evenly spaced: every month up to 6, else one every few months
 * counted back from the latest (always labelled), so the gaps between labels are all the same.
 */
function evenTicks(months: string[], max = 6) {
	const n = months.length;
	if (n <= max) return months;
	const step = Math.ceil((n - 1) / (max - 1));
	return months.filter((_, i) => (n - 1 - i) % step === 0);
}

/** A name as a legend or a column writes it: "my sister" → "My sister". */
const heading = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export function FlowChart({ history }: { history: HistoryPoint[] }) {
	const format = useFormat();
	const { formatMonthKey, unit } = format;
	const { loan } = useShown();
	const flowConfig = {
		saved: { label: "Saved", color: "var(--chart-1)" },
		...(loan
			? { loan: { label: heading(loan), color: "var(--chart-3)" } }
			: {}),
		spent: { label: "Spent", color: "var(--chart-5)" },
	} satisfies ChartConfig;
	const data = history.slice(-12).map((h) => ({
		month: formatMonthKey(h.month, "short"),
		// a month that drew on savings shows nothing saved (the stack only builds up)
		saved: Math.max(0, Math.round(h.savedCents / unit)),
		loan: Math.max(0, Math.round(h.debtRepaidCents / unit)),
		spent: Math.max(0, Math.round(h.spentCents / unit)),
	}));
	return (
		<ChartContainer
			config={flowConfig}
			className="aspect-auto h-48 w-full sm:h-56 lg:h-64"
		>
			<BarChart
				data={data}
				margin={{ left: 0, right: 4, top: 8 }}
				accessibilityLayer
			>
				<CartesianGrid vertical={false} strokeDasharray="3 3" />
				<XAxis
					dataKey="month"
					tickLine={false}
					axisLine={false}
					tickMargin={8}
					ticks={evenTicks(data.map((d) => d.month))}
					interval={0}
				/>
				<YAxis
					tickLine={false}
					axisLine={false}
					width={48}
					tickFormatter={(v: number) => axisNumber(v, format)}
				/>
				<ChartTooltip
					cursor={{ fill: "var(--muted)" }}
					content={
						<ChartTooltipContent
							formatter={(v, name) => (
								<TooltipLine
									name={String(name)}
									value={Number(v)}
									config={flowConfig}
								/>
							)}
						/>
					}
				/>
				<ChartLegend content={<ChartLegendContent />} />
				<Bar
					dataKey="saved"
					stackId="a"
					fill="var(--color-saved)"
					radius={[0, 0, 4, 4]}
				/>
				{loan ? (
					<Bar dataKey="loan" stackId="a" fill="var(--color-loan)" />
				) : null}
				<Bar
					dataKey="spent"
					stackId="a"
					fill="var(--color-spent)"
					radius={[4, 4, 0, 0]}
				/>
			</BarChart>
		</ChartContainer>
	);
}

function TooltipLine({
	name,
	value,
	config,
}: {
	name: string;
	value: number;
	config: ChartConfig;
}) {
	const { whole, unit } = useFormat();
	return (
		<div className="flex w-full items-center justify-between gap-4">
			<span className="flex items-center gap-1.5 text-muted-foreground">
				<span
					className="size-2.5 rounded-[2px]"
					style={{ background: `var(--color-${name})` }}
					aria-hidden="true"
				/>
				{config[name]?.label ?? name}
			</span>
			<span className="amount font-medium text-foreground">
				{whole(value * unit)}
			</span>
		</div>
	);
}

const worthConfig = {
	actual: { label: "Net worth", color: "var(--color-data)" },
	planned: { label: "Planned", color: "var(--muted-foreground)" },
} satisfies ChartConfig;

export function NetWorthChart({ history }: { history: HistoryPoint[] }) {
	const format = useFormat();
	const { formatMonthKey, unit } = format;
	const data = history.slice(-12).map((h) => ({
		month: formatMonthKey(h.month, "short"),
		actual: Math.round(h.netWorthCents / unit),
		planned:
			h.plannedNetWorthCents === null
				? null
				: Math.round(h.plannedNetWorthCents / unit),
	}));
	// the planned trajectory needs two planned months to be a line: until then it is not drawn at all
	const plannedLine = data.filter((d) => d.planned !== null).length >= 2;
	return (
		<div className="flex flex-col gap-3">
			<ChartContainer
				config={worthConfig}
				className="aspect-auto h-48 w-full sm:h-52 lg:h-60"
			>
				<LineChart
					data={data}
					margin={{ left: 0, right: 12, top: 8 }}
					accessibilityLayer
				>
					<CartesianGrid vertical={false} strokeDasharray="3 3" />
					<XAxis
						dataKey="month"
						tickLine={false}
						axisLine={false}
						tickMargin={8}
						ticks={evenTicks(data.map((d) => d.month))}
						interval={0}
					/>
					<YAxis
						tickLine={false}
						axisLine={false}
						width={48}
						tickFormatter={(v: number) => axisNumber(v, format)}
					/>
					<ReferenceLine y={0} stroke="var(--border)" strokeWidth={1.5} />
					<ChartTooltip
						content={
							<ChartTooltipContent
								formatter={(v, name) => (
									<TooltipLine
										name={String(name)}
										value={Number(v)}
										config={worthConfig}
									/>
								)}
							/>
						}
					/>
					{plannedLine ? (
						<ChartLegend content={<ChartLegendContent />} />
					) : null}
					<Line
						dataKey="actual"
						type="monotone"
						stroke="var(--color-actual)"
						strokeWidth={2.5}
						dot={{ r: 3, strokeWidth: 0, fill: "var(--color-actual)" }}
						activeDot={{ r: 5 }}
						// drawn at once: the draw animation keeps the first width's dash length, so after a resize
						// (the desktop columns settling) the line stopped short of the last dot
						isAnimationActive={false}
					/>
					{plannedLine ? (
						<Line
							dataKey="planned"
							type="monotone"
							stroke="var(--color-planned)"
							strokeWidth={2}
							strokeDasharray="5 5"
							dot={false}
							activeDot={{ r: 5 }}
							connectNulls
							isAnimationActive={false}
						/>
					) : null}
				</LineChart>
			</ChartContainer>
		</div>
	);
}

/** "Net worth" against the plan: the small muted label, the gap as the headline once the plan is a
 *  line, then the chart. */
function NetWorth({ history }: { history: HistoryPoint[] }) {
	const format = useFormat();
	const last = history[history.length - 1];
	const planned = history
		.slice(-12)
		.filter((h) => h.plannedNetWorthCents !== null).length;
	const gap =
		planned >= 2 && last && last.plannedNetWorthCents !== null
			? last.netWorthCents - last.plannedNetWorthCents
			: null;
	const shown = gap !== null ? Math.abs(gap) : (last?.netWorthCents ?? null);
	const parts =
		shown !== null ? figureParts(format.whole(shown), format) : null;
	return (
		<Card>
			<div className="flex flex-col gap-3">
				{parts ? (
					<Figure
						label="Net worth"
						{...parts}
						suffix={
							gap !== null
								? gap >= 0
									? "ahead of plan"
									: "behind plan"
								: undefined
						}
					/>
				) : (
					<p className="text-meta text-muted-foreground">Net worth</p>
				)}
				<NetWorthChart history={history} />
			</div>
		</Card>
	);
}

/** One amount of the table, whole units; nothing moved reads as a muted dash, not a column of "£0". */
function FlowCell({ cents }: { cents: number }) {
	const { whole, unit } = useFormat();
	const v = Math.max(0, cents);
	return (
		<td className="amount py-2.5 pl-2 text-right">
			{v >= unit / 2 ? (
				whole(v)
			) : (
				<span className="text-muted-foreground">—</span>
			)}
		</td>
	);
}

/** The spending by month, newest first: one row per month, whole units (figures, not payments). */
function FlowTable({ history }: { history: HistoryPoint[] }) {
	const { formatMonthKey } = useFormat();
	const { loan } = useShown();
	const rows = history.slice(-12).reverse();
	return (
		<table className="w-full table-fixed text-body">
			<caption className="sr-only">Spending by month</caption>
			<thead>
				<tr className="text-caption text-muted-foreground">
					<th scope="col" className="w-12 pb-1.5 text-left font-normal">
						Month
					</th>
					<th scope="col" className="pb-1.5 pl-2 text-right font-normal">
						Saved
					</th>
					{loan ? (
						<th
							scope="col"
							className="truncate pb-1.5 pl-2 text-right font-normal"
						>
							{heading(loan)}
						</th>
					) : null}
					<th scope="col" className="pb-1.5 pl-2 text-right font-normal">
						Spent
					</th>
				</tr>
			</thead>
			{/* a table, not a list: its rows ruled edge to edge */}
			<tbody className="divide-y divide-border border-border border-t">
				{rows.map((h) => (
					<tr key={h.month}>
						<th
							scope="row"
							className="py-2.5 text-left font-normal text-muted-foreground"
						>
							{formatMonthKey(h.month, "short")}
						</th>
						<FlowCell cents={h.savedCents} />
						{loan ? <FlowCell cents={h.debtRepaidCents} /> : null}
						<FlowCell cents={h.spentCents} />
					</tr>
				))}
			</tbody>
		</table>
	);
}

/** "Spending by month ›": a row at the foot of the card, the chart and the table in a sheet. */
function SpendingByMonth({ history }: { history: HistoryPoint[] }) {
	const { loan } = useShown();
	const [open, setOpen] = useState(false);
	return (
		<>
			<ButtonBase
				type="button"
				onClick={() => setOpen(true)}
				className="pressable -mx-2 -mb-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 text-left font-medium text-body"
			>
				Spending by month
				<ChevronRightIcon
					className="size-4 shrink-0 text-muted-foreground"
					aria-hidden="true"
				/>
			</ButtonBase>
			<ResponsiveSheet
				open={open}
				onOpenChange={setOpen}
				title="Spending by month"
				description={loan ? `Saved, paid to ${loan}, spent` : "Saved, spent"}
				wide
			>
				<div className="flex flex-col gap-5">
					<FlowChart history={history} />
					<FlowTable history={history} />
				</div>
			</ResponsiveSheet>
		</>
	);
}

export function HistorySection({
	history,
	planRate,
}: {
	history: HistoryPoint[];
	/** the plan's savings rate (the month view's target): a muted line under the title, left out when
	 *  not given */
	planRate?: number | null;
}) {
	const { percent } = useFormat();
	if (!history.length)
		return (
			<Card title="Your last 12 months">
				<p className="py-6 text-center text-body text-muted-foreground">
					The history fills in month after month, from your first closed month.
				</p>
			</Card>
		);
	return (
		<section aria-labelledby="history-title" className="flex flex-col gap-4">
			<h2 id="history-title" className="sr-only">
				Your last 12 months
			</h2>
			<NetWorth history={history} />
			<Card
				title="Savings rate by month"
				description={
					planRate != null && Number.isFinite(planRate) ? (
						<span className="amount">
							plan <PercentText text={percent(planRate)} />
						</span>
					) : undefined
				}
			>
				<div className="flex flex-col gap-3">
					<MonthGrid history={history} />
					<div className="border-border border-t pt-1">
						<SpendingByMonth history={history} />
					</div>
				</div>
			</Card>
		</section>
	);
}
