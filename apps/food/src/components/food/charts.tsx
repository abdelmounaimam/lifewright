// The two charts of Progress, in plain SVG measured to their box (crisp at any width, no library):
//   DayBars: kcal or protein per day over the range, with the target of each day as a dashed step
//   line. A complete day is data ink; a partly logged day is lighter; today is outlined (it is still
//   going and does not count yet; once it counts, with DayView's rule, it is a logged day); a day not
//   logged is a small dot on the baseline (unknown, not zero). Each start of a week is labelled under the
//   bars. Tap a day (or ←/→, Space on its one tab stop) for its figures and "Open day ›"; Enter on a
//   bar opens that day. The picked bar takes the accent (it is the active one), the others stay ink.
//   WeightChart: the weigh-ins as dots, the trend as a line (only once there is a trend), a few dates
//   under it.
// Colour: data ink only (never red for eating more); the accent stays for what can be tapped.

import { useViewer } from "@lifewright/app/screen";
import { ButtonBase } from "@lifewright/ui/button";
import { ButtonLink } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { DayPoint } from "#/food/contract";
import { NBSP } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import {
	type BarMetric,
	barKind,
	barValue,
	dateTicks,
	legendTarget,
	stepBar,
} from "./day-bars";

export type { BarMetric };

function useWidth<T extends HTMLElement>() {
	const ref = useRef<T>(null);
	const [w, setW] = useState(0);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const ro = new ResizeObserver(() => setW(el.clientWidth));
		ro.observe(el);
		setW(el.clientWidth);
		return () => ro.disconnect();
	}, []);
	return [ref, w] as const;
}

const utc = (day: string) => new Date(`${day}T12:00:00Z`);

const FLOOR: Record<BarMetric, number> = { kcal: 1000, protein: 60 };
const AXIS = 20; // the date labels under the bars

