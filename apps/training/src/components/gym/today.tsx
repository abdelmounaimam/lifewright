// Today: the week as a strip of days, the chosen day's session under it, one tap to start it.

import { Button, buttonVariants } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	CheckIcon,
	ChevronRightIcon,
	PlayIcon,
	RotateCcwIcon,
} from "lucide-react";
import { useState } from "react";

import { addDays, dayPlan, deloadInfo, fmtKg, suggestFor } from "#/gym/logic";
import {
	dayOfWorkout,
	deloadEveryWeeks,
	lighterWeekText,
	type PlanDay,
	planFor,
} from "#/gym/program";
import {
	activeWorkout,
	liveWorkouts,
	setDeload,
	startWorkout,
	today,
	useBook,
	useHydrated,
} from "#/gym/store";
import type { Workout } from "#/gym/types";
import type { NextSession } from "#/gym/week";

import { full, short, withDay } from "./dates";
import { DayStrip, WDL, type WeekSlot, weekOf } from "./day-strip";
import { CARD, Group } from "./group";
import { SyncBadge, useNow } from "./live";
import { NoPlan } from "./start-plan";

const setsDone = (w: Workout) =>
	w.entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
const setsAll = (w: Workout) =>
	w.entries.reduce((n, e) => n + e.sets.length, 0);
