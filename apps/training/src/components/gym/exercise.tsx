// Everything about one exercise: what to lift next session, the cue, the moment behind the choice and what
// the coach said of it (when the app holds what they said), and (on the page) the history and the trend.

import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { cn } from "@lifewright/ui/utils";
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { ChartLineIcon, MessageCircleIcon } from "lucide-react";
import { useMemo, useRef } from "react";

import { requestComposerFocus } from "#/components/coach-nav";
import { fmtKg, fmtSet, isStalled, sessionsOf, suggestFor } from "#/gym/logic";
import { fmtFixed, fmtNum, fromKg, unit } from "#/gym/measure";
import {
	exercises,
	type PlanExercise,
	planFor,
	stallRule,
} from "#/gym/program";
import { useBook, useHydrated, useRest } from "#/gym/store";
import { useCoach } from "#/lib/coach";
import { setDraft } from "#/lib/store";

import { LineChart } from "./chart";
import { short } from "./dates";
import { CARD, Group, LIST } from "./group";
import { useNow } from "./live";
import { NotesGroup, WhyGroup } from "./source";

const restLabel = ([a, b]: [number, number]) => {
	const f = (s: number) =>
		s % 60
			? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
			: `${s / 60}`;
	return a === b ? `${f(a)} min` : `${f(a)}–${f(b)} min`;
};

/** The plan exercise a logged name belongs to (main or alternative), as done under that name. */
export const planOfName = (name: string) => {
	const slot =
		exercises().find((e) => e.name === name) ??
		exercises().find((e) => e.alt.name === name);
	return slot ? { slot, ex: planFor(slot.key, name) as PlanExercise } : null;
};

function AskCoach({ name }: { name: string }) {
	const navigate = useNavigate();
	const { chat } = useCoach();
	// without a conversation in the app, there is nobody here to ask
	if (!chat) return null;
	return (
		<Button
			variant="outline"
			className="h-12 w-full"
			onClick={() => {
				setDraft("new", `About my ${name}: `);
				requestComposerFocus();
				void navigate({ to: "/coach/new" });
			}}
		>
			<MessageCircleIcon data-icon="inline-start" />
			Ask the coach about it
		</Button>
	);
}

function Prescription({ ex }: { ex: PlanExercise }) {
	const secs = ex.unit === "secs";
	return (
		<dl className="grid grid-cols-3 gap-2 text-center">
			{[
				["Sets", String(ex.sets)],
				[secs ? "Hold" : "Reps", secs ? "max" : `${ex.repMin}–${ex.repMax}`],
				["Rest", restLabel(ex.rest)],
			].map(([k, v]) => (
				<div
					key={k}
					className="flex flex-col-reverse rounded-2xl bg-muted px-2 py-2.5"
				>
					<dt className="text-muted-foreground text-xs">{k}</dt>
					<dd className="font-semibold tabular-nums">{v}</dd>
				</div>
			))}
		</dl>
	);
}

/** The prescription, the moment behind the choice, and what else was said of it: the last two only when
 * the app holds them. In the sheet and on the page. */
function Guide({ ex }: { ex: PlanExercise }) {
	return (
		<>
			<Group label="In your plan">
				<div className={cn(CARD, "flex flex-col gap-3 p-4")}>
					<Prescription ex={ex} />
					<p className="text-sm">
						<span className="font-semibold">Effort: </span>
						{ex.effort}
					</p>
					<p className="rounded-2xl bg-muted px-3 py-2.5 text-sm leading-snug">
						<span className="font-semibold">Cue: </span>
						{ex.cue}
					</p>
				</div>
			</Group>
			<WhyGroup
				refv={ex.why}
				title={ex.main ?? ex.name}
				label={
					ex.main
						? `On ${ex.main}, the exercise it replaces`
						: "Why this exercise"
				}
			/>
			<NotesGroup name={ex.name} />
		</>
	);
}

export function ExerciseSheet({
	target,
	onClose,
}: {
	target: { ex: PlanExercise; name: string } | null;
	onClose: () => void;
}) {
	// keep the content while the sheet slides away, instead of closing as an empty panel
	const last = useRef(target);
	if (target) last.current = target;
	const shown = target ?? last.current;
	const { held } = useCoach();
	return (
		<ResponsiveSheet
			open={Boolean(target)}
			onOpenChange={(o) => !o && onClose()}
			title={shown?.name ?? ""}
			description={
				<>
					{held ? `With what ${held.name} said` : "How it is planned"}{" "}
					<RestChip />
				</>
			}
			wide
		>
			{shown ? (
				<div className="flex flex-col gap-5">
					<Guide ex={shown.ex} />
					<Link
						to="/exercise/$name"
						params={{ name: shown.name }}
						onClick={onClose}
						className="-mb-3 flex h-12 items-center justify-center gap-2 rounded-full font-medium text-link text-sm hover:bg-muted"
					>
						<ChartLineIcon className="size-4" aria-hidden="true" /> Your history
						and progress
					</Link>
					<AskCoach name={shown.name} />
				</div>
			) : null}
		</ResponsiveSheet>
	);
}