export function DayBars({
	points,
	today,
	todayCounted = false,
	metric = "kcal",
	height = 148,
}: {
	points: DayPoint[];
	today: string;
	/** today counts in averages (DayView.countsInAverages): drawn as a logged day */
	todayCounted?: boolean;
	metric?: BarMetric;
	height?: number;
}) {
	const { energyUnit, fmtDay, fmtGrams, fmtKcal, fmtWeekday } = useFormat();
	const { weekStartsOn } = useViewer();
	const [box, w] = useWidth<HTMLDivElement>();
	const navigate = useNavigate();
	const [sel, setSel] = useState<number | null>(null);
	const openDay = (day: string) =>
		void navigate({
			to: "/",
			search: day === today ? {} : { day },
			state: { from: "Progress" },
		});
	const taps = useRef<(HTMLButtonElement | null)[]>([]);
	const n = points.length;
	// the last day that can be picked (today, or the range's end in the past)
	let last = n - 1;
	while (last >= 0 && points[last].day > today) last--;
	// one tab stop: the selected bar, else the last one; ←/→ move the selection
	const stop = sel ?? last;
	const vals = points.map((p) => barValue(p, metric));
	const max =
		Math.max(
			FLOOR[metric],
			...vals.map((v) => v.value),
			...vals.map((v) => v.target ?? 0),
		) * 1.08;
	const y = (v: number) => height - (v / max) * height;
	const slot = n ? w / n : 0;
	const gap = Math.min(4, slot * 0.25);
	const bw = Math.max(1, slot - gap);
	const r = Math.min(3, bw / 2);
	const picked = sel !== null ? points[sel] : null;
	const pickedVal = sel !== null ? vals[sel] : null;
	// the latest target, dated when it changed inside the window
	const legend = legendTarget(points, metric);
	const word =
		metric === "protein"
			? "Protein"
			: energyUnit === "kJ"
				? "Energy"
				: "Calories";
	const say = (v: number) =>
		metric === "kcal" ? fmtKcal(v) : fmtGrams(v, { precise: false });
	return (
		<div className="flex flex-col gap-2">
			<div
				ref={box}
				className="relative w-full"
				style={{ height: height + AXIS }}
			>
				{w > 0 ? (
					<svg
						width={w}
						height={height + AXIS}
						className="absolute inset-0 text-foreground"
						role="img"
						aria-label={`${word} per day over ${n} days`}
					>
						{/* the baseline */}
						<line
							x1={0}
							x2={w}
							y1={height + 0.5}
							y2={height + 0.5}
							stroke="currentColor"
							strokeOpacity="0.12"
						/>
						{points.map((p, i) => {
							const x = i * slot + gap / 2;
							const kind = barKind(p, today, todayCounted);
							const v = vals[i].value;
							if (kind === "future") return null;
							if (kind === "missing" || (kind === "today" && v === 0))
								// unknown, not zero: a small dot on the baseline (never a bar, never a line)
								return (
									<rect
										key={p.day}
										x={x + bw / 2 - Math.min(3, bw) / 2}
										y={height - 4}
										width={Math.min(3, bw)}
										height={3}
										rx={1.5}
										className={cn(
											sel === i
												? "fill-primary"
												: cn(
														"fill-current",
														kind === "today" ? "opacity-60" : "opacity-25",
													),
										)}
									/>
								);
							const h = Math.max(2, height - y(v));
							if (kind === "today")
								return (
									<rect
										key={p.day}
										x={x + 0.75}
										y={height - h + 0.75}
										width={Math.max(0.5, bw - 1.5)}
										height={Math.max(0.5, h - 0.75)}
										rx={r}
										className={
											sel === i
												? "fill-primary/30 stroke-primary"
												: "fill-current/10 stroke-current/70"
										}
										strokeWidth="1.5"
									/>
								);
							return (
								<rect
									key={p.day}
									x={x}
									y={height - h}
									width={bw}
									height={h}
									rx={r}
									className={
										sel === i
											? kind === "complete"
												? "fill-primary"
												: "fill-primary/45"
											: cn(
													"fill-current",
													kind === "complete" ? "opacity-60" : "opacity-25",
												)
									}
								/>
							);
						})}
						{/* the target of each day: a step line */}
						{vals.map((v, i) => {
							if (v.target === null) return null;
							const ty = Math.round(y(v.target)) + 0.5;
							return (
								<line
									key={`t${points[i].day}`}
									x1={i * slot}
									x2={(i + 1) * slot}
									y1={ty}
									y2={ty}
									stroke="currentColor"
									strokeOpacity="0.55"
									strokeWidth="1.5"
									strokeDasharray="3 3"
								/>
							);
						})}
						{/* the date each week starts on, with a short tick */}
						{points.map((p, i) =>
							utc(p.day).getUTCDay() === weekStartsOn ? (
								<g key={`m${p.day}`} className="text-muted-foreground">
									<line
										x1={i * slot + slot / 2}
										x2={i * slot + slot / 2}
										y1={height + 1}
										y2={height + 5}
										stroke="currentColor"
										strokeOpacity="0.5"
									/>
									<text
										x={Math.min(i * slot, w - 40)}
										y={height + AXIS - 3}
										fill="currentColor"
										className="amount text-caption"
									>
										{fmtDay(p.day)}
									</text>
								</g>
							) : null,
						)}
					</svg>
				) : null}
				{/* tap targets over the bars: one tab stop, arrows move the selection */}
				<fieldset
					aria-label={`${word} per day, arrow keys move between days, Enter opens one`}
					className="absolute inset-x-0 top-0 m-0 flex min-w-0 border-0 p-0"
					style={{ height }}
					onKeyDown={(e) => {
						if (e.key === "Escape" && sel !== null) {
							setSel(null);
							return;
						}
						// the focused bar: Enter opens its day, Space selects it (never unselects: a tap
						// toggles, a key picks), the arrows step from it
						const at = taps.current.indexOf(e.target as HTMLButtonElement);
						const focused = at >= 0 && points[at].day <= today ? at : null;
						if (e.key === "Enter" || e.key === " ") {
							if (focused === null) return;
							e.preventDefault();
							if (e.key === "Enter") openDay(points[focused].day);
							else setSel(focused);
							return;
						}
						const to = stepBar(e.key, focused ?? stop, last);
						if (to === null) return;
						e.preventDefault();
						setSel(to);
						taps.current[to]?.focus();
					}}
				>
					{points.map((p, i) => (
						<ButtonBase
							key={p.day}
							ref={(el) => {
								taps.current[i] = el;
							}}
							type="button"
							tabIndex={i === stop ? 0 : -1}
							disabled={p.day > today}
							aria-label={`${fmtWeekday(p.day)}: ${p.status === "empty" && vals[i].value === 0 ? "not logged" : say(vals[i].value)}${vals[i].target !== null ? `, target ${say(vals[i].target as number)}` : ""}`}
							aria-pressed={sel === i}
							onClick={() => setSel(sel === i ? null : i)}
							className="h-full flex-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
						/>
					))}
				</fieldset>
			</div>
			<div className="flex min-h-11 items-start justify-between gap-2">
				<p
					className="amount min-w-0 whitespace-normal pt-0.5 text-meta text-muted-foreground"
					aria-live="polite"
				>
					{picked && pickedVal ? (
						<>
							<span className="font-medium text-foreground">
								{picked.day === today ? "Today" : fmtWeekday(picked.day)}
							</span>
							{" · "}
							{picked.status === "empty" && pickedVal.value === 0
								? "Not logged"
								: `${say(pickedVal.value)}${
										picked.day === today
											? todayCounted
												? ""
												: " (not counted yet)"
											: picked.status === "partial"
												? " (partly logged)"
												: ""
									}`}
							{pickedVal.target !== null
								? ` · target${NBSP}${say(pickedVal.target)}`
								: ""}
						</>
					) : (
						<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
							<span className="inline-flex items-center gap-1.5">
								<Swatch className="bg-foreground/60" />
								Logged
							</span>
							<span className="inline-flex items-center gap-1.5">
								<Swatch className="bg-foreground/25" />
								Partly
							</span>
							{todayCounted || !points.some((p) => p.day === today) ? null : (
								<span className="inline-flex items-center gap-1.5">
									<Swatch className="bg-foreground/10 ring-[1.5px] ring-foreground/70 ring-inset" />
									Today (not counted yet)
								</span>
							)}
							<span className="inline-flex items-center gap-1.5">
								<span
									aria-hidden="true"
									className="inline-block size-[3px] rounded-full bg-foreground/40"
								/>
								Not logged
							</span>
							{legend ? (
								<span className="inline-flex items-center gap-1.5">
									<span className="inline-block w-4 border-foreground/55 border-t-[1.5px] border-dashed" />
									Target {say(legend.target)}
									{legend.since ? ` from ${fmtDay(legend.since)}` : ""}
								</span>
							) : null}
						</span>
					)}
				</p>
				{picked ? (
					<ButtonLink
						to="/"
						search={picked.day === today ? {} : { day: picked.day }}
						state={{ from: "Progress" }}
						variant="quiet"
						size="sm"
						className="-mr-2.5 -mt-1 pointer-coarse:-mr-3.5"
					>
						Open day
						<ChevronRightIcon data-icon="inline-end" />
					</ButtonLink>
				) : null}
			</div>
		</div>
	);
}

