// The display blocks the coach puts in an answer: lift charts, body weight, sets per muscle,
// workouts and headline numbers. Each one is a snapshot made when the answer was written.

import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import {
	ArrowDownRightIcon,
	ArrowUpRightIcon,
	ChevronRightIcon,
	MinusIcon,
	TrophyIcon,
} from "lucide-react";

import { LineChart } from "#/components/gym/chart";
import { short, withDay } from "#/components/gym/dates";
import { addDays } from "#/gym/logic";
import { fmtNum } from "#/gym/measure";
import { MUSCLE_LABEL, type Muscle } from "#/gym/program";
import type {
	BodyChartBlock,
	LiftChartBlock,
	SessionsBlock,
	StatsBlock,
	VolumeBlock,
} from "#/lib/genui";

export function Card({
	title,
	sub,
	children,
	className,
	label,
}: {
	title: string;
	sub?: string;
	children: React.ReactNode;
	className?: string;
	/** what kind of card this is, for screen readers ("Chart", "Questions") */
	label?: string;
}) {
	return (
		<section
			aria-label={label ? `${label}: ${title}` : title}
			className={cn(
				"fade-in not-prose flex flex-col gap-3 rounded-2xl bg-card p-4 ring-1 ring-border",
				className,
			)}
		>
			<header className="flex flex-col gap-0.5">
				<h3 className="font-semibold text-[15px] leading-snug">{title}</h3>
				{sub ? (
					<p className="text-muted-foreground text-xs leading-snug">{sub}</p>
				) : null}
			</header>
			{children}
		</section>
	);
}

const fmtDate = (d: string, weekday = false) =>
	weekday ? withDay(d) : short(d);

function Change({
	v,
	since,
	neutral = false,
}: {
	v: number | null;
	since?: string;
	/** a lift flat for 3 sessions: the real figure, without the colour of progress */
	neutral?: boolean;
}) {
	if (v == null)
		return (
			<span className="text-muted-foreground text-xs">
				{since ? "one session shown" : "no 4-week trend yet"}
			</span>
		);
	const p = Math.round(v * 1000) / 10;
	const tone = neutral ? "flat" : p > 0 ? "up" : p < 0 ? "down" : "flat";
	const Icon =
		tone === "up"
			? ArrowUpRightIcon
			: tone === "down"
				? ArrowDownRightIcon
				: MinusIcon;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-0.5 font-semibold text-xs tabular-nums",
				tone === "up" && "text-success",
				tone === "down" && "text-warning",
				tone === "flat" && "text-muted-foreground",
			)}
		>
			<Icon className="size-3.5" aria-hidden="true" />
			{p > 0 ? "+" : ""}
			{fmtNum(p)}% {since ? `since ${fmtDate(since)}` : "in 4 weeks"}
		</span>
	);
}

/** How many sessions at the end share the same value. */
function flatFor(points: { v: number }[]) {
	const last = points.at(-1)?.v;
	let n = 0;
	for (let i = points.length - 1; i >= 0 && points[i].v === last; i--) n++;
	return n;
}

const METRIC: Record<LiftChartBlock["metric"], string> = {
	e1rm: "Estimated 1-rep max",
	top_set: "Heaviest set",
	volume: "Volume (weight × reps)",
};

export function LiftChartView({ block }: { block: LiftChartBlock }) {
	const many = block.series.length > 1;
	return (
		<Card
			label="Chart"
			title={many ? block.series.map((s) => s.name).join(", ") : block.title}
			sub={`${METRIC[block.metric]} per session${block.metric === "e1rm" ? ", the app’s estimate (Epley)" : ""}`}
		>
			<div className="flex flex-col divide-y divide-border">
				{block.series.map((s) => (
					<div
						key={s.name}
						className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0"
					>
						{/* one layout for every lift: the name on its own line, then the numbers */}
						{many ? (
							<span className="font-medium text-sm">{s.name}</span>
						) : null}
						<div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
							{s.best != null ? (
								<span className="text-sm tabular-nums">
									Best <span className="font-semibold">{fmtNum(s.best)}</span>{" "}
									{block.unit}
									{s.bodyweight ? (
										<span className="text-muted-foreground text-xs">
											{" "}
											(incl. body weight)
										</span>
									) : null}
								</span>
							) : null}
							<Change
								v={s.change}
								since={s.changeSince}
								neutral={flatFor(s.points) >= 3}
							/>
						</div>
						{!s.stalled && flatFor(s.points) >= 3 ? (
							<p className="rounded-lg bg-muted px-2.5 py-1.5 text-muted-foreground text-xs">
								Flat for the last {flatFor(s.points)} sessions.
							</p>
						) : null}
						{s.stalled ? (
							<p className="rounded-lg bg-warning/10 px-2.5 py-1.5 text-warning text-xs">
								Stalled: the last sessions did not beat the best before them.
							</p>
						) : null}
						<LineChart
							title={`${s.name}, ${METRIC[block.metric].toLowerCase()}`}
							unit={block.unit}
							dots={s.points.length < 16}
							height={many ? 120 : undefined}
							points={s.points.map((p) => ({
								x: p.date,
								y: p.v,
								label: p.label,
							}))}
						/>
						<div className="flex items-center justify-between gap-3 text-xs">
							<span className="text-muted-foreground">
								{s.points.length} session{s.points.length === 1 ? "" : "s"}
								{s.next ? (
									<>
										{" · "}Next:{" "}
										<span className="font-medium text-foreground">
											{s.next}
										</span>
									</>
								) : null}
							</span>
							<Link
								to="/exercise/$name"
								params={{ name: s.name }}
								className="inline-flex min-h-8 shrink-0 items-center gap-0.5 text-link pointer-coarse:min-h-11"
							>
								History
								<ChevronRightIcon className="size-3.5" aria-hidden="true" />
							</Link>
						</div>
					</div>
				))}
			</div>
		</Card>
	);
}