export function ExercisePage({ name }: { name: string }) {
	const book = useBook();
	const hydrated = useHydrated();
	const router = useRouter();
	const canGoBack = useCanGoBack();
	const navigate = useNavigate();
	const found = planOfName(name);
	const sessions = useMemo(() => sessionsOf(book, name), [book, name]);
	const back = () =>
		canGoBack
			? router.history.back()
			: navigate({ to: "/progress", hash: "lifts" });
	if (!found)
		return (
			<>
				<PageHeader
					title="Unknown exercise"
					back
					onBack={back}
					settings={false}
				/>
				<p className="py-16 text-center text-muted-foreground">
					This exercise isn’t in the plan.{" "}
					<Link to="/plan" className="text-link underline underline-offset-2">
						See the plan
					</Link>
				</p>
			</>
		);
	const { slot, ex } = found;
	const secs = ex.unit === "secs";
	const stalled = isStalled(sessions);
	const sug = suggestFor(book, slot.key, name, {});
	const points = sessions
		.filter((s) => s.best != null)
		.map((s) => ({
			x: s.date,
			// a hold is in seconds, everything else in the person's unit
			y: Number((secs ? (s.best ?? 0) : fromKg(s.best ?? 0)).toFixed(1)),
			label: s.top ? `Best set ${fmtSet(s.top, ex)}` : undefined,
		}));
	const latest = points.at(-1)?.y ?? null;
	const previous = points.at(-2)?.y ?? null;
	const change = latest != null && previous ? latest - previous : null;
	const target =
		sug.kind === "first"
			? null
			: `${sug.weight != null && !secs ? (ex.progression === "bodyweight" ? (sug.weight ? `+${fmtKg(sug.weight)} · ` : "BW · ") : `${fmtKg(sug.weight)} · `) : ""}${sug.target}`;

	return (
		<>
			<PageHeader title={name} back onBack={back} settings={false} />
			<div className="flex flex-col gap-5">
				{hydrated && target ? (
					<section
						aria-label="Next session"
						className={cn(
							"rounded-3xl px-4 py-3.5",
							sug.kind === "stalled"
								? "bg-warning/10 ring-1 ring-warning/30"
								: CARD,
						)}
					>
						<p className="text-muted-foreground text-xs">Next session</p>
						<p className="font-semibold text-lg tabular-nums">{target}</p>
						<p className="text-muted-foreground text-sm">{sug.reason}</p>
					</section>
				) : null}

				<Group label={secs ? "Longest hold" : "Estimated 1-rep max"}>
					<div className={cn(CARD, "flex flex-col gap-3 p-4")}>
						{!hydrated ? (
							<div className="h-40" />
						) : points.length ? (
							<>
								<div className="flex flex-wrap items-baseline gap-x-3">
									<span className="font-semibold text-3xl tabular-nums">
										{latest == null ? "–" : fmtNum(latest)}{" "}
										{secs ? "s" : unit()}
									</span>
									<span className="text-muted-foreground text-sm tabular-nums">
										latest
										{change != null
											? ` · ${change > 0 ? "+" : change < 0 ? "−" : "±"}${fmtNum(Math.abs(change), 1)} since the session before`
											: ""}
									</span>
								</div>
								{stalled ? (
									<p className="rounded-2xl bg-warning/10 px-3 py-2.5 text-sm ring-1 ring-warning/30">
										<strong>Stalled:</strong> no better in {stallRule().after}{" "}
										sessions.
										{stallRule().swap
											? " Your plan then switches the exercise: the workout offers it."
											: ""}
									</p>
								) : null}
								{points.length > 1 ? (
									<LineChart
										points={points}
										unit={secs ? "s" : unit()}
										format={(v) => fmtFixed(v)}
										title={`${name}, estimated 1-rep max per session`}
									/>
								) : (
									<p className="text-muted-foreground text-sm">
										The trend line appears after your second session.
									</p>
								)}
								{!secs ? (
									<p className="text-muted-foreground text-xs">
										Estimated with the Epley formula from your best set of each
										session. A calculation, not a test.
									</p>
								) : null}
							</>
						) : (
							<p className="text-muted-foreground text-sm">
								No session logged yet. Your numbers show up here after your
								first workout.
							</p>
						)}
					</div>
				</Group>

				{sessions.length ? (
					<Group label="History">
						<ul className={LIST}>
							{[...sessions].reverse().map((s) => (
								<li key={s.workoutId}>
									<Link
										to="/workout/$id"
										params={{ id: s.workoutId }}
										className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
									>
										<span className="w-16 shrink-0 text-muted-foreground text-sm tabular-nums">
											{short(s.date)}
										</span>
										<span className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1 text-sm tabular-nums">
											{s.sets.map((x) => (
												<span
													key={x.id}
													className={cn(x === s.top && "font-semibold")}
												>
													{fmtSet(x, ex)}
													{x.rir != null ? (
														<span className="text-muted-foreground">
															{" "}
															@{x.rir}
														</span>
													) : null}
												</span>
											))}
										</span>
										{s.deload ? (
											<span className="text-muted-foreground text-xs">
												deload
											</span>
										) : null}
									</Link>
								</li>
							))}
						</ul>
						<p className="px-4 text-muted-foreground text-xs">
							@ = reps in reserve. Bold: best set.
						</p>
					</Group>
				) : null}

				<Guide ex={ex} />
				<AskCoach name={name} />
			</div>
		</>
	);
}

/** The rest countdown, small, for the cue sheet that covers the rest bar. */
function RestChip() {
	const rest = useRest();
	const now = useNow(500);
	if (!rest) return null;
	const left = Math.max(0, Math.ceil((rest.endsAt - now) / 1000));
	return (
		<span className="ml-2 rounded-full bg-muted px-2.5 py-1 font-semibold text-foreground tabular-nums">
			Rest {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
		</span>
	);
}
