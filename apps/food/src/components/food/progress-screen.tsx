// Progress: the last 7 days (averages over complete days only, with how many there were, protein per
// kg, at most two amber signals), kcal or protein per day over 4 weeks against the target of each day,
// the weight (quick entry, weigh-ins, and the trend once there are 5 weigh-ins, over 4 weeks,
// 12 weeks or 1 year, read from the 365 day view; the long range starts at the first weigh-in and is
// "All" when that is younger than a year), and "Is my target right?": an estimate with its ±,
// its limits written under it, and Update target, which opens the targets editor prefilled ("Too
// early to tell" is muted, with nothing to update). The app never changes a target by itself.

import { APP } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Disclosure } from "@lifewright/ui/disclosure";
import { Figure } from "@lifewright/ui/figure";
import { useDesktop } from "@lifewright/ui/hooks";
import { NumberInput } from "@lifewright/ui/number-input";
import { CARD_PAD, MainAside, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { Segmented } from "@lifewright/ui/segmented";
import { StatusDot } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

import { Nums } from "#/components/kit/nums";
import { weightInRange } from "#/food/bounds";
import type { Day, ProgressView } from "#/food/contract";
import {
	MESSAGES,
	NBSP,
	rateWords,
	TARGET_CHECK,
	targetCheckInputs,
	weightRangeLine,
} from "#/food/engine";
import { NOT_COVERED } from "#/food/engine/start";
import { useFormat } from "#/lib/use-format";

import { useFood, useOffline, useWrite } from "./actions";
import { type BarMetric, DayBars, WeightChart } from "./charts";
import {
	rangeView,
	shownRange,
	shownTrend,
	targetGapsLine,
	targetInputsLine,
	todayCounts,
	verdictText,
	type WeightRange,
	weightPoints,
	weightRanges,
} from "./day-bars";
import { weightHint, weightJump } from "./weight-check";
import { WeightHint } from "./weight-hint";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** Progress → Settings: the kcal target the estimate suggests, prefilled in the editor */
		suggestKcal?: number;
	}
}

function Card({
	title,
	action,
	children,
	className,
}: {
	title: string;
	action?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<section
			aria-label={title}
			className={cn(SURFACE, CARD_PAD, "flex flex-col gap-4", className)}
		>
			<div className="flex min-h-6 items-center justify-between gap-3">
				<h2 className="font-semibold text-body tracking-tight">{title}</h2>
				{action}
			</div>
			{children}
		</section>
	);
}

export function ProgressScreen({
	week,
	month,
	year,
	today,
}: {
	week: ProgressView;
	month: ProgressView;
	/** 365 days: the weight over 4 weeks, 12 weeks or 1 year */
	year: ProgressView;
	today: Day;
}) {
	const desktop = useDesktop();
	const { energyUnit } = useFormat();
	const [range, setRange] = useState<WeightRange>("28");
	const [metric, setMetric] = useState<BarMetric>("kcal");
	const logged = month.points.some((p) => p.status !== "empty");
	const counted = todayCounts(month.points.find((p) => p.day === today));
	const main = (
		<>
			<Card
				title="Last 4 weeks"
				action={
					logged ? (
						<Segmented
							name="bars-metric"
							label="Show"
							size="sm"
							value={metric}
							onChange={setMetric}
							className="w-44"
							options={[
								{
									value: "kcal",
									label: energyUnit === "kJ" ? "Energy" : "Calories",
								},
								{ value: "protein", label: "Protein" },
							]}
						/>
					) : undefined
				}
			>
				{logged ? (
					<DayBars
						points={
							// Track only: no target line anywhere
							month.trackOnly
								? month.points.map((p) => ({
										...p,
										targetKcal: null,
										targetProtein: null,
									}))
								: month.points
						}
						today={today}
						todayCounted={counted}
						metric={metric}
					/>
				) : (
					<p className="text-body text-muted-foreground">
						Nothing logged in the last 4 weeks. Days you log show up here, each
						against its target.
					</p>
				)}
			</Card>
			<WeightCard view={year} range={range} onRange={setRange} today={today} />
		</>
	);
	const aside = (
		<>
			<WeekCard view={week} today={today} />
			<TargetCard view={month} />
		</>
	);
	return (
		<>
			<PageHeader title="Progress" />
			{/* phone: the week first, then the charts; desktop: charts left, the week and the check right */}
			{desktop ? (
				<MainAside main={main} aside={aside} />
			) : (
				<div className="flex flex-col gap-4">
					<WeekCard view={week} today={today} />
					{main}
					<TargetCard view={month} />
				</div>
			)}
		</>
	);
}