export function BodyChartView({ block }: { block: BodyChartBlock }) {
	const last = block.avg.at(-1);
	return (
		<Card
			label="Chart"
			title={block.title}
			sub="7-day average, with each weigh-in as a dot"
		>
			<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
				{last ? (
					<span className="text-sm">
						Average{" "}
						<span className="font-semibold tabular-nums">
							{fmtNum(last.v)} {block.unit}
						</span>
					</span>
				) : null}
				{block.rate ? (
					<span className="text-sm tabular-nums">
						{block.rate.perWeek > 0 ? "+" : ""}
						{fmtNum(block.rate.perWeek)} {block.unit} a week (
						{block.rate.pctPerWeek > 0 ? "+" : ""}
						{fmtNum(block.rate.pctPerWeek)}%)
					</span>
				) : null}
			</div>
			<LineChart
				title="Body weight, 7-day average"
				unit={block.unit}
				dots={false}
				points={block.avg.map((p) => ({ x: p.date, y: p.v }))}
				raw={block.raw.map((p) => ({ x: p.date, y: p.v }))}
			/>
			<p className="text-muted-foreground text-xs">
				{block.verdict ?? "The weekly rate shows after 8 days of weigh-ins."}
			</p>
		</Card>
	);
}

export function VolumeView({ block }: { block: VolumeBlock }) {
	const week = block.weeks.at(-1);
	if (!week) return null;
	const muscles = (Object.keys(block.planned) as Muscle[]).sort(
		(a, b) => (block.planned[b] ?? 0) - (block.planned[a] ?? 0),
	);
	const many = block.weeks.length > 1;
	return (
		<Card
			label="Chart"
			title={block.title}
			sub={`Hard sets per muscle, ${fmtDate(week.start, true)} to ${fmtDate(addDays(week.start, 6), true)}${block.daysLeft != null ? ` (${block.daysLeft} day${block.daysLeft === 1 ? "" : "s"} left)` : ""}, against the plan${many ? `. Right: weekly average over the last ${block.weeks.length} weeks` : ""}`}
		>
			<table className="w-full text-sm">
				<caption className="sr-only">
					Hard sets done and planned per muscle
				</caption>
				<thead>
					<tr className="text-muted-foreground text-xs">
						<th scope="col" className="pb-1 text-left font-normal">
							Muscle
						</th>
						<th scope="col" className="pb-1 text-left font-normal">
							<span className="sr-only">Progress to the plan</span>
						</th>
						<th scope="col" className="pb-1 text-right font-normal">
							Done
						</th>
						{many ? (
							<th scope="col" className="pb-1 text-right font-normal">
								Avg/wk
							</th>
						) : null}
					</tr>
				</thead>
				<tbody>
					{muscles.map((m) => {
						const done = week.sets[m] ?? 0;
						const plan = block.planned[m] ?? 0;
						const avg =
							block.weeks.reduce((n, w) => n + (w.sets[m] ?? 0), 0) /
							block.weeks.length;
						const met = plan > 0 && done >= plan;
						const due = block.due?.[m] ?? 0;
						const behind = !met && due > 0 && done < due;
						return (
							<tr key={m}>
								<th
									scope="row"
									className={cn(
										"w-24 py-1.5 pr-2 text-left font-normal",
										block.priority?.includes(m) && "font-semibold",
									)}
								>
									{MUSCLE_LABEL[m]}
									{block.priority?.includes(m) ? (
										<span className="sr-only"> (priority)</span>
									) : null}
								</th>
								<td className="py-1.5">
									{/* the same bar as Progress: full width is the plan's target */}
									<div
										className="relative h-2.5 overflow-hidden rounded-full bg-muted"
										aria-hidden="true"
									>
										<div
											className={cn(
												"absolute inset-y-0 left-0 rounded-full",
												met
													? "bg-success-fill"
													: behind
														? "bg-warning"
														: "bg-foreground/35",
											)}
											style={{
												width: `${plan ? Math.min(100, (done / plan) * 100) : 0}%`,
											}}
										/>
										{/* where the plan should be by today, as on Progress */}
										{block.due?.[m] != null && plan && !met ? (
											<div
												className="absolute inset-y-0 w-0.5 bg-foreground/70"
												// inset so a mark at the end of the bar stays visible
												style={{
													left: `calc(${Math.min(100, ((block.due[m] ?? 0) / plan) * 100)}% - 3px)`,
												}}
											/>
										) : null}
									</div>
									<span className="sr-only">
										{plan
											? `${Math.min(100, Math.round((done / plan) * 100))}% of the plan`
											: "no sets planned"}
									</span>
								</td>
								<td className="w-14 py-1.5 pl-2 text-right tabular-nums">
									<span className="font-semibold">{done}</span>
									<span className="text-muted-foreground">/{plan}</span>
									<span className="sr-only">
										{met
											? ", target reached"
											: behind
												? `, behind: ${due} due by today`
												: due > 0
													? `, on pace: ${due} due by today`
													: ""}
									</span>
								</td>
								{many ? (
									<td className="w-14 py-1.5 pl-2 text-right text-muted-foreground text-xs tabular-nums">
										{fmtNum(avg, 1)}
									</td>
								) : null}
							</tr>
						);
					})}
				</tbody>
			</table>
			<p className="text-muted-foreground text-xs">
				A full bar is the plan’s target for the week
				{block.plan ? ` (${block.plan})` : ""}: grey while under it, amber when
				behind the mark, green once reached.
				{block.due && Object.values(block.due).some((v) => (v ?? 0) > 0)
					? " The mark is where the plan should be by now (today counts once trained)."
					: block.due
						? " Nothing is owed yet this week under this plan, so there is no pace mark."
						: ""}
				{block.priority?.length ? " Bold: your priority muscles." : ""}
			</p>
		</Card>
	);
}

