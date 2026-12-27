// Progress: the numbers worth watching, one tab at a time so nothing needs a long scroll. Volume: hard
// sets per muscle against the plan's pace, and the next deload. Lifts: what needs action first (stalls,
// strength dropping), then the body map: strength per muscle over 4 weeks, each muscle opening its
// lifts (muscle-map.tsx). Body: the morning weigh-in, the weight trend with its weekly rate, the
// weigh-ins. History: the finished workouts. Board: the leaderboards between the people of this copy (board.tsx).

import { Button, ButtonBase } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import {
	AlertTriangleIcon,
	CalendarClockIcon,
	ChevronDownIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	InfoIcon,
	ShieldCheckIcon,
	TrendingDownIcon,
	TrendingUpIcon,
} from "lucide-react";
import { useId, useMemo, useState } from "react";

import { openOn } from "#/gym/calendar";
import {
	addDays,
	deloadInfo,
	expectedSoFar,
	fmtBody,
	strengthSignal,
	summaries,
	weeklySets,
	weekStart,
	weightRate,
	weightTrend,
} from "#/gym/logic";
import { bodyUnit, fmtFixed, fromKg } from "#/gym/measure";
import {
	activePlan,
	days,
	GOAL_LABEL,
	MUSCLE_LABEL,
	type Muscle,
	plannedSets,
	stallRule,
} from "#/gym/program";
import {
	deleteBody,
	liveWorkouts,
	restoreBody,
	today,
	useBodySource,
	useBook,
	useHydrated,
} from "#/gym/store";

import { Board } from "./board";
import { LineChart } from "./chart";
import { short } from "./dates";
import { CARD, Group, LIST } from "./group";
import { History, weekLabel } from "./history";
import { MuscleMap } from "./muscle-map";
import { WeighIn } from "./weigh-in";