function WeekCard({ view, today }: { view: ProgressView; today: Day }) {
	const { fmtWeekday, fmtEnergy, energyUnit, fmtInt, fmtGPerKg } = useFormat();
	const { average, completeDays, range } = view;
	return (
		<Card
			title="Last 7 days"
			// offline on a new day, the copy kept on this device runs to an older day: say which
			action={
				range.to !== today ? (
					<span className="text-meta text-muted-foreground">
						Up to {fmtWeekday(range.to)}
					</span>
				) : undefined
			}
		>
			{average.kcal === null ? (
				<p className="text-body text-muted-foreground">
					{MESSAGES.notEnoughDays}
				</p>
			) : (
				<div className="flex flex-wrap items-end gap-x-8 gap-y-3">
					<Figure
						label="Average a day"
						value={fmtEnergy(average.kcal)}
						unit={energyUnit}
					/>
					{average.protein !== null ? (
						<Figure label="Protein" value={fmtInt(average.protein)} unit="g" />
					) : null}
				</div>
			)}
			<ul className="flex flex-col gap-1.5 text-meta">
				<li className="text-muted-foreground">
					{completeDays} of {range.days} days logged
					{average.kcal === null ? "" : " · averages use those days only"}
				</li>
				{view.proteinPerKg !== null ? (
					<li className="text-muted-foreground">
						{fmtGPerKg(view.proteinPerKg).replace("g/", "g protein per ")}
					</li>
				) : null}
				{view.signals.slice(0, 2).map((s) => (
					<li key={s.id} className="flex items-center gap-1.5 text-caution">
						<StatusDot status="watch" />
						{s.message}
					</li>
				))}
			</ul>
		</Card>
	);
}