export function SessionsView({ block }: { block: SessionsBlock }) {
	return (
		<div className="flex flex-col gap-3">
			{block.sessions.map((s) => (
				<Card
					key={s.id}
					label="Workout"
					title={`${s.day} · ${fmtDate(s.date, true)}`}
					sub={
						[
							s.minutes ? `${s.minutes} min` : null,
							s.deload ? "Deload week" : null,
						]
							.filter(Boolean)
							.join(" · ") || undefined
					}
				>
					<ul className="flex flex-col divide-y divide-border">
						{s.entries.map((e) => (
							<li
								key={e.name}
								className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0"
							>
								<span className="flex items-center gap-2 font-medium text-sm">
									{e.name}
									{e.pr ? (
										<span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-1.5 py-0.5 font-semibold text-[11px] text-success">
											<TrophyIcon className="size-3" aria-hidden="true" />
											Record
										</span>
									) : null}
								</span>
								<span className="flex flex-wrap gap-x-1.5 text-muted-foreground text-sm tabular-nums">
									{e.sets.map((x, k) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: sets have no id and never reorder
										<span key={`${k}:${x}`}>
											{x}
											{e.above?.includes(k) ? (
												<span className="ml-1 rounded-full bg-success/10 px-1.5 py-0.5 font-semibold text-[10px] text-success">
													above range
												</span>
											) : null}
											{k < e.sets.length - 1 ? " ·" : ""}
										</span>
									))}
								</span>
								{e.note ? (
									<span className="text-muted-foreground text-xs italic">
										“{e.note}”
									</span>
								) : null}
							</li>
						))}
					</ul>
					{s.skipped?.length ? (
						<p className="rounded-lg bg-warning/10 px-2.5 py-1.5 text-warning text-xs">
							Skipped from the plan: {s.skipped.join(", ")}
						</p>
					) : null}
					<p className="text-muted-foreground text-xs">
						@ = reps in reserve (0: to failure).
					</p>
					<Link
						to="/workout/$id"
						params={{ id: s.id }}
						className="inline-flex min-h-8 items-center gap-0.5 self-start text-link text-xs pointer-coarse:min-h-11"
					>
						Open this workout
						<ChevronRightIcon className="size-3.5" aria-hidden="true" />
					</Link>
				</Card>
			))}
		</div>
	);
}

export function StatsView({ block }: { block: StatsBlock }) {
	return (
		<Card label="Summary" title={block.title}>
			<dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
				{block.tiles.map((t) => (
					<div
						key={t.label}
						className="flex flex-col gap-0.5 rounded-xl bg-muted/60 px-3 py-2.5"
					>
						<dt className="text-muted-foreground text-xs">{t.label}</dt>
						<dd
							className={cn(
								"font-semibold text-lg tabular-nums leading-tight",
								t.tone === "up" && "text-success",
								t.tone === "down" && "text-warning",
							)}
						>
							{t.value}
						</dd>
						{t.sub ? (
							<dd className="truncate text-muted-foreground text-xs">
								{t.sub}
							</dd>
						) : null}
					</div>
				))}
			</dl>
		</Card>
	);
}
