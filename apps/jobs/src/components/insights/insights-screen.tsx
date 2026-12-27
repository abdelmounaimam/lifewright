// What the search really gives: how far each application went, which source gave the interviews, the
// rhythm, and what is paid against the floor they set. Everything is counted from the steps they kept.

import { plural } from "@lifewright/app/numbers";
import { Button } from "@lifewright/ui/button";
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
	LabelList,
	XAxis,
} from "@lifewright/ui/chart";
import { EmptyState } from "@lifewright/ui/empty-state";
import { ButtonLink } from "@lifewright/ui/link";
import { Grid, PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { OpenRow, RowsCard, RowTile } from "@lifewright/ui/rows";
import { Segmented } from "@lifewright/ui/segmented";
import { cn } from "@lifewright/ui/utils";
import { ChartNoAxesColumnIcon, MessagesSquareIcon } from "lucide-react";
import { useState } from "react";

import type { Insights, PaidApplication } from "#/jobs/engine/insights";
import { useFormat } from "#/lib/use-format";

import { useApplication } from "../applications/application-sheet";
import { Funnel } from "./funnel";

export function InsightsScreen({ view: v }: { view: Insights }) {
	const application = useApplication();
	const { number } = useFormat();
	return (
		<>
			<PageHeader
				title="Insights"
				description={
					v.sent
						? "Counted from your own steps. An interview that ended in a refusal is still an interview."
						: undefined
				}
			/>
			<PageBody className="gap-4 lg:gap-5">
				{v.sent ? (
					<>
						<section
							aria-label="So far"
							className={cn(
								SURFACE,
								"grid grid-cols-2 overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-border [&>*:nth-child(n+3)]:border-border [&>*:nth-child(n+3)]:border-t sm:[&>*:nth-child(n+3)]:border-t-0 max-sm:[&>*:nth-child(even)]:border-l",
							)}
						>
							<Figure label="Sent" value={number(v.sent)} />
							<Figure label="With an interview" value={number(v.interviews)} />
							<Figure label="Written offers" value={number(v.offers)} />
							{v.answersIn ? (
								<Figure
									label="Usual wait for an answer"
									value={number(v.answersIn.days)}
									unit={v.answersIn.days === 1 ? "day" : "days"}
								/>
							) : (
								<Figure label="Still open" value={number(v.open)} />
							)}
						</section>
						<Card
							title="What became of them"
							description={`After ${v.silenceDays} days, silence counts as an answer.`}
						>
							<Funnel tree={v.tree} />
						</Card>
						<Grid cols={2}>
							<Sources view={v} />
							<Rhythm view={v} />
							<PayCard view={v} onOpen={application.open} />
							<div className="flex min-w-0 flex-col gap-3 sm:gap-4 lg:gap-5">
								<LastInterviews view={v} onOpen={application.open} />
								<Refusals view={v} />
							</div>
						</Grid>
					</>
				) : (
					<EmptyState
						icon={ChartNoAxesColumnIcon}
						title="Nothing sent yet"
						description="Once an application is sent, this says which source gives interviews and where the others stop."
						action={
							<ButtonLink to="/applications" variant="outline">
								See your applications
							</ButtonLink>
						}
					/>
				)}
			</PageBody>
			{application.sheet}
		</>
	);
}

function Figure({
	label,
	value,
	unit,
}: {
	label: string;
	value: string;
	unit?: string;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-1 px-4 py-3.5 sm:px-5 sm:py-4">
			<span className="text-meta text-muted-foreground">{label}</span>
			<span className="whitespace-nowrap">
				<span className="amount font-semibold text-figure">{value}</span>
				{unit ? (
					<span className="text-body text-muted-foreground"> {unit}</span>
				) : null}
			</span>
		</div>
	);
}

function Sources({ view: v }: { view: Insights }) {
	const { percent } = useFormat();
	return (
		<RowsCard
			title="By source"
			description="The part of what you sent that gave an interview"
			inset={16}
		>
			{v.sources.map((s) => (
				<li
					key={s.source ?? ""}
					className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
				>
					<span className="flex min-w-0 flex-col gap-0.5">
						<span className="font-medium text-body">
							{s.source ?? "Not said"}
						</span>
						<span className="text-meta text-muted-foreground">
							{s.sent} sent · {plural(s.interviews, "interview")}
							{s.offers ? ` · ${plural(s.offers, "offer")}` : ""}
						</span>
					</span>
					<span className="amount font-semibold text-title">
						{percent(s.interviews / s.sent)}
					</span>
				</li>
			))}
		</RowsCard>
	);
}

const RHYTHM = {
	sent: { label: "Sent", color: "var(--chart-5)" },
	interviews: { label: "Interviews", color: "var(--chart-1)" },
} satisfies ChartConfig;

function Rhythm({ view: v }: { view: Insights }) {
	const { month, shortDay } = useFormat();
	const [by, setBy] = useState<"weeks" | "months">("months");
	const data = v[by].map((p) => ({
		...p,
		when: by === "months" ? month(p.start) : shortDay(p.start),
	}));
	/** a zero has no label: the empty place says it */
	const some = (n: unknown) => (Number(n) ? String(n) : "");
	return (
		<Card
			title="Rhythm"
			action={
				<Segmented
					label="By"
					size="sm"
					value={by}
					onChange={setBy}
					options={[
						{ value: "months", label: "Months" },
						{ value: "weeks", label: "Weeks" },
					]}
					className="-my-1.5 w-40"
				/>
			}
		>
			<ChartContainer
				config={RHYTHM}
				className="aspect-auto h-56 w-full"
				aria-label={`Sent and interviews by ${by === "months" ? "month" : "week"}: ${data
					.map((d) => `${d.when}, ${d.sent} and ${d.interviews}`)
					.join("; ")}`}
			>
				<BarChart
					data={data}
					margin={{ left: 0, right: 0, top: 16 }}
					barGap={2}
				>
					<CartesianGrid vertical={false} strokeDasharray="3 3" />
					<XAxis
						dataKey="when"
						tickLine={false}
						axisLine={false}
						tickMargin={8}
						interval={by === "weeks" ? 2 : 0}
					/>
					<ChartTooltip
						cursor={{ fill: "var(--muted)" }}
						content={<ChartTooltipContent />}
					/>
					<ChartLegend content={<ChartLegendContent />} />
					{(["sent", "interviews"] as const).map((key) => (
						<Bar
							key={key}
							dataKey={key}
							fill={`var(--color-${key})`}
							radius={3}
							isAnimationActive={false}
						>
							<LabelList
								dataKey={key}
								position="top"
								formatter={some}
								className="fill-muted-foreground tabular-nums"
								fontSize={11}
							/>
						</Bar>
					))}
				</BarChart>
			</ChartContainer>
		</Card>
	);
}

const PAID_SHOWN = 6;

function PayCard({
	view: v,
	onOpen,
}: {
	view: Insights;
	onOpen: (id: string) => void;
}) {
	const { amount } = useFormat();
	const [all, setAll] = useState(false);
	const { known, floor, currency, unknown, otherCurrency, noYear } = v.pay;
	const shown = all ? known : known.slice(0, PAID_SHOWN);
	const ends = known.flatMap((a) =>
		[a.year.min, a.year.max].filter((n) => n !== null),
	);
	if (floor !== null) ends.push(floor);
	const low = Math.min(...ends) * 0.92;
	const high = Math.max(...ends) * 1.02;
	const at = (n: number) => `${((n - low) / (high - low || 1)) * 100}%`;
	const under = known.filter((a) => a.under).length;
	const rest = [
		unknown ? `${unknown} without a pay that was read` : "",
		otherCurrency ? `${otherCurrency} in another currency` : "",
		noYear
			? `${noYear} by the hour or by the day, which no year can be counted from`
			: "",
	].filter(Boolean);
	return (
		<Card
			title="Pay against your floor"
			description={
				floor === null ? (
					<>
						You set no floor.{" "}
						<ButtonLink
							to="/settings"
							variant="link"
							size="sm"
							className="h-auto p-0 pointer-coarse:h-auto pointer-coarse:px-0"
						>
							Set one
						</ButtonLink>
					</>
				) : (
					`The line is ${amount(floor, currency)}. ${
						under
							? `${under} of ${known.length} stop under it.`
							: "None stops under it."
					}`
				)
			}
		>
			{known.length ? (
				<ul className="flex flex-col gap-3.5">
					{shown.map((a) => (
						<PayRow
							key={a.id}
							paid={a}
							at={at}
							floor={floor}
							onOpen={() => onOpen(a.id)}
						/>
					))}
				</ul>
			) : (
				<p className="text-body text-muted-foreground">
					No pay is written for what you sent.
				</p>
			)}
			{known.length > PAID_SHOWN ? (
				<Button
					size="sm"
					variant="quiet"
					className="-ml-2.5 mt-3"
					aria-expanded={all}
					onClick={() => setAll(!all)}
				>
					{all ? "Show fewer" : `${known.length - PAID_SHOWN} more`}
				</Button>
			) : null}
			{known.some((a) => a.year.counted) ? (
				<p className="pt-3 text-meta text-muted-foreground">
					Drawn for a year: 12 months, or 52 weeks of the hours the offer
					writes.
				</p>
			) : null}
			{rest.length ? (
				<p className="pt-3 text-meta text-muted-foreground">
					{rest.join(", ")}.
				</p>
			) : null}
		</Card>
	);
}

function PayRow({
	paid: a,
	at,
	floor,
	onOpen,
}: {
	paid: PaidApplication;
	at: (n: number) => string;
	floor: number | null;
	onOpen: () => void;
}) {
	const { pay } = useFormat();
	const from = a.year.min ?? a.year.max ?? 0;
	const to = a.year.max ?? from;
	return (
		<li className="flex flex-col gap-1.5">
			<div className="flex items-baseline justify-between gap-3">
				<Button
					variant="link"
					size="sm"
					className="h-auto min-w-0 justify-start p-0 text-body text-foreground pointer-coarse:h-auto pointer-coarse:px-0"
					onClick={onOpen}
				>
					<span className="truncate">{a.company}</span>
				</Button>
				<span className="amount shrink-0 text-meta text-muted-foreground">
					{pay(a.pay)}
					{a.under ? (
						<span className="font-medium text-caution"> under</span>
					) : null}
				</span>
			</div>
			<div
				aria-hidden="true"
				className="relative h-2 rounded-full bg-foreground/8"
			>
				<span
					className={cn(
						"absolute inset-y-0 min-w-2 rounded-full",
						a.under ? "bg-caution-dot" : "bg-data",
					)}
					style={{ left: at(from), right: `calc(100% - ${at(to)})` }}
				/>
				{floor === null ? null : (
					<span
						className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
						style={{ left: at(floor) }}
					/>
				)}
			</div>
		</li>
	);
}

function LastInterviews({
	view: v,
	onOpen,
}: {
	view: Insights;
	onOpen: (id: string) => void;
}) {
	const { shortDay } = useFormat();
	if (!v.lastInterviews.length) return null;
	return (
		<RowsCard title="Your last interviews">
			{v.lastInterviews.map((i) => (
				<OpenRow
					key={i.id}
					lead={<RowTile icon={MessagesSquareIcon} />}
					title={i.company}
					detail={
						i.source ? `From: ${i.source}` : "Nobody wrote where it was found"
					}
					end={
						<span className="amount shrink-0 text-meta text-muted-foreground">
							{shortDay(i.day)}
						</span>
					}
					onOpen={() => onOpen(i.id)}
				/>
			))}
		</RowsCard>
	);
}

function Refusals({ view: v }: { view: Insights }) {
	if (!v.refusals.length) return null;
	return (
		<Card title="Why you said no">
			<dl className="flex flex-col gap-2">
				{v.refusals.slice(0, 6).map(({ why, count }) => (
					<div
						key={why}
						className="flex items-baseline justify-between gap-4 text-body"
					>
						<dt className="min-w-0 text-muted-foreground">{why}</dt>
						<dd className="amount">{count}</dd>
					</div>
				))}
			</dl>
		</Card>
	);
}