function WeightCard({
	view,
	range,
	onRange,
	today,
}: {
	view: ProgressView;
	range: WeightRange;
	onRange: (r: WeightRange) => void;
	today: Day;
}) {
	const format = useFormat();
	const { parseDecimal, fmtKg, fmtNumber, fmtWeight, kgFrom, weightUnit } =
		format;
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const [kg, setKg] = useState("");
	/** the field lost focus since the last keystroke: only then does it say why Save is off */
	const [left, setLeft] = useState(false);
	/** the question about a value far from the trend, once asked (Save anyway / Fix) */
	const [jump, setJump] = useState<string | null>(null);
	/** what they typed, in the unit they weigh themselves in */
	const typed = parseDecimal(kg);
	const value = typed === null ? null : kgFrom(typed);
	const valid = value !== null && weightInRange(value);
	const w = view.weight;
	// never a range longer than their weigh-ins; a range no longer offered shows the longest one left
	const ranges = weightRanges(view.points);
	const shown = shownRange(range, ranges);
	const points = weightPoints(view.points, shown);
	const cut = rangeView(view, shown);
	const rangeLine = cut ? weightRangeLine(format, cut) : null;
	const weighedInRange = points.some((p) => p.weightKg !== null);
	const todays = view.points.find((p) => p.day === today)?.weightKg ?? null;
	// a trend needs 5 weigh-ins: one weigh-in alone is never a trend (the engine says so too)
	const trend = shownTrend(w);
	// the 21 day rate in words on every range ("stable", "down 0.3 kg a week"), never "0.0 kg/week"
	const rate = rateWords(format, w.ratePerWeek);
	const save = async (kgValue: number) => {
		const r = await run(() => svc.logWeight({ day: today, kg: kgValue }), {
			success: (x) => `Weight ${fmtKg(x.kg)} saved`,
		});
		if (r) {
			setKg("");
			setJump(null);
		}
	};
	return (
		<Card title="Weight">
			{trend !== null ? (
				<div className="flex flex-col gap-1.5">
					<Figure
						label="Trend"
						value={fmtWeight(trend)}
						unit={weightUnit}
						suffix={
							rangeLine === null && rate !== null
								? `· ${rate}${shown === "28" ? "" : " lately"}`
								: undefined
						}
					/>
					{/* over 12 weeks or the year, the change over the range leads; the 21 day rate is "lately" */}
					{rangeLine !== null ? (
						<p className="text-pretty text-body">{rangeLine}</p>
					) : null}
				</div>
			) : (
				<div className="flex flex-col gap-1.5">
					{w.latestKg !== null ? (
						<Figure
							label="Last weigh-in"
							value={fmtWeight(w.latestKg)}
							unit={weightUnit}
						/>
					) : null}
					<p className="text-meta text-muted-foreground">
						{MESSAGES.fewWeighIns}
					</p>
				</div>
			)}
			{weighedInRange ? (
				<WeightChart points={points} showTrend={trend !== null} />
			) : w.weighIns > 0 ? (
				<p className="text-meta text-muted-foreground">
					No weigh-in in this range.
				</p>
			) : null}
			{w.weighIns > 0 && ranges.length > 1 ? (
				<Segmented
					name="weight-range"
					label="Range"
					size="sm"
					value={shown}
					onChange={onRange}
					options={ranges}
				/>
			) : null}
			<form
				className="flex flex-col gap-3"
				onSubmit={(e) => {
					e.preventDefault();
					// Enter on a value that is not a weight: say why now, as leaving the field would
					if (!valid || value === null) {
						setLeft(true);
						return;
					}
					// a value far from the trend is asked about once (a typo would skew the trend and the target check for weeks)
					const far = weightJump(format, value, w);
					if (far && !jump) {
						setJump(far.message);
						return;
					}
					void save(value);
				}}
			>
				{/* a weight is 5 characters: the field stays narrow on a wide card, Save next to it */}
				<div className="flex items-end gap-2">
					<div className="flex min-w-0 max-w-48 flex-1 flex-col gap-1.5">
						<label htmlFor={`${id}-kg`} className="font-medium text-body">
							{todays !== null ? `Today: ${fmtKg(todays)}` : "Today’s weight"}
						</label>
						<NumberInput
							id={`${id}-kg`}
							value={kg}
							onChange={(v) => {
								setKg(v);
								setLeft(false);
								setJump(null);
							}}
							onBlur={() => setLeft(true)}
							invalid={weightHint(format, typed, left).message}
							unit={weightUnit}
							placeholder={
								w.latestKg !== null
									? fmtWeight(todays ?? w.latestKg)
									: fmtNumber(0, 1)
							}
							aria-describedby={
								jump
									? `${id}-jump`
									: weightHint(format, typed, left).message
										? `${id}-hint`
										: undefined
							}
						/>
					</div>
					{jump ? null : (
						<Button
							type="submit"
							variant="outline"
							size="lg"
							className="h-11"
							disabled={!valid || busy || offline}
						>
							Save
						</Button>
					)}
				</div>
				{/* 684 typed: why Save is off, and the value they likely meant in one tap */}
				<WeightHint
					id={`${id}-hint`}
					value={typed}
					left={left}
					onFix={(v) => {
						setKg(v);
						setLeft(false);
						setJump(null);
					}}
				/>
				{jump ? (
					<div className="flex flex-col gap-2" role="alert">
						<p id={`${id}-jump`} className="text-body">
							{jump}
						</p>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								variant="quiet"
								size="sm"
								className="-ml-2.5 min-h-11 pointer-coarse:-ml-3.5"
								onClick={() => {
									setJump(null);
									const input = document.getElementById(`${id}-kg`);
									if (input instanceof HTMLInputElement) {
										input.focus();
										input.select();
									}
								}}
							>
								Fix
							</Button>
							<Button
								type="submit"
								variant="outline"
								size="lg"
								className="ml-auto h-11"
								disabled={!valid || busy || offline}
							>
								Save anyway
							</Button>
						</div>
					</div>
				) : null}
			</form>
			<p className="text-caption text-muted-foreground">
				In the morning, after the toilet, before eating. One weigh-in alone says
				little: watch the trend.
			</p>
		</Card>
	);
}

