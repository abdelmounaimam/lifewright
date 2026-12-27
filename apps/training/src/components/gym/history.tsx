// History: the finished workouts on a calendar. One page per month, swiped sideways (or paged with
// the arrows); each row is a week, from the day the person's week starts on, and ends with how many times it was
// trained. Tapping a day shows its week below, one row per workout, each opening the full workout.

import { Button, ButtonBase } from "@lifewright/ui/button";
import {
	Carousel,
	CarouselContent,
	CarouselItem,
	useCarouselPages,
} from "@lifewright/ui/carousel";
import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useMemo, useState } from "react";

import {
	byDate,
	type CalendarWeek,
	inWeek,
	monthOf,
	monthsBetween,
	monthWeeks,
	openDay,
	openOn,
} from "#/gym/calendar";
import { addDays, dayPlan, parse, weekStart } from "#/gym/logic";
import { measure } from "#/gym/measure";
import { dayOfWorkout } from "#/gym/program";
import { liveWorkouts, today, useBook } from "#/gym/store";
import type { Workout } from "#/gym/types";

import { full, monthName, short, withDay } from "./dates";
import { WDL } from "./day-strip";
import { CARD, Group, LIST } from "./group";

/** The days of a week, from the one theirs starts on. */
const weekdays = () => {
	const first = measure().weekStartsOn;
	return Array.from({ length: 7 }, (_, i) => WDL[(first + i) % 7]);
};

/** "Today", "Yesterday", else "Mon 17 Nov". */
function when(date: string, t: string) {
	if (date === t) return "Today";
	if (date === addDays(t, -1)) return "Yesterday";
	return withDay(date);
}

export function weekLabel(start: string, t: string) {
	const now = weekStart(t);
	if (start === now) return "This week";
	if (start === addDays(now, -7)) return "Last week";
	return `Week of ${short(start)}`;
}

const doneSets = (w: Workout) =>
	w.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
const workoutName = (w: Workout) => (dayOfWorkout(w) ?? dayPlan(w.dayId)).name;
const count = (n: number) => `${n} workout${n === 1 ? "" : "s"}`;

