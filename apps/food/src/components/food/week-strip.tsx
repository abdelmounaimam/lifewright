// The week strip of Today: the seven days of a week, each day with its status under the date: a filled dot
// when the day counts in averages (DayView.countsInAverages: a past complete day, or today once marked,
// the same rule as Progress), a ring when something is logged but it does not count (yet), nothing
// when not logged. The day shown is filled, today is in the accent. A swipe on the strip moves a week;
// the header arrows move a day. Days after tomorrow are off (the diary stops at tomorrow).

import { addDays } from "@lifewright/app/dates";
import { useViewer } from "@lifewright/app/screen";
import { ButtonBase } from "@lifewright/ui/button";
import { cn } from "@lifewright/ui/utils";
import { useRef } from "react";

import { lastLogDay } from "#/food/bounds";
import type { Day, DayPoint, DayView } from "#/food/contract";

import { weekStart } from "./bits";

const NAMES = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];
/** What a day's dot says: counts in averages, logged but not counted, nothing logged. */
type Dot = "counts" | "open" | "empty";

/**
 * The dot of a day, the same rule as Progress: today counts only once marked (its point says
 * "complete" by itself, but an unfinished today would pull averages down), a past day when complete.
 */
export function dayDot(
	d: Day,
	today: Day,
	point: Pick<DayPoint, "status" | "countsInAverages"> | undefined,
	current: DayView | undefined,
): Dot {
	if (current && current.day === d)
		return current.countsInAverages
			? "counts"
			: current.entryCount > 0 || current.status !== "empty"
				? "open"
				: "empty";
	const st = point?.status ?? "empty";
	// the point carries the rule (data fills countsInAverages); without it, today never counts by itself
	const counts = point?.countsInAverages ?? (d !== today && st === "complete");
	if (counts) return "counts";
	return st === "empty" ? "empty" : "open";
}

const DOT_WORD = (dot: Dot, isToday: boolean) =>
	dot === "counts"
		? "counts in averages"
		: dot === "open"
			? isToday
				? "in progress"
				: "partly logged"
			: "not logged";

export function WeekStrip({
	day,
	today,
	points,
	current,
	onDay,
}: {
	day: Day;
	today: Day;
	points: DayPoint[];
	/** the day shown: its live view wins over the strip's data (absent offline) */
	current?: DayView;
	onDay: (d: Day) => void;
}) {
	const { weekStartsOn } = useViewer();
	const first = weekStart(day, weekStartsOn);
	const byDay = new Map(points.map((p) => [p.day, p]));
	const touch = useRef<{ x: number; y: number } | null>(null);
	return (
		<nav
			aria-label="Week"
			data-week-strip
			className="-mx-1 select-none"
			onTouchStart={(e) => {
				const t = e.touches[0];
				touch.current = { x: t.clientX, y: t.clientY };
			}}
			onTouchEnd={(e) => {
				const s = touch.current;
				touch.current = null;
				const t = e.changedTouches[0];
				if (!s || !t) return;
				const dx = t.clientX - s.x;
				if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(t.clientY - s.y))
					onDay(addDays(day, dx < 0 ? 7 : -7));
			}}
		>
			<ol className="grid grid-cols-7">
				{NAMES.map((_, i) => {
					const d = addDays(first, i);
					const name = NAMES[(weekStartsOn + i) % 7] as string;
					const st = d > today ? null : dayDot(d, today, byDay.get(d), current);
					const selected = d === day;
					const isToday = d === today;
					const beyond = d > lastLogDay(today);
					return (
						<li key={d} className="flex justify-center">
							<ButtonBase
								type="button"
								onClick={() => onDay(d)}
								disabled={beyond}
								aria-current={selected ? "date" : undefined}
								aria-label={`${name} ${Number(d.slice(8))}${st ? `, ${DOT_WORD(st, d === today)}` : ""}`}
								className="pressable flex min-h-14 w-11 flex-col items-center gap-1 rounded-2xl pt-1 pb-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
							>
								<span
									className={cn(
										"text-caption",
										isToday
											? "font-semibold text-primary dark:text-primary-strong"
											: "text-muted-foreground",
									)}
								>
									{name[0]}
								</span>
								<span
									className={cn(
										"amount grid size-8 place-items-center rounded-full font-medium text-body",
										selected
											? "bg-foreground text-background"
											: isToday
												? "text-primary dark:text-primary-strong"
												: d > today
													? "text-subtle-foreground"
													: "",
									)}
								>
									{Number(d.slice(8))}
								</span>
								<span
									aria-hidden="true"
									className={cn(
										"size-1.5 rounded-full",
										st === "counts"
											? "bg-foreground/70"
											: st === "open"
												? "ring-1 ring-foreground/50 ring-inset"
												: "bg-transparent",
									)}
								/>
							</ButtonBase>
						</li>
					);
				})}
			</ol>
		</nav>
	);
}