function TargetCard({ view }: { view: ProgressView }) {
	const format = useFormat();
	const {
		energyOf,
		energyUnit,
		fmtEnergy,
		fmtGrams,
		fmtInt,
		fmtKcal,
		kgFrom,
		weightUnit,
	} = format;
	// what a unit of body weight counts for in the estimate, in their units, to the nearest hundred
	const perUnit =
		Math.round(energyOf(TARGET_CHECK.kcalPerKg * kgFrom(1)) / 100) * 100;
	const navigate = useNavigate();
	const c = view.targetCheck;
	// "Too early to tell": the estimate stands, its verdict is muted and there is nothing to update
	const muted = c.tone === "muted";
	// what the estimate is made of, so a maintenance far from the target never reads as a contradiction
	const own = targetCheckInputs(view);
	// Track only judges nothing: the estimate and what it rests on, no goal, no verdict
	const inputs = targetInputsLine(
		format,
		own && view.trackOnly ? { ...own, goalRatePerWeek: null } : own,
	);
	const verdict = view.trackOnly ? "" : verdictText(c.message, false);
	const gaps = c.ready ? null : targetGapsLine(own, view.points, c.message);
	return (
		<Card
			title={view.trackOnly ? "Maintenance estimate" : "Is my target right?"}
		>
			{c.ready && c.maintenanceKcal !== null ? (
				<div className="flex flex-col gap-3">
					<Figure
						// Track only: the card's title already says what the figure is
						label={view.trackOnly ? undefined : "Estimated maintenance"}
						value={
							<span className={muted ? "text-muted-foreground" : undefined}>
								~{fmtEnergy(c.maintenanceKcal)}
								<span className="font-medium text-muted-foreground text-title">
									{" "}
									±{NBSP}
									{fmtEnergy(c.uncertaintyKcal)}
								</span>
							</span>
						}
						unit={energyUnit}
					/>
					{verdict ? (
						// the dot sits beside the sentence; the sentence itself stays one flowing text (a flex
						// paragraph would split its number spans into separate columns)
						<div
							className={cn(
								"flex items-baseline gap-1.5 text-body",
								c.tone === "positive" && "text-positive",
								muted && "text-muted-foreground",
							)}
						>
							{c.tone === "positive" ? <StatusDot status="good" /> : null}
							<p className="min-w-0 text-pretty">
								<Nums>{verdict}</Nums>
							</p>
						</div>
					) : null}
					{inputs !== null ? (
						<p
							className={cn(
								"text-pretty text-meta text-muted-foreground",
								verdict && "-mt-2",
							)}
						>
							<Nums>{inputs}</Nums>
						</p>
					) : null}
					<p className="text-pretty text-meta text-muted-foreground">
						{NOT_COVERED}
					</p>
					{!muted &&
					!view.trackOnly &&
					c.suggestedKcal !== null &&
					c.suggestedKcal !== view.targets.kcal ? (
						<Button
							variant="quiet"
							size="sm"
							className="-ml-2.5 min-h-11 self-start pointer-coarse:-ml-3.5"
							onClick={() =>
								void navigate({
									to: "/settings",
									hash: "targets",
									state: {
										from: "Progress",
										suggestKcal: c.suggestedKcal ?? undefined,
									},
								})
							}
						>
							Update target
							<ChevronRightIcon data-icon="inline-end" />
						</Button>
					) : null}
				</div>
			) : (
				// not ready: the engine says the first missing condition, the line under it what there is
				<div className="flex flex-col gap-1.5">
					<p className="text-pretty text-body text-muted-foreground">
						<Nums>{c.message}</Nums>
					</p>
					{gaps !== null ? (
						<p className="text-pretty text-meta text-muted-foreground">
							<Nums>{gaps}</Nums>
						</p>
					) : null}
				</div>
			)}
			<Disclosure label="Limits">
				<ul className="flex list-disc flex-col gap-1.5 pl-4 text-meta text-muted-foreground">
					<li>
						An estimate from your intake and your weight trend over the last 21
						days, never fewer than 14.
					</li>
					<li>
						Forgotten entries and unweighed oil make it read low (a tablespoon
						of oil is about {fmtKcal(120)}).
					</li>
					<li>
						Water shifts (salt, carbs, creatine, a new leg day) blur the first
						two weeks.
					</li>
					<li>
						{fmtInt(perUnit)}
						{NBSP}
						{energyUnit} per {weightUnit} overstates a{" "}
						{weightUnit === "lb" ? "pound" : "kilo"} for a lean person. Two
						weeks with no visible loss are common early in a cut.
					</li>
					<li>
						One change per 14 days at most. {APP.name} suggests, it never
						changes your target.
					</li>
				</ul>
			</Disclosure>
			{/* Track only: no target anywhere, the maintenance estimate stays */}
			{view.targets.kcal !== null && !view.trackOnly ? (
				<p className="amount text-caption text-muted-foreground">
					Current target {fmtEnergy(view.targets.kcal)}
					{NBSP}
					{energyUnit}
					{view.targets.protein !== null
						? ` · ${fmtGrams(view.targets.protein)} protein`
						: ""}
				</p>
			) : null}
		</Card>
	);
}