export function History() {
	const book = useBook();
	const t = today();
	const done = useMemo(
		() => liveWorkouts(book).filter((w) => w.endedAt),
		[book],
	);
	// oldest first inside a day and a week, as the calendar reads
	const days = useMemo(() => byDate([...done].reverse()), [done]);
	const months = useMemo(() => {
		let first = t;
		let last = t;
		for (const date of days.keys()) {
			if (date < first) first = date;
			if (date > last) last = date;
		}
		return monthsBetween(first, last);
	}, [days, t]);
	const current = Math.max(months.indexOf(monthOf(t)), 0) + 1;
	// the page of the carousel, from 1, and the day whose week shows below
	const [day, setDay] = useState(() => openOn(t, days.keys()));
	const {
		page,
		near,
		show: turn,
		carousel,
	} = useCarouselPages(Math.max(months.indexOf(monthOf(day)), 0) + 1);
	if (!done.length)
		return (
			<p className="px-4 py-6 text-center text-muted-foreground text-sm">
				Your finished workouts show up here.
			</p>
		);
	const at = Math.min(page, months.length);
	// the month named above: it turns with the swipe, the week below once the pages rest
	const named = Math.min(near, months.length);
	const month = months[named - 1];
	const show = (next: number) => {
		const p = Math.min(Math.max(next, 1), months.length);
		turn(p);
		if (p === at) return;
		// the week below follows the month on screen
		setDay(openDay(months[p - 1], t, days));
	};
	const inMonth = done.filter((w) => monthOf(w.date) === month).length;
	const start = weekStart(day);
	const week: CalendarWeek = {
		start,
		days: Array.from({ length: 7 }, (_, i) => addDays(start, i)),
	};
	const list = inWeek(week, days);
	return (
		<div className="flex flex-col gap-5">
			<section
				aria-label="Workout calendar"
				className={cn(CARD, "flex flex-col gap-1 pt-2 pb-3")}
			>
				<div className="flex min-h-11 items-center pr-1 pl-4">
					<div className="flex min-w-0 flex-1 flex-col" aria-live="polite">
						<h2 className="truncate font-semibold">{monthName(month)}</h2>
						<span className="text-muted-foreground text-xs tabular-nums">
							{inMonth ? count(inMonth) : "No workout"}
						</span>
					</div>
					{at !== current || day !== t ? (
						<Button
							variant="quiet"
							className="h-11 px-3"
							onClick={() => {
								turn(current);
								setDay(t);
							}}
						>
							Today
						</Button>
					) : null}
					<Button
						variant="ghost"
						size="icon"
						className="size-11"
						aria-label="Previous month"
						disabled={named === 1}
						onClick={() => show(named - 1)}
					>
						<ChevronLeftIcon />
					</Button>
					<Button
						variant="ghost"
						size="icon"
						className="size-11"
						aria-label="Next month"
						disabled={named === months.length}
						onClick={() => show(named + 1)}
					>
						<ChevronRightIcon />
					</Button>
				</div>
				<Carousel
					aria-label="Months"
					{...carousel}
					page={at}
					onPageChange={show}
				>
					<CarouselContent className="ml-0">
						{months.map((m, i) => (
							<CarouselItem key={m} aria-label={monthName(m)} className="px-2">
								{/* the months next to the one on screen are ready for the swipe; the others
								    are drawn when reached */}
								{Math.abs(i + 1 - named) <= 1 ? (
									<Month month={m} days={days} t={t} day={day} onDay={setDay} />
								) : null}
							</CarouselItem>
						))}
					</CarouselContent>
				</Carousel>
			</section>
			<Group label={weekLabel(start, t)} action={<Tally n={list.length} />}>
				{list.length ? (
					<ul className={LIST}>
						{list.map((w) => (
							<Row key={w.id} w={w} t={t} current={w.date === day} />
						))}
					</ul>
				) : (
					<p className={cn(CARD, "px-4 py-4 text-muted-foreground text-sm")}>
						{start > t ? "Nothing here yet." : "No workout this week."}
					</p>
				)}
			</Group>
		</div>
	);
}

function Tally({ n }: { n: number }) {
	return (
		<span className="text-muted-foreground text-xs tabular-nums">
			{count(n)}
		</span>
	);
}