// a link with one of these hashes (`/progress#body`) opens that tab
const TABS = [
	{ value: "volume", label: "Volume" },
	{ value: "lifts", label: "Lifts" },
	{ value: "body", label: "Body" },
	{ value: "history", label: "History" },
	{ value: "board", label: "Board" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const VALUES: readonly Tab[] = TABS.map((t) => t.value);

/** The weekly change in words, next to the goal of the plan when it has one. The app judges no pace: how
 * fast is for the person and their coach to say. */
function paceVerdict(p: number) {
	const goal = activePlan()?.goal;
	const way =
		p > 0.1
			? "weight going up"
			: p < -0.1
				? "weight going down"
				: "weight steady";
	return goal
		? `Your plan’s goal is to ${GOAL_LABEL[goal]}: ${way}.`
		: `${way[0].toUpperCase()}${way.slice(1)}.`;
}

export function ProgressScreen() {
	const hydrated = useHydrated();
	const [tab, setTab] = useScreenTab("progress", VALUES, "volume");
	// the logbook lives on the phone: until it is read, a placeholder of the panel's size
	const panel = (node: React.ReactNode) =>
		hydrated ? (
			node
		) : (
			<div className="h-96 animate-pulse rounded-3xl bg-muted" />
		);
	return (
		<>
			{/* no week here: Volume has its own week switcher */}
			<PageHeader title="Progress" description={hydrated ? <Logged /> : null} />
			<ScreenTabs
				tabs={TABS}
				value={tab}
				onChange={setTab}
				label="Progress views"
				className="gap-5"
			>
				<ScreenTabPanel value="volume">{panel(<VolumeTab />)}</ScreenTabPanel>
				<ScreenTabPanel value="lifts">{panel(<LiftsTab />)}</ScreenTabPanel>
				<ScreenTabPanel value="body">{panel(<BodyTab />)}</ScreenTabPanel>
				<ScreenTabPanel value="history">{panel(<History />)}</ScreenTabPanel>
				<ScreenTabPanel value="board">{panel(<Board />)}</ScreenTabPanel>
			</ScreenTabs>
		</>
	);
}

/** "14 workouts since 3 Oct": how much the numbers below rest on. */
function Logged() {
	const book = useBook();
	const done = liveWorkouts(book).filter((w) => w.endedAt);
	const first = done.at(-1);
	if (!first) return "No workout logged yet";
	return `${done.length} workout${done.length === 1 ? "" : "s"} since ${short(first.date)}`;
}

type Signal = {
	key: string;
	icon: typeof TrendingUpIcon;
	tone: string;
	act?: boolean;
	text: React.ReactNode;
};

/** Short notes on what to look at; the ones asking for action are tinted. */
function Signals({ items, label }: { items: Signal[]; label: string }) {
	if (!items.length) return null;
	return (
		<ul className="flex flex-col gap-2" aria-label={label}>
			{items.map((it) => (
				<li
					key={it.key}
					className={cn(
						"flex gap-3 rounded-3xl px-4 py-3.5 text-sm leading-snug",
						it.act ? "bg-warning/10 ring-1 ring-warning/30" : CARD,
					)}
				>
					<it.icon
						className={cn("mt-0.5 size-4 shrink-0", it.tone)}
						aria-hidden="true"
					/>
					<p>{it.text}</p>
				</li>
			))}
		</ul>
	);
}

// ---- Volume ----

function VolumeTab() {
	return (
		<div className="flex flex-col gap-4">
			<Volume />
			<Deload />
		</div>
	);
}

/** The next deload week, one line: tinted when it is this week. */
function Deload() {
	const dl = deloadInfo(today());
	if (!dl) return null;
	const now = dl.days <= 0;
	return (
		<p
			className={cn(
				"flex min-h-14 items-center gap-3 rounded-3xl px-4 py-3 text-sm",
				now ? "bg-warning/10 ring-1 ring-warning/30" : CARD,
			)}
		>
			<CalendarClockIcon
				className={cn(
					"size-4 shrink-0",
					now ? "text-primary-strong" : "text-muted-foreground",
				)}
				aria-hidden="true"
			/>
			{now ? (
				<span className="font-medium">Deload week is due now.</span>
			) : (
				<>
					<span className="flex-1">Next deload week</span>
					<span className="text-muted-foreground tabular-nums">
						{short(dl.next)} · in {dl.days} days
					</span>
				</>
			)}
		</p>
	);
}

function Volume() {
	const book = useBook();
	const t = today();
	const [week, setWeek] = useState(() =>
		weekStart(
			openOn(
				t,
				liveWorkouts(book)
					.filter((w) => w.endedAt)
					.map((w) => w.date),
			),
		),
	);
	const [info, setInfo] = useState(false);
	const infoId = useId();
	const done = weeklySets(book, week);
	const plan = plannedSets();
	const isThis = week === weekStart(t);
	// the plan's pace: what should be done by today (a past week is judged on the whole plan)
	const pace = isThis ? expectedSoFar(book, week, t) : plan;
	const muscles = (Object.keys(plan) as Muscle[]).sort(
		(a, b) => plan[b] - plan[a],
	);
	// the priorities the person chose when the plan was made
	const priority = activePlan()?.priority ?? [];
	return (
		<Group
			label="Hard sets per week"
			action={
				<div className="-mr-3 flex items-center">
					<Button
						variant="ghost"
						size="icon"
						className="size-11"
						aria-label="Previous week"
						onClick={() => setWeek(addDays(week, -7))}
					>
						<ChevronLeftIcon />
					</Button>
					<span
						className="min-w-22 text-center text-muted-foreground text-xs tabular-nums"
						aria-live="polite"
					>
						{weekLabel(week, t)}
					</span>
					<Button
						variant="ghost"
						size="icon"
						className="size-11"
						aria-label="Next week"
						disabled={isThis}
						onClick={() => setWeek(addDays(week, 7))}
					>
						<ChevronRightIcon />
					</Button>
				</div>
			}
		>
			<div className={cn(CARD, "flex flex-col gap-2 px-4 pt-4 pb-1")}>
				{muscles.length ? null : (
					<p className="pb-3 text-muted-foreground text-sm">
						The sets of your plan show up here, muscle by muscle. No plan yet:{" "}
						<Link to="/plan" className="text-link underline underline-offset-2">
							choose one
						</Link>
						.
					</p>
				)}
				<ul className="flex flex-col gap-2.5">
					{muscles.map((m) => {
						const n = done[m] ?? 0;
						const due = pace[m] ?? 0;
						const behind = n < due;
						const top = priority.includes(m);
						return (
							<li
								key={m}
								className="grid grid-cols-[5.75rem_1fr_3.25rem] items-center gap-3 text-sm"
							>
								{/* one sentence per row for screen readers, the drawing is hidden */}
								<span className="sr-only">
									{`${MUSCLE_LABEL[m]}${top ? " (priority)" : ""}, ${n} of ${plan[m]} hard sets done${behind ? `, ${due} due by now` : ""}`}
								</span>
								<span className={cn(top && "font-semibold")} aria-hidden="true">
									{MUSCLE_LABEL[m]}
								</span>
								<span
									className="relative h-2.5 rounded-full bg-muted"
									aria-hidden="true"
								>
									{behind ? (
										// what is missing up to the mark, so "behind" shows even at 0
										<span
											className="absolute inset-y-0 left-0 rounded-full bg-warning/25"
											style={{ width: `${(due / plan[m]) * 100}%` }}
										/>
									) : null}
									<span
										className={cn(
											"absolute inset-y-0 left-0 rounded-full",
											n >= plan[m]
												? "bg-success"
												: behind
													? "bg-warning"
													: "bg-foreground/60",
										)}
										style={{ width: `${Math.min(1, n / plan[m]) * 100}%` }}
									/>
									{due > 0 && due < plan[m] ? (
										<span
											className="-top-1 absolute h-4.5 w-0.5 rounded-full bg-foreground"
											style={{ left: `calc(${(due / plan[m]) * 100}% - 1px)` }}
										/>
									) : null}
								</span>
								<span className="text-right tabular-nums" aria-hidden="true">
									<span className={cn(behind && "font-semibold text-warning")}>
										{n}
									</span>
									<span className="text-muted-foreground">/{plan[m]}</span>
								</span>
							</li>
						);
					})}
				</ul>
				<ButtonBase
					type="button"
					onClick={() => setInfo((o) => !o)}
					aria-expanded={info}
					aria-controls={infoId}
					className="-mx-2 mt-1 flex min-h-11 items-center gap-2 rounded-full px-2 text-left text-muted-foreground text-xs hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<InfoIcon className="size-4 shrink-0" aria-hidden="true" />
					<span className="flex-1">How to read the bars</span>
					<ChevronDownIcon
						className={cn("size-4 transition-transform", info && "rotate-180")}
						aria-hidden="true"
					/>
				</ButtonBase>
				{info ? (
					<p
						id={infoId}
						className="-mt-1 pb-3 text-muted-foreground text-xs leading-relaxed"
					>
						{isThis
							? Object.values(pace).some((v) => (v ?? 0) > 0)
								? "The mark is where the plan should be by now (today counts once trained). Orange: sets missing up to it."
								: "Nothing is owed yet this week under the plan in use (days before it was chosen count under the plan of that day), so there is no pace mark."
							: `Ticked sets against the plan’s ${days().length} sessions.`}{" "}
						{priority.length
							? `${priority.map((m) => MUSCLE_LABEL[m]).join(" and ")} ${priority.length === 1 ? "is the priority" : "are the priorities"} (in bold).`
							: null}
					</p>
				) : null}
			</div>
		</Group>
	);
}

// ---- Lifts ----

function LiftsTab() {
	const book = useBook();
	const list = useMemo(() => summaries(book), [book]);
	const s = strengthSignal(list);
	const stalled = list.filter((x) => x.stalled);
	const items: Signal[] = [];
	// what asks for action comes first
	if (stalled.length)
		items.push({
			key: "stall",
			icon: AlertTriangleIcon,
			tone: "text-warning",
			act: true,
			text: (
				<>
					<strong>Stalled:</strong>{" "}
					{stalled.map((x, i) => (
						<span key={x.name}>
							{i ? ", " : ""}
							<Link
								to="/exercise/$name"
								params={{ name: x.name }}
								className="text-link underline underline-offset-2"
							>
								{x.name}
							</Link>
						</span>
					))}
					: no better in {stallRule().after} sessions.
					{stallRule().swap ? " The workout offers the switch." : ""}
				</>
			),
		});
	if (s && s.down >= Math.max(2, s.n / 2))
		items.push({
			key: "down",
			icon: TrendingDownIcon,
			tone: "text-warning",
			act: true,
			text: (
				<>
					<strong>
						{s.down} of {s.n} lifts went down
					</strong>{" "}
					over 4 weeks. Strength that keeps dropping often means too much work
					for the rest you get: a lighter week may be due.
				</>
			),
		});
	else if (s)
		items.push({
			key: "up",
			icon: TrendingUpIcon,
			tone: "text-success",
			text: (
				<>
					<strong>
						{s.up} of {s.n} lifts went up
					</strong>{" "}
					over 4 weeks, {s.down} down
					{s.flat
						? `, ${s.flat} flat (${list
								.filter((x) => x.flat && x.change != null)
								.map((x) => x.name)
								.join(", ")})`
						: ""}
					.
				</>
			),
		});
	if (!list.some((x) => x.sessions.length))
		return (
			<p className="px-4 py-6 text-center text-muted-foreground text-sm">
				Your lifts show up here after your first workout.
			</p>
		);
	return (
		<div className="flex flex-col gap-5">
			<Signals items={items} label="Strength signals" />
			<MuscleMap list={list} />
		</div>
	);
}

// ---- Body ----

const SHOWN = 7;

function BodyTab() {
	const book = useBook();
	// from the food app: its weigh-ins are corrected or deleted there, not here
	const fromFood = useBodySource().from === "food";
	const trend = weightTrend(book);
	const rate = weightRate(book);
	const [all, setAll] = useState(false);
	const last = trend.at(-1);
	const entries = Object.values(book.body)
		.filter((b) => !b.deleted && b.weight)
		.sort((a, b) => b.date.localeCompare(a.date));
	// losing weight reads as good news only when the plan's goal is not to build
	const s = strengthSignal(summaries(book));
	const keeping =
		s &&
		rate &&
		rate.perWeek < -0.1 &&
		s.down < s.n / 2 &&
		activePlan()?.goal !== "build";
	return (
		<div className="flex flex-col gap-5">
			<Group label="Morning weigh-in">
				<WeighIn />
			</Group>
			<Group label="Body weight">
				<div className={cn(CARD, "flex flex-col gap-3 p-4")}>
					{!last ? (
						<p className="text-muted-foreground text-sm">
							{fromFood
								? "Log your first weigh-in in your food app. The 7-day average shows here."
								: "Log your first weigh-in above. The 7-day average shows here."}
						</p>
					) : (
						<>
							<div className="flex flex-col gap-1">
								<p className="flex items-baseline gap-2">
									<span className="font-semibold text-3xl tabular-nums">
										{fmtFixed(fromKg(last.avg, bodyUnit()))} {bodyUnit()}
									</span>
									<span className="text-muted-foreground text-sm">
										7-day average
									</span>
								</p>
								{rate ? (
									<p className="text-sm tabular-nums leading-snug">
										<span className="font-semibold">
											{rate.perWeek > 0 ? "+" : rate.perWeek < 0 ? "−" : ""}
											{fmtFixed(
												Math.abs(fromKg(rate.perWeek, bodyUnit())),
												2,
											)}{" "}
											{bodyUnit()} a week
										</span>{" "}
										<span className="text-muted-foreground">
											({fmtFixed(Math.abs(rate.pct))}% of body weight).{" "}
											{paceVerdict(rate.pct)}
										</span>
									</p>
								) : (
									<p className="text-muted-foreground text-sm">
										The weekly rate shows after 8 days of weigh-ins.
									</p>
								)}
							</div>
							{trend.length > 1 ? (
								<LineChart
									points={trend.map((p) => ({
										x: p.date,
										y: Number(fromKg(p.avg, bodyUnit()).toFixed(2)),
										label: `Weighed ${fmtBody(p.weight)}`,
									}))}
									raw={trend.map((p) => ({
										x: p.date,
										y: fromKg(p.weight, bodyUnit()),
									}))}
									dots={false}
									unit={bodyUnit()}
									title="Body weight, 7-day average, with each weigh-in"
								/>
							) : (
								<p className="text-muted-foreground text-sm">
									The trend line appears after a second weigh-in.
								</p>
							)}
						</>
					)}
				</div>
			</Group>
			{keeping ? (
				<Signals
					label="Weight and strength"
					items={[
						{
							key: "keep",
							icon: ShieldCheckIcon,
							tone: "text-success",
							text: (
								<>
									<strong>Weight down, strength holding.</strong> A good sign
									that what you lose is not muscle.
								</>
							),
						},
					]}
				/>
			) : null}
			{entries.length ? (
				<Group
					label="Weigh-ins"
					action={
						<span className="text-muted-foreground text-xs tabular-nums">
							{entries.length}
						</span>
					}
				>
					<ul className={LIST}>
						{(all ? entries : entries.slice(0, SHOWN)).map((b) => (
							<li
								key={b.id}
								className="flex min-h-14 items-center gap-3 pr-2 pl-4 text-sm tabular-nums"
							>
								<span className="flex-1">{short(b.date)}</span>
								<span className="font-medium">{fmtBody(b.weight)}</span>
								{fromFood ? null : (
									<Button
										variant="ghost"
										className="h-11 text-muted-foreground"
										aria-label={`Delete the weigh-in of ${short(b.date)}`}
										data-agent-confirm={`Deletes the weigh-in of ${short(b.date)}`}
										onClick={() => {
											deleteBody(b.id);
											toast(`Weigh-in of ${short(b.date)} deleted`, {
												action: {
													label: "Undo",
													onClick: () => restoreBody(b.id),
												},
											});
										}}
									>
										Delete
									</Button>
								)}
							</li>
						))}
					</ul>
					{entries.length > SHOWN ? (
						<Button
							variant="secondary"
							className="mt-2 h-11 self-center px-5"
							aria-expanded={all}
							onClick={() => setAll((x) => !x)}
						>
							{all ? "Show fewer" : `Show all ${entries.length}`}
						</Button>
					) : null}
				</Group>
			) : null}
		</div>
	);
}