/** "<1 min", "4 min", "1 h 05" */
const minutes = (ms: number) => {
	const m = Math.max(0, Math.floor(ms / 60000));
	return m >= 60
		? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`
		: m < 1
			? "<1 min"
			: `${m} min`;
};

export function TodayScreen() {
	const book = useBook();
	const hydrated = useHydrated();
	const t = today();
	const { slots, next, open } = weekOf(book, t);
	const active = activeWorkout(book);
	const [pick, setPick] = useState<string | null>(null);
	// a tapped cell, else the workout in progress, today's slot or this week's next session
	const slot = slots.find((s) => s.day.id === pick) ?? open;
	const ready = hydrated && (slot || next);
	const empty = hydrated && !slots.length;

	return (
		<>
			<PageHeader title="Today" description={full(t)} actions={<SyncBadge />} />
			{empty ? (
				<div className="flex flex-col gap-4">
					{active ? <ResumeButton w={active} /> : null}
					<NoPlan />
				</div>
			) : !ready ? (
				<div className="flex flex-col gap-4" aria-hidden="true">
					<div className="h-[6.5rem] animate-pulse rounded-3xl bg-muted" />
					<div className="h-80 animate-pulse rounded-3xl bg-muted" />
				</div>
			) : (
				<div className="flex flex-col gap-4">
					<Group label="This week">
						<DayStrip
							slots={slots}
							value={slot?.day.id ?? null}
							onChange={setPick}
							label="Day to show"
						/>
					</Group>
					<LastSession t={t} shown={slot?.done?.id} />
					{slot ? (
						<DayCard slot={slot} next={next} active={active} t={t} />
					) : next ? (
						// every day left this week is done: next week's first session, with its date
						<DayCard next={next} active={active} t={t} />
					) : null}
					<Deload />
				</div>
			)}
		</>
	);
}

/** The last workout, when no other part of the screen says it: one written down for yesterday is found here. */
function LastSession({ t, shown }: { t: string; shown?: string }) {
	const last = liveWorkouts(useBook()).find((w) => w.endedAt);
	if (!last || last.date === t || last.id === shown) return null;
	return (
		<Link
			to="/workout/$id"
			params={{ id: last.id }}
			className="-my-2 flex min-h-11 items-center gap-1 px-4 text-muted-foreground text-sm"
		>
			<span className="min-w-0 flex-1 truncate">
				Last: {(dayOfWorkout(last) ?? dayPlan(last.dayId)).name},{" "}
				{withDay(last.date)}
			</span>
			<ChevronRightIcon className="size-4 shrink-0" aria-hidden="true" />
		</Link>
	);
}

/**
 * The chosen day, or, with no slot, the next session of next week: what it is, what to do with it,
 * then its exercises with today's targets.
 */
function DayCard({
	slot: s,
	next,
	active,
	t,
}: {
	slot?: WeekSlot;
	next: NextSession | null;
	active?: Workout;
	t: string;
}) {
	const navigate = useNavigate();
	const now = useNow(30000);
	const d = (s?.day ?? next?.day) as PlanDay;
	const start = () => {
		const wid = startWorkout(d.id);
		void navigate({ to: "/workout/$id", params: { id: wid } });
	};
	const isNext = next && next.day.id === d.id && (!s || next.date === s.date);
	// trained again (Train again on a done day): the workout in progress is the day's state, the
	// earlier one stays in History
	const inProgress = Boolean(s?.active && active);
	const done = inProgress ? undefined : s?.done;
	const doneToday = done?.date === t;
	const kicker = !s
		? `Next session · ${withDay(next?.date ?? t)}`
		: inProgress && active
			? `In progress · ${setsDone(active)}/${setsAll(active)} sets · ${minutes(now - active.startedAt)}`
			: done
				? doneToday
					? "Done today"
					: `Done ${withDay(done.date)}`
				: s.today
					? "Planned for today"
					: isNext
						? `Next session · ${withDay(s.date)}`
						: s.missed
							? `${WDL[d.weekday]} · missed`
							: `${WDL[d.weekday]} ${short(s.date)}`;
	const sets = d.exercises.reduce((n, e) => n + e.sets, 0);
	return (
		<section
			className={cn(CARD, "flex flex-col gap-4 p-5")}
			aria-labelledby="day-title"
		>
			<div className="flex flex-col gap-0.5">
				<p
					className={cn(
						"inline-flex items-center gap-1.5 font-medium text-sm",
						done
							? "text-success"
							: s?.active || s?.today || isNext
								? "text-primary-strong"
								: "text-muted-foreground",
					)}
				>
					{done ? (
						<CheckIcon
							className="size-4"
							strokeWidth={2.75}
							aria-hidden="true"
						/>
					) : null}
					{kicker}
				</p>
				<div className="flex flex-wrap items-baseline justify-between gap-x-3">
					<h2 id="day-title" className="font-semibold text-2xl tracking-tight">
						{d.name}
					</h2>
					<p className="text-muted-foreground text-sm tabular-nums">
						{d.exercises.length} exercises · {sets} sets
					</p>
				</div>
				<p className="text-muted-foreground text-sm">{d.focus}</p>
			</div>
			{/* the action first, so it shows without scrolling on a small phone */}
			{active ? (
				<div className="flex flex-col gap-2">
					{s?.active ? null : (
						<p className="text-muted-foreground text-xs">
							A workout is in progress: finish it before starting this one.
						</p>
					)}
					<ResumeButton w={active} />
				</div>
			) : done ? (
				<div className="flex flex-col gap-2">
					<div className="grid grid-cols-2 gap-2">
						{/* a link that looks like a button: screen readers announce it as the link it is */}
						<Link
							to="/workout/$id"
							params={{ id: done.id }}
							className={cn(buttonVariants(), "h-13 font-semibold text-base")}
						>
							View workout
						</Link>
						<Button
							variant="outline"
							className="h-13 text-base"
							onClick={start}
						>
							<RotateCcwIcon data-icon="inline-start" /> Train again
						</Button>
					</div>
					{(doneToday || s?.today) && next ? (
						<p className="text-muted-foreground text-sm">
							Next: <span className="text-foreground">{next.day.name}</span>,{" "}
							{withDay(next.date)}
						</p>
					) : null}
				</div>
			) : (
				<Button className="h-13 font-semibold text-base" onClick={start}>
					<PlayIcon data-icon="inline-start" className="fill-current" /> Start{" "}
					{d.name}
				</Button>
			)}
			{done ? (
				<DoneSummary w={done} day={d} />
			) : (
				<ol className="-mb-1 flex flex-col">
					{d.exercises.map((e, i) => (
						<li
							key={e.key}
							className="flex min-h-9 items-start gap-3 border-border border-t py-1.5 text-sm first:border-t-0"
						>
							<span className="w-4 shrink-0 pt-px text-right text-muted-foreground text-xs tabular-nums leading-5">
								{i + 1}
							</span>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="leading-5">{e.name}</span>
								<TargetWeight dayKey={e.key} name={e.name} />
							</span>
							<span className="shrink-0 text-muted-foreground tabular-nums leading-5">
								{e.sets} ×{" "}
								{e.unit === "secs" ? "hold" : `${e.repMin}–${e.repMax}`}
							</span>
						</li>
					))}
				</ol>
			)}
		</section>
	);
}

function ResumeButton({ w }: { w: Workout }) {
	const navigate = useNavigate();
	return (
		<Button
			className="h-13 font-semibold text-base"
			onClick={() =>
				void navigate({ to: "/workout/$id", params: { id: w.id } })
			}
		>
			<PlayIcon data-icon="inline-start" className="fill-current" /> Resume{" "}
			{(dayOfWorkout(w) ?? dayPlan(w.dayId)).name}
		</Button>
	);
}

/**
 * A done day in a few lines instead of the plan's list (its targets are for next time): time, sets
 * and exercises against the plan, then what was trained. The whole workout is one tap away.
 */
function DoneSummary({ w, day }: { w: Workout; day: PlanDay }) {
	const names = w.entries
		.filter((e) => e.sets.some((x) => x.done))
		.map((e) => e.name);
	const stats = [
		{
			label: "Time",
			value: w.endedAt ? minutes(w.endedAt - w.startedAt) : "–",
		},
		// against the plan: a finished workout keeps only the sets it ticked
		{
			label: "Sets",
			value: `${setsDone(w)}/${day.exercises.reduce((n, e) => n + e.sets, 0)}`,
		},
		{
			label: "Exercises",
			value: `${new Set(w.entries.filter((e) => e.sets.some((x) => x.done)).map((e) => e.key)).size}/${day.exercises.length}`,
		},
	];
	return (
		<div className="flex flex-col gap-3">
			<dl className="grid grid-cols-3 gap-2">
				{stats.map((x) => (
					<div
						key={x.label}
						className="flex flex-col-reverse rounded-3xl bg-muted px-4 py-2.5"
					>
						<dt className="text-muted-foreground text-xs">{x.label}</dt>
						<dd className="whitespace-nowrap font-semibold text-base tabular-nums">
							{x.value}
						</dd>
					</div>
				))}
			</dl>
			{names.length ? (
				<p className="line-clamp-2 text-muted-foreground text-sm leading-5">
					{names.join(" · ")}
				</p>
			) : null}
		</div>
	);
}

/** The deload week, on one compact line: running now, or coming within a week. */
function Deload() {
	const book = useBook();
	const t = today();
	const on = book.settings.deloadUntil && book.settings.deloadUntil >= t;
	const info = deloadInfo(t);
	if (!on && (!info || info.days > 7)) return null;
	return (
		<div className="flex min-h-14 items-center gap-3 rounded-3xl bg-primary-soft py-2 pr-2 pl-4 text-sm">
			{on ? (
				<p className="flex-1 leading-snug">
					<strong>Deload week</strong> until{" "}
					{short(book.settings.deloadUntil as string)}
					<span className="text-muted-foreground">: {lighterWeekText()}.</span>
				</p>
			) : info ? (
				<p className="flex-1 leading-snug">
					<strong>
						Deload week{" "}
						{info.days <= 0
							? "now"
							: `in ${info.days} day${info.days > 1 ? "s" : ""}`}
						.
					</strong>{" "}
					<span className="text-muted-foreground">
						Your plan has a lighter one
						{deloadEveryWeeks() ? ` every ${deloadEveryWeeks()} weeks` : ""}.
					</span>
				</p>
			) : null}
			{on ? (
				<Button
					variant="ghost"
					className="h-11"
					onClick={() => setDeload(undefined)}
				>
					End
				</Button>
			) : info ? (
				<Button
					className="h-11"
					onClick={() => setDeload(addDays(info.days <= 0 ? t : info.next, 6))}
				>
					Start it
				</Button>
			) : null}
		</div>
	);
}

/** Today's target weight for a plan exercise ("77.5 kg"), from the progression rule. */
function TargetWeight({ dayKey, name }: { dayKey: string; name: string }) {
	const book = useBook();
	const ex = planFor(dayKey, name);
	const s = suggestFor(book, dayKey, name, {});
	if (!ex || s.weight == null || s.kind === "first" || ex.unit === "secs")
		return null;
	const w =
		ex.progression === "bodyweight"
			? s.weight
				? `+${fmtKg(s.weight)}`
				: "Bodyweight"
			: fmtKg(s.weight);
	return (
		<span className="text-muted-foreground text-xs tabular-nums leading-4">
			<span className="sr-only">Target </span>
			{w}
		</span>
	);
}