/** One month: a row per week, a cell per day, the week's count at the end of the row. */
function Month({
	month,
	days,
	t,
	day,
	onDay,
}: {
	month: string;
	days: Map<string, Workout[]>;
	t: string;
	day: string;
	onDay: (date: string) => void;
}) {
	const chosen = weekStart(day);
	// the weeks the logbook covers: no "0×" before the first workout nor after today
	let first = t;
	for (const date of days.keys()) if (date < first) first = date;
	const from = weekStart(first);
	return (
		<table className="w-full table-fixed border-separate border-spacing-0 text-center">
			<thead>
				<tr>
					{weekdays().map((d) => (
						<th
							key={d}
							scope="col"
							abbr={d}
							className="h-7 font-medium text-muted-foreground text-xs"
						>
							{d.slice(0, 3)}
						</th>
					))}
					<th
						scope="col"
						abbr="Workouts in the week"
						className="h-7 w-12 font-medium text-muted-foreground text-xs"
					>
						Week
					</th>
				</tr>
			</thead>
			<tbody>
				{monthWeeks(month).map((week) => {
					const n = inWeek(week, days).length;
					// the row of the week shown below
					const on = week.start === chosen ? "bg-muted" : null;
					// a sixth row with no day of the month keeps its place (every page has one height)
					// and shows nothing
					const outside = week.days.every((d) => monthOf(d) !== month);
					return (
						<tr key={week.start} className={cn(outside && "invisible")}>
							{week.days.map((date, i) => (
								<td
									key={date}
									className={cn("p-0", on, i === 0 && "rounded-l-2xl")}
								>
									<Day
										date={date}
										list={days.get(date)}
										outside={monthOf(date) !== month}
										today={date === t}
										chosen={date === day}
										onDay={onDay}
									/>
								</td>
							))}
							<td className={cn("rounded-r-2xl p-0", on)}>
								{week.start > t || week.start < from ? null : (
									<span
										className={cn(
											"mx-auto flex h-7 w-9 items-center justify-center rounded-full font-semibold text-xs tabular-nums",
											n
												? "bg-primary-soft text-primary-strong"
												: "text-muted-foreground",
										)}
									>
										<span aria-hidden="true">{n}×</span>
										<span className="sr-only">{count(n)}</span>
									</span>
								)}
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}

function Day({
	date,
	list,
	outside,
	today: isToday,
	chosen,
	onDay,
}: {
	date: string;
	list: Workout[] | undefined;
	outside: boolean;
	today: boolean;
	chosen: boolean;
	onDay: (date: string) => void;
}) {
	const n = list?.length ?? 0;
	// a day of deload work only reads lighter than a day of full work
	const deload = n > 0 && list?.every((w) => w.deload);
	return (
		<ButtonBase
			aria-pressed={chosen}
			aria-label={[
				full(date),
				isToday ? "today" : null,
				...(list?.map(
					(w) => `${workoutName(w)}${w.deload ? " (deload)" : ""}`,
				) ?? ["no workout"]),
			]
				.filter(Boolean)
				.join(", ")}
			onClick={() => onDay(date)}
			className="group/day flex h-11 w-full items-center justify-center outline-none"
		>
			<span
				className={cn(
					"relative flex size-9 items-center justify-center rounded-full text-sm tabular-nums group-focus-visible/day:ring-2 group-focus-visible/day:ring-foreground",
					n && !deload && "bg-primary font-semibold text-primary-foreground",
					deload && "bg-primary-soft font-semibold text-primary-strong",
					!n && isToday && "font-semibold text-primary-strong",
					!n && !isToday && outside && "text-muted-foreground/60",
					n > 0 && outside && "opacity-50",
					isToday && "ring-1 ring-primary",
					chosen && "ring-2 ring-foreground",
				)}
			>
				{parse(date).getDate()}
				{n > 1 ? (
					<span
						aria-hidden="true"
						className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-foreground font-semibold text-[0.625rem] text-background"
					>
						{n}
					</span>
				) : null}
			</span>
		</ButtonBase>
	);
}

function Row({ w, t, current }: { w: Workout; t: string; current: boolean }) {
	const sets = doneSets(w);
	const min =
		w.endedAt != null ? Math.round((w.endedAt - w.startedAt) / 60000) : null;
	const name = workoutName(w);
	// a run left open for hours says nothing about the session's length
	const length = min != null && min > 0 && min < 300 ? `${min} min` : null;
	const plural = `${sets} set${sets === 1 ? "" : "s"}`;
	return (
		<li>
			<Link
				to="/workout/$id"
				params={{ id: w.id }}
				// one name for the row: the badge and the columns would run together
				aria-label={[
					name,
					w.deload ? "deload" : null,
					when(w.date, t),
					plural,
					length,
				]
					.filter(Boolean)
					.join(", ")}
				// the workout of the day tapped in the calendar
				aria-current={current ? "date" : undefined}
				className={cn(
					"flex min-h-14 items-center gap-3 py-2 pr-3 pl-4 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
					current && "bg-primary-soft",
				)}
			>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate font-medium">
						{name}
						{w.deload ? (
							<span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 align-[1px] font-medium text-primary-strong text-xs">
								Deload
							</span>
						) : null}
					</span>
					{length ? (
						<span className="text-muted-foreground text-xs tabular-nums">
							{length}
						</span>
					) : null}
				</span>
				<span className="flex shrink-0 flex-col items-end text-muted-foreground text-xs tabular-nums">
					<span className="text-sm">{when(w.date, t)}</span>
					<span>{plural}</span>
				</span>
				<ChevronRightIcon
					className="size-4 shrink-0 text-muted-foreground"
					aria-hidden="true"
				/>
			</Link>
		</li>
	);
}