function Swatch({ className }: { className?: string }) {
	return (
		<span
			aria-hidden="true"
			className={cn("inline-block size-2.5 rounded-[3px]", className)}
		/>
	);
}

export function WeightChart({
	points,
	showTrend = true,
	height = 148,
}: {
	points: DayPoint[];
	/** false under 5 weigh-ins: the dots alone, no line */
	showTrend?: boolean;
	height?: number;
}) {
	const format = useFormat();
	const { fmtNumber, weightOf, weightUnit } = format;
	const { weekStartsOn } = useViewer();
	const [box, w] = useWidth<HTMLDivElement>();
	const ticks = dateTicks(
		format,
		points.map((p) => p.day),
		weekStartsOn,
	);
	// a year of daily dots would merge: smaller dots on long ranges
	const dot = points.length > 120 ? 2 : 3;
	const weighed = points.filter((p) => p.weightKg !== null);
	const trend = showTrend ? points.filter((p) => p.trendKg !== null) : [];
	const values = [
		...weighed.map((p) => weightOf(p.weightKg as number)),
		...trend.map((p) => weightOf(p.trendKg as number)),
	];
	if (values.length === 0) return null;
	const lo = Math.floor(Math.min(...values) - 0.3);
	const hi = Math.ceil(Math.max(...values) + 0.3);
	const pad = 8;
	const n = points.length;
	const x = (i: number) =>
		n <= 1 ? w / 2 : pad + (i * (w - 2 * pad)) / (n - 1);
	const y = (v: number) =>
		pad + ((hi - v) / (hi - lo || 1)) * (height - 2 * pad);
	const index = new Map(points.map((p, i) => [p.day, i]));
	const path = trend
		.map(
			(p, k) =>
				`${k ? "L" : "M"}${x(index.get(p.day) ?? 0).toFixed(1)},${y(weightOf(p.trendKg as number)).toFixed(1)}`,
		)
		.join("");
	return (
		<div className="flex gap-2">
			<div
				className="amount flex shrink-0 flex-col justify-between py-1 text-caption text-muted-foreground"
				style={{ height }}
				aria-hidden="true"
			>
				<span>{`${fmtNumber(hi, 1)}${NBSP}${weightUnit}`}</span>
				<span>{`${fmtNumber(lo, 1)}${NBSP}${weightUnit}`}</span>
			</div>
			<div
				ref={box}
				className="relative min-w-0 flex-1"
				style={{ height: height + AXIS - pad }}
			>
				{w > 0 ? (
					<svg
						width={w}
						height={height + AXIS - pad}
						className="absolute inset-0 text-foreground"
						role="img"
						aria-label={`Weight: ${weighed.length} weigh-in${weighed.length === 1 ? "" : "s"}${trend.length > 1 ? " and the trend" : ""}`}
					>
						<line
							x1={0}
							x2={w}
							y1={pad}
							y2={pad}
							stroke="currentColor"
							strokeOpacity="0.08"
						/>
						<line
							x1={0}
							x2={w}
							y1={height - pad}
							y2={height - pad}
							stroke="currentColor"
							strokeOpacity="0.08"
						/>
						{weighed.map((p) => (
							<circle
								key={p.day}
								cx={x(index.get(p.day) ?? 0)}
								cy={y(weightOf(p.weightKg as number))}
								r={dot}
								fill="currentColor"
								fillOpacity={trend.length > 1 ? 0.35 : 0.7}
							/>
						))}
						{trend.length > 1 ? (
							<path
								d={path}
								fill="none"
								stroke="currentColor"
								strokeOpacity="0.8"
								strokeWidth="2"
								strokeLinejoin="round"
								strokeLinecap="round"
							/>
						) : null}
						{/* a few dates under the chart, the latest always among them */}
						{ticks.map((t) => {
							const tx = x(t.index);
							// keep the label inside the box: about 6.5 px a character at 12 px
							const half = t.label.length * 3.25;
							return (
								<g key={t.index} className="text-muted-foreground">
									<line
										x1={tx}
										x2={tx}
										y1={height - pad + 1}
										y2={height - pad + 5}
										stroke="currentColor"
										strokeOpacity="0.5"
									/>
									<text
										x={Math.min(Math.max(tx, half), w - half)}
										y={height + AXIS - 3 - pad}
										textAnchor="middle"
										fill="currentColor"
										className="amount text-caption"
									>
										{t.label}
									</text>
								</g>
							);
						})}
					</svg>
				) : null}
			</div>
		</div>
	);
}
