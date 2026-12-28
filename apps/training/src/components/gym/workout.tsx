// The logger. One card per exercise, one card on screen: swipe sideways (or the arrows, the steps,
// the card's Next button) to move between exercises, and the screen moves on by itself once an
// exercise's last set is ticked and its rest is over. On each card: today's target from the
// plan's progression rule, last time's numbers on each row, big inputs whose suggestions are placeholders, a
// tick that commits the row and starts the rest timer.

import { pageScroller } from "@lifewright/ui/app-shell";
import { Button, ButtonBase } from "@lifewright/ui/button";
import {
	Carousel,
	CarouselContent,
	CarouselItem,
	useCarouselPages,
} from "@lifewright/ui/carousel";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@lifewright/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { InputBase } from "@lifewright/ui/input";
import { PageHeader } from "@lifewright/ui/page-header";
import { toast } from "@lifewright/ui/sonner";
import { TextareaBase } from "@lifewright/ui/textarea";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import {
	ArrowRightIcon,
	ArrowRightLeftIcon,
	ArrowUpIcon,
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	EllipsisVerticalIcon,
	InfoIcon,
	MinusIcon,
	NotebookPenIcon,
	PlusIcon,
	RepeatIcon,
	SparklesIcon,
	Trash2Icon,
	TriangleAlertIcon,
	TrophyIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { allDone, nextTodo, openIndex } from "#/gym/cards";
import {
	dayPlan,
	fmtKg,
	fmtSet,
	fmtW,
	hintsFor,
	lastSession,
	prsIn,
	type Suggestion,
	suggestFor,
	tickSet,
	workSets,
} from "#/gym/logic";
import { toKg, unit } from "#/gym/measure";
import {
	dayOfWorkout,
	lighterWeekText,
	type PlanExercise,
	planFor,
} from "#/gym/program";
import {
	addSet,
	deleteWorkout,
	finishWorkout,
	getBook,
	removeSet,
	reopenWorkout,
	setAssisted,
	setEntryNote,
	startRest,
	swapExercise,
	undoable,
	updateSet,
	useBook,
	useHydrated,
	useRest,
} from "#/gym/store";
import type { EntryLog, SetLog, Workout } from "#/gym/types";
import { joinedTo } from "#/gym/workout-merge";
import { useCoach } from "#/lib/coach";

import { withDay } from "./dates";
import { scrollBehavior } from "./day-strip";
import { ExerciseSheet } from "./exercise";
import { CARD } from "./group";
import { SyncBadge, useNow } from "./live";

const NUM = /^\d+([.,]\d+)?$/;
/** What was typed as a weight, in kilos. */
const parseWeight = (t: string) =>
	NUM.test(t.trim()) ? toKg(Number(t.trim().replace(",", "."))) : null;

const fmtDuration = (ms: number) => {
	const m = Math.max(0, Math.floor(ms / 60000));
	return m >= 60
		? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`
		: `${m} min`;
};

/** Sets of a workout with a weight or reps typed but never ticked. */
const filledUnticked = (w: Workout) =>
	w.entries.reduce(
		(n, e) =>
			n +
			e.sets.filter((s) => !s.done && (s.reps != null || s.w != null)).length,
		0,
	);

/** Run a change that loses typed data, with an Undo in a toast. */
function withUndo(w: Workout, message: string, change: () => void) {
	const undo = undoable(w.id, change);
	toast(message, { action: { label: "Undo", onClick: undo } });
}

export function WorkoutScreen({ id }: { id: string }) {
	const book = useBook();
	const hydrated = useHydrated();
	const navigate = useNavigate();
	// started on two devices: the one workout they were joined into
	const w = joinedTo(book.workouts, id);
	const [info, setInfo] = useState<{
		ex: PlanExercise;
		name: string;
	} | null>(null);
	useWakeLock(Boolean(w && !w.endedAt && !w.deleted));

	if (!hydrated)
		return <p className="py-10 text-center text-muted-foreground">Loading…</p>;
	if (!w || w.deleted)
		return (
			<div className="flex flex-col items-center gap-4 py-16 text-center">
				<p className="text-muted-foreground">
					This workout doesn’t exist anymore.
				</p>
				<Button
					variant="outline"
					className="h-11 px-5"
					onClick={() => navigate({ to: "/" })}
				>
					Back to Today
				</Button>
			</div>
		);
	return (
		<>
			<WorkoutHeader w={w} />
			{w.endedAt ? <Summary w={w} /> : null}
			{w.deload ? (
				<p className="mb-3 rounded-3xl bg-muted px-4 py-3 text-sm">
					<strong className="font-semibold">Lighter week:</strong>{" "}
					{lighterWeekText()}.
				</p>
			) : null}
			<Exercises
				// another workout in the same screen starts on its own card
				key={w.id}
				w={w}
				onInfo={(e, ex) => setInfo({ ex, name: e.name })}
			/>
			<Footer w={w} />
			<ExerciseSheet target={info} onClose={() => setInfo(null)} />
		</>
	);
}

/** The exercises, one card on screen: the steps and arrows above, the cards in a carousel. */
function Exercises({
	w,
	onInfo,
}: {
	w: Workout;
	onInfo: (e: EntryLog, ex: PlanExercise) => void;
}) {
	const n = w.entries.length;
	// the card on screen, from 1
	const [start] = useState(() => openIndex(w) + 1);
	const pages = useCarouselPages(start);
	const { show } = pages;
	const within = (p: number) => Math.min(Math.max(p, 1), Math.max(n, 1));
	const at = within(pages.page);
	// the step marked above: it turns with the swipe, before the card comes to rest
	const step = within(pages.near);
	const cur = w.entries[at - 1];
	const section = useRef<HTMLElement>(null);
	useAutoNext(w, cur, show);
	// a card reached from the bottom of a long one: back to the top of the cards
	const shown = useRef(at);
	useEffect(() => {
		if (shown.current === at) return;
		shown.current = at;
		const el = section.current;
		if (el && pageScroller() && el.getBoundingClientRect().top < 0)
			el.scrollIntoView({ block: "start", behavior: scrollBehavior() });
	}, [at]);
	if (!cur) return null;
	return (
		<section
			ref={section}
			aria-label="Exercises"
			className="flex flex-col gap-2"
		>
			<div className="flex items-center">
				<Button
					variant="ghost"
					size="icon"
					className="size-11 shrink-0"
					aria-label="Previous exercise"
					disabled={step === 1}
					onClick={() => show(step - 1)}
				>
					<ChevronLeftIcon />
				</Button>
				<ol className="flex min-w-0 flex-1 items-center justify-center">
					{w.entries.map((e, i) => {
						const done = e.sets.filter((s) => s.done).length;
						return (
							<li key={e.id} className="min-w-0 max-w-12 flex-1">
								<ButtonBase
									type="button"
									aria-current={i + 1 === step ? "step" : undefined}
									aria-label={`Exercise ${i + 1}, ${e.name}, ${done} of ${e.sets.length} sets done`}
									onClick={() => show(i + 1)}
									className="group/step flex h-11 w-full items-center px-0.5 outline-none"
								>
									<span
										className={cn(
											"h-1.5 w-full rounded-full transition-colors group-focus-visible/step:ring-2 group-focus-visible/step:ring-foreground group-focus-visible/step:ring-offset-2 group-focus-visible/step:ring-offset-background",
											allDone(e)
												? "bg-success"
												: done
													? "bg-success/40"
													: "bg-border",
											i + 1 === step && "h-2.5 ring-2 ring-foreground",
										)}
									/>
								</ButtonBase>
							</li>
						);
					})}
				</ol>
				<Button
					variant="ghost"
					size="icon"
					className="size-11 shrink-0"
					aria-label="Next exercise"
					disabled={step === n}
					onClick={() => show(step + 1)}
				>
					<ChevronRightIcon />
				</Button>
			</div>
			<Carousel
				aria-label="Exercises"
				{...pages.carousel}
				page={at}
				// the button that turned the page (a card's Next, a tick before the move on) is on
				// the card left: the focus follows to the card that came in
				onPageChangeComplete={(p) => {
					const to = w.entries[p - 1]?.id;
					const from = document.activeElement?.closest("[data-entry]");
					if (!to || !from || from.getAttribute("data-entry") === to) return;
					section.current
						?.querySelector<HTMLElement>(`[data-entry="${to}"] button`)
						?.focus({ preventScroll: true });
				}}
			>
				{/* out to the edges of the screen: a card leaves by the edge, with the page's side
					    margins between two cards */}
				<CarouselContent
					autoHeight
					viewportClassName="-mx-[var(--gutter)]"
					className="ml-0"
				>
					{w.entries.map((e, i) => (
						<CarouselItem
							key={e.id}
							aria-label={`Exercise ${i + 1} of ${n}, ${e.name}`}
							// a pixel above and below for the card's outline
							className="px-[var(--gutter)] py-px"
						>
							<EntryCard
								w={w}
								e={e}
								index={i}
								onInfo={(ex) => onInfo(e, ex)}
								next={w.entries[i + 1]?.name}
								onNext={() => show(i + 2)}
							/>
						</CarouselItem>
					))}
				</CarouselContent>
			</Carousel>
		</section>
	);
}

/**
 * Moves to the next exercise once the one on screen is finished: its last set ticked while its card
 * was showing, and the rest that followed over (or skipped). Not while a field of the card has the
 * focus (a number being fixed), nor on a saved workout.
 */
function useAutoNext(
	w: Workout,
	cur: EntryLog | undefined,
	show: (page: number) => void,
) {
	const rest = useRest();
	const id = cur?.id ?? null;
	const done = cur ? allDone(cur) : false;
	const open = !w.endedAt;
	// the exercise just finished on screen, waiting for its rest
	const [armed, setArmed] = useState<string | null>(null);
	const seen = useRef<{ id: string | null; done: boolean }>({ id, done });
	useEffect(() => {
		const before = seen.current;
		seen.current = { id, done };
		if (!open || !id || before.id !== id || !done) setArmed(null);
		else if (!before.done) setArmed(id);
	}, [id, done, open]);
	const endsAt = rest?.endsAt;
	const workout = w.id;
	useEffect(() => {
		if (!armed) return;
		// a moment to see the tick, even with no rest to wait for
		const wait = Math.max(endsAt ? endsAt - Date.now() : 0, 600);
		const timer = setTimeout(() => {
			setArmed(null);
			const field = document.activeElement;
			if (
				field instanceof HTMLElement &&
				field.matches("input, textarea") &&
				field.closest(`[data-entry="${armed}"]`)
			)
				return;
			const next = nextTodo(getBook().workouts[workout], armed);
			if (next != null) show(next + 1);
		}, wait);
		return () => clearTimeout(timer);
	}, [armed, endsAt, workout, show]);
}

/** Keep the screen on during a workout, where the browser allows it. */
function useWakeLock(on: boolean) {
	useEffect(() => {
		if (!on || !("wakeLock" in navigator)) return;
		let lock: WakeLockSentinel | null = null;
		const take = () => {
			if (document.visibilityState === "visible")
				navigator.wakeLock
					.request("screen")
					.then((l) => {
						lock = l;
					})
					.catch(() => {});
		};
		take();
		document.addEventListener("visibilitychange", take);
		return () => {
			document.removeEventListener("visibilitychange", take);
			void lock?.release().catch(() => {});
		};
	}, [on]);
}

function WorkoutHeader({ w }: { w: Workout }) {
	const now = useNow(15000);
	const navigate = useNavigate();
	const router = useRouter();
	const canGoBack = useCanGoBack();
	// the day as planned when this workout started
	const day = dayOfWorkout(w) ?? dayPlan(w.dayId);
	const done = w.entries.reduce(
		(n, e) => n + e.sets.filter((s) => s.done).length,
		0,
	);
	const total = w.entries.reduce((n, e) => n + e.sets.length, 0);
	return (
		<PageHeader
			title={day.name}
			back
			// history may lead to the Coach or History: name the place only when it is known
			backLabel={canGoBack ? "Back" : "Back to Today"}
			onBack={() =>
				canGoBack ? router.history.back() : void navigate({ to: "/" })
			}
			settings={false}
			description={
				<span className="flex items-center gap-2 tabular-nums">
					<span>
						{w.endedAt ? withDay(w.date) : fmtDuration(now - w.startedAt)}
					</span>
					<span aria-hidden="true">·</span>
					<span>
						{done}/{total} set{total === 1 ? "" : "s"}
					</span>
					<span className="min-w-0 truncate">
						<SyncBadge />
					</span>
				</span>
			}
			actions={!w.endedAt ? <FinishButton w={w} /> : null}
		/>
	);
}

function FinishButton({ w, big }: { w: Workout; big?: boolean }) {
	const navigate = useNavigate();
	const [open, setOpen] = useState(false);
	const pending = w.entries.reduce(
		(n, e) => n + e.sets.filter((s) => !s.done).length,
		0,
	);
	const done = w.entries.reduce(
		(n, e) => n + e.sets.filter((s) => s.done).length,
		0,
	);
	const filled = filledUnticked(w);
	const finish = () => {
		finishWorkout(w.id);
		setOpen(false);
		pageScroller()?.scrollTo({ top: 0 });
	};
	const tickFilledAndFinish = () => {
		const book = getBook();
		const day = dayOfWorkout(w);
		for (const e of w.entries) {
			const ex = planFor(e.key, e.name, day);
			if (!ex) continue;
			const last = lastSession(book, e.name, w.id);
			const sug = suggestFor(book, e.key, e.name, {
				deload: w.deload,
				exclude: w.id,
				day,
			});
			e.sets.forEach((s, i) => {
				if (s.done || (s.reps == null && s.w == null)) return;
				const saved = tickSet(e, i, ex, sug, last?.sets);
				// a weight that nothing says stays empty: the reps typed are kept
				updateSet(
					w.id,
					e.id,
					s.id,
					typeof saved === "string" ? { done: true } : saved,
				);
			});
		}
		finish();
	};
	return (
		<>
			<Button
				size={big ? "lg" : "default"}
				// one filled button at a time: a card's Next while sets are left, Finish once all are ticked
				variant={!pending ? "default" : "outline"}
				className={cn(
					"shrink-0 font-semibold",
					big ? "h-13 w-full text-base" : "h-11 px-4",
				)}
				onClick={() => (pending || !done ? setOpen(true) : finish())}
			>
				Finish
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>
							{done || filled ? "Finish the workout?" : "No set ticked yet"}
						</DialogTitle>
						<DialogDescription>
							{filled
								? `${filled} set${filled > 1 ? "s have" : " has"} reps typed but no tick. Only ticked sets are saved.`
								: done
									? `${pending} set${pending > 1 ? "s are" : " is"} not ticked and will be dropped.`
									: "Tick the sets you did, or discard this workout."}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<DialogClose render={<Button variant="outline" className="h-11" />}>
							Keep logging
						</DialogClose>
						{filled ? (
							<Button className="h-11" onClick={tickFilledAndFinish}>
								Tick {filled} and finish
							</Button>
						) : done ? (
							<Button className="h-11" onClick={finish}>
								Finish
							</Button>
						) : (
							<Button
								variant="destructive"
								className="h-11"
								onClick={() => {
									deleteWorkout(w.id);
									void navigate({ to: "/" });
								}}
							>
								Discard workout
							</Button>
						)}
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}

function Summary({ w }: { w: Workout }) {
	const book = useBook();
	const prs = useMemo(() => prsIn(book, w), [book, w]);
	const sets = w.entries.reduce((n, e) => n + workSets(e).length, 0);
	const title = useRef<HTMLHeadingElement>(null);
	// the Finish button that had focus is gone: focus (and the screen reader) land on the result
	useEffect(() => title.current?.focus({ preventScroll: true }), []);
	return (
		<section className={cn(CARD, "mb-4 p-4")} aria-labelledby="summary-title">
			<h2
				id="summary-title"
				ref={title}
				tabIndex={-1}
				className="font-semibold text-lg outline-none"
			>
				Workout saved
			</h2>
			<dl className="mt-3 grid grid-cols-3 gap-2 text-center">
				<Stat
					label="Duration"
					value={w.endedAt ? fmtDuration(w.endedAt - w.startedAt) : "–"}
				/>
				<Stat label="Hard sets" value={String(sets)} />
				<Stat label="PRs" value={String(prs.length)} />
			</dl>
			{prs.length ? (
				<ul className="mt-3 flex flex-col gap-1.5">
					{prs.map((p) => (
						<li key={p.name} className="flex items-center gap-2 text-sm">
							<TrophyIcon className="size-4 text-warning" aria-hidden="true" />
							<span className="font-medium">{p.name}</span>
							<span className="text-muted-foreground tabular-nums">
								{fmtSet(
									p.set,
									planFor(
										w.entries.find((e) => e.name === p.name)?.key ?? "",
										p.name,
									),
								)}
							</span>
						</li>
					))}
				</ul>
			) : null}
			<p className="mt-3 text-muted-foreground text-sm">
				Fix a number below if needed. Changes save on their own.
			</p>
		</section>
	);
}

function Stat({ label, value }: { label: string; value: string }) {
	return (
		<div className="flex flex-col-reverse rounded-2xl bg-muted px-2 py-2.5">
			<dt className="text-muted-foreground text-xs">{label}</dt>
			<dd className="font-semibold text-lg tabular-nums">{value}</dd>
		</div>
	);
}

const KIND: Record<
	Suggestion["kind"],
	{ icon: typeof ArrowUpIcon; cls: string; box?: string }
> = {
	up: { icon: ArrowUpIcon, cls: "text-success" },
	same: { icon: ArrowRightIcon, cls: "text-muted-foreground" },
	first: { icon: SparklesIcon, cls: "text-primary-strong" },
	assist: { icon: InfoIcon, cls: "text-warning" },
	deload: { icon: MinusIcon, cls: "text-primary-strong" },
	stalled: {
		icon: TriangleAlertIcon,
		cls: "text-warning",
		box: "bg-warning/10 ring-1 ring-warning/30",
	},
};

function EntryCard({
	w,
	e,
	index,
	onInfo,
	next,
	onNext,
}: {
	w: Workout;
	e: EntryLog;
	index: number;
	onInfo: (ex: PlanExercise) => void;
	/** the exercise after this one, if any */
	next?: string;
	onNext: () => void;
}) {
	const book = useBook();
	// the slot as planned when this workout started, even if the plan changed since
	const day = dayOfWorkout(w);
	const ex = planFor(e.key, e.name, day);
	const [noteOpen, setNoteOpen] = useState(Boolean(e.note));
	const { held } = useCoach();
	const last = useMemo(
		() => lastSession(book, e.name, w.id),
		[book, e.name, w.id],
	);
	const sug = useMemo(
		() =>
			suggestFor(book, e.key, e.name, { deload: w.deload, exclude: w.id, day }),
		[book, e.key, e.name, w.deload, w.id, day],
	);
	if (!ex) return null;
	const K = KIND[sug.kind];
	const secs = ex.unit === "secs";
	const bw = ex.progression === "bodyweight";
	const finished = allDone(e);
	const anyDone = e.sets.some((s) => s.done);
	const lastUndone = [...e.sets].reverse().find((s) => !s.done);
	const main = planFor(e.key, undefined, day);
	const swapName = e.name === main?.name ? main?.alt.name : main?.name;
	const sugWeight =
		sug.weight == null || secs
			? ""
			: bw
				? sug.weight
					? `${sug.weight > 0 ? "+" : "assist "}${fmtKg(Math.abs(sug.weight))} · `
					: "Bodyweight · "
				: `${fmtKg(sug.weight)} · `;

	return (
		<div
			data-entry={e.id}
			// looked up by the move to the next exercise
			className={cn(CARD, finished && "ring-success/50")}
		>
			<div className="flex items-start gap-1 py-2 pr-1 pl-4">
				<ButtonBase
					type="button"
					onClick={() => onInfo(ex)}
					aria-haspopup="dialog"
					className="flex min-w-0 flex-1 flex-col items-start gap-0.5 py-1.5 text-left"
				>
					<span className="flex items-center gap-2">
						<span className="text-muted-foreground text-xs tabular-nums">
							{index + 1}
						</span>
						<span className="font-semibold text-[17px] leading-tight">
							{e.name}
						</span>
						<InfoIcon
							className="size-4 shrink-0 text-muted-foreground"
							aria-hidden="true"
						/>
						{finished ? (
							<>
								<CheckIcon className="size-4 text-success" aria-hidden="true" />
								<span className="sr-only">, all sets done</span>
							</>
						) : null}
					</span>
					<span className="text-muted-foreground text-xs">
						<span className="whitespace-nowrap">
							{ex.sets} × {secs ? "max hold" : `${ex.repMin}–${ex.repMax}`}
						</span>{" "}
						· {ex.effort} ·{" "}
						<span className="whitespace-nowrap">rest {restLabel(ex.rest)}</span>
					</span>
				</ButtonBase>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								variant="ghost"
								size="icon"
								className="size-11 shrink-0 text-muted-foreground"
								aria-label={`Options for ${e.name}`}
							/>
						}
					>
						<EllipsisVerticalIcon />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="min-w-60">
						<DropdownMenuGroup>
							<DropdownMenuItem className="h-11" onClick={() => onInfo(ex)}>
								<InfoIcon />
								{held ? "The cue and the source" : "The cue and the plan"}
							</DropdownMenuItem>
							{!w.endedAt && swapName ? (
								<DropdownMenuItem
									className="h-11"
									onClick={() =>
										withUndo(w, `Swapped for ${swapName}`, () =>
											swapExercise(w.id, e.id),
										)
									}
								>
									<ArrowRightLeftIcon />
									{anyDone
										? `Swap the rest for ${swapName}`
										: `Swap for ${swapName}`}
								</DropdownMenuItem>
							) : null}
							<DropdownMenuItem
								className="h-11"
								onClick={() => setNoteOpen(true)}
							>
								<NotebookPenIcon />
								Add a note
							</DropdownMenuItem>
							{!w.endedAt && e.sets.length > 1 && lastUndone ? (
								<DropdownMenuItem
									className="h-11"
									onClick={() =>
										withUndo(w, "Set removed", () =>
											removeSet(w.id, e.id, lastUndone.id),
										)
									}
								>
									<MinusIcon />
									Remove an unticked set
								</DropdownMenuItem>
							) : null}
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>

			{!w.endedAt ? (
				<div
					className={cn(
						"mx-3 mb-2 flex items-start gap-2 rounded-2xl bg-muted px-3 py-2.5",
						K.box,
					)}
				>
					<K.icon
						className={cn("mt-0.5 size-4 shrink-0", K.cls)}
						aria-hidden="true"
					/>
					<div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm leading-snug">
						<p>
							<span className="font-semibold">
								{sugWeight}
								{sug.target}
							</span>
							<span className="block text-muted-foreground">{sug.reason}</span>
						</p>
						{sug.swapTo && !anyDone ? (
							<Button
								variant="outline"
								className="h-auto min-h-11 self-start whitespace-normal px-4 py-2 text-left"
								onClick={() =>
									withUndo(w, `Switched to ${sug.swapTo}`, () =>
										swapExercise(w.id, e.id, sug.swapTo),
									)
								}
							>
								<RepeatIcon data-icon="inline-start" /> Switch to {sug.swapTo}
							</Button>
						) : null}
					</div>
				</div>
			) : null}

			{e.swapped && ex.main ? (
				<p className="mx-4 mb-2 text-muted-foreground text-xs">
					In place of {ex.main} today.
				</p>
			) : null}

			<div className="px-2 pb-2">
				<div
					className="grid grid-cols-[1.5rem_minmax(0,1fr)_4.25rem_3.25rem_2.75rem_3rem] items-center gap-1 px-1 pb-1 font-medium text-muted-foreground text-xs"
					aria-hidden="true"
				>
					<span className="text-center">Set</span>
					<span>Last</span>
					<span className="text-center">
						{bw ? `${e.assisted ? "−" : "+"}${unit()}` : unit()}
					</span>
					<span className="text-center">{secs ? "Sec" : "Reps"}</span>
					<span className="text-center">RIR</span>
					<span className="text-center">Done</span>
				</div>
				<ul className="flex flex-col gap-1">
					{e.sets.map((s, i) => (
						<SetRow
							key={s.id}
							w={w}
							e={e}
							s={s}
							i={i}
							ex={ex}
							prev={last?.sets[i] ?? null}
							lastSets={last?.sets}
							sug={sug}
						/>
					))}
				</ul>
				<div className="mt-1 flex flex-wrap items-center gap-2 px-1">
					{!w.endedAt ? (
						<Button
							variant="ghost"
							className="h-11 text-muted-foreground"
							onClick={() => addSet(w.id, e.id)}
						>
							<PlusIcon data-icon="inline-start" /> Add set
						</Button>
					) : null}
					{bw && !w.endedAt ? (
						<Toggle
							pressed={Boolean(e.assisted)}
							// flips the sign of the weights not ticked yet
							onPressedChange={(pressed) => setAssisted(w.id, e.id, pressed)}
							className={cn(
								"ml-auto h-11 rounded-full px-4 font-medium text-sm ring-1",
								e.assisted
									? "bg-foreground text-background ring-foreground"
									: "text-muted-foreground ring-border",
							)}
						>
							Assisted
						</Toggle>
					) : null}
				</div>
				{/* a note written elsewhere meanwhile (the assistant, another device) opens the field too */}
				{noteOpen || e.note ? <Note w={w} e={e} /> : null}
				{next ? (
					<Button
						// the way on once every set is ticked
						variant={finished && !w.endedAt ? "default" : "outline"}
						className="mt-2 h-12 w-full justify-between gap-2 px-4"
						onClick={onNext}
					>
						<span className="min-w-0 truncate">Next: {next}</span>
						<ArrowRightIcon data-icon="inline-end" />
					</Button>
				) : null}
			</div>
		</div>
	);
}

function Note({ w, e }: { w: Workout; e: EntryLog }) {
	const stored = e.note ?? "";
	const [text, setText] = useState(stored);
	// the note changed in the logbook: what was typed here comes back trimmed and stays as typed,
	// anything else was written elsewhere (the assistant, another device) and replaces the field
	const [seen, setSeen] = useState(stored);
	if (stored !== seen) {
		setSeen(stored);
		if (stored !== text.trim()) setText(stored);
	}
	return (
		<label className="mt-1 flex flex-col gap-1 px-1">
			<span className="text-muted-foreground text-xs">Note</span>
			<TextareaBase
				value={text}
				rows={2}
				placeholder="Seat 4, felt it in the front delts…"
				// saved as you type: a locked phone never loses it
				onChange={(ev) => {
					setText(ev.target.value);
					setEntryNote(w.id, e.id, ev.target.value);
				}}
				className="w-full resize-none rounded-2xl bg-muted px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
			/>
		</label>
	);
}

const restLabel = ([a, b]: [number, number]) => {
	const f = (s: number) =>
		s % 60
			? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
			: `${s / 60}`;
	return a === b ? `${f(a)} min` : `${f(a)}–${f(b)} min`;
};

/**
 * A number field that keeps what is typed ("52." or "52,") while it has focus, and stores the parsed
 * value. A `decimal` one is a weight: shown and typed in the person's unit, stored in kilos. `sign` -1 stores the opposite (assisted weights); the field always shows the positive value.
 */
function NumInput({
	value,
	onValue,
	placeholder,
	label,
	decimal,
	sign = 1,
	inputRef,
}: {
	value: number | null;
	onValue: (v: number | null) => void;
	placeholder: string;
	label: string;
	decimal?: boolean;
	sign?: 1 | -1;
	inputRef?: React.Ref<HTMLInputElement>;
}) {
	const shown =
		value == null
			? ""
			: decimal
				? fmtW(Math.abs(value))
				: String(Math.abs(value));
	const [text, setText] = useState<string | null>(null);
	const parse = (t: string) =>
		decimal ? parseWeight(t) : /^\d+$/.test(t.trim()) ? Number(t.trim()) : null;
	const invalid =
		text != null &&
		text.trim() !== "" &&
		parse(text.replace(/[.,]$/, "")) == null;
	return (
		<InputBase
			ref={inputRef}
			inputMode={decimal ? "decimal" : "numeric"}
			enterKeyHint="next"
			autoComplete="off"
			aria-label={label}
			aria-invalid={invalid || undefined}
			className="h-11 w-full rounded-2xl bg-muted px-1 text-center font-semibold text-base tabular-nums outline-none ring-1 ring-input placeholder:font-normal placeholder:text-muted-foreground placeholder:italic focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring aria-invalid:ring-2 aria-invalid:ring-destructive"
			value={text ?? shown}
			placeholder={placeholder}
			onFocus={(ev) => {
				setText(shown);
				ev.target.select();
			}}
			onChange={(ev) => {
				const t = ev.target.value;
				setText(t);
				if (t.trim() === "") onValue(null);
				else {
					const n = parse(t);
					if (n != null) onValue(n * sign);
				}
			}}
			onBlur={() => {
				if (text != null && text.trim() !== "") {
					const n = parse(text.replace(/[.,]$/, ""));
					if (n != null) onValue(n * sign);
				}
				setText(null);
			}}
		/>
	);
}

function SetRow({
	w,
	e,
	s,
	i,
	ex,
	prev,
	lastSets,
	sug,
}: {
	w: Workout;
	e: EntryLog;
	s: SetLog;
	i: number;
	ex: PlanExercise;
	prev: SetLog | null;
	lastSets?: SetLog[];
	sug: Suggestion;
}) {
	const repsRef = useRef<HTMLInputElement>(null);
	const weightRef = useRef<HTMLInputElement>(null);
	const secs = ex.unit === "secs";
	const bw = ex.progression === "bodyweight";
	const h = hintsFor(e, i, ex, sug, prev, lastSets);
	const typo =
		s.w != null &&
		prev?.w != null &&
		prev.w > 0 &&
		Math.abs(s.w) > prev.w * 1.6;

	const tick = () => {
		// read the store, not the props: a field may have committed on blur a moment ago
		const cur = getBook().workouts[w.id]?.entries.find((x) => x.id === e.id);
		const set = cur?.sets.find((x) => x.id === s.id);
		if (!cur || !set) return;
		if (set.done) {
			// a saved workout: unticking takes the set out of the history, so it can be undone
			if (w.endedAt)
				return withUndo(w, "Set unticked: it no longer counts", () =>
					updateSet(w.id, e.id, s.id, { done: false }),
				);
			return updateSet(w.id, e.id, s.id, { done: false });
		}
		const saved = tickSet(cur, i, ex, sug, lastSets);
		if (saved === "reps") return repsRef.current?.focus();
		if (saved === "weight") {
			toast("Type the weight first");
			return weightRef.current?.focus();
		}
		updateSet(w.id, e.id, s.id, saved);
		const entries = w.entries;
		const k = entries.findIndex((x) => x.id === e.id);
		const nextInEntry = cur.sets.slice(i + 1).find((x) => !x.done);
		const nextEntry = entries
			.slice(k + 1)
			.find((x) => x.sets.some((y) => !y.done));
		if (nextInEntry || nextEntry)
			startRest(
				ex.rest[0],
				nextInEntry
					? `${e.name} · set ${i + 2} of ${cur.sets.length}`
					: `Next: ${nextEntry?.name}`,
			);
		navigator.vibrate?.(20);
	};

	const wHint =
		h.w == null ? unit() : bw && h.w === 0 ? "BW" : fmtW(Math.abs(h.w));

	return (
		<li>
			<div
				className={cn(
					"grid grid-cols-[1.5rem_minmax(0,1fr)_4.25rem_3.25rem_2.75rem_3rem] items-center gap-1 rounded-2xl px-1 py-0.5 transition-colors",
					s.done && "bg-success/10",
				)}
			>
				<span className="text-center font-semibold text-muted-foreground text-sm tabular-nums">
					{i + 1}
				</span>
				<ButtonBase
					type="button"
					disabled={!prev || s.done}
					onClick={() =>
						prev &&
						updateSet(w.id, e.id, s.id, {
							w: prev.w,
							reps: prev.reps,
							rir: prev.rir,
						})
					}
					className="h-11 truncate text-left text-sm tabular-nums disabled:cursor-default disabled:text-muted-foreground"
					aria-label={
						prev
							? `Last time ${fmtSet(prev, ex)}. Copy it to this set.`
							: "No previous set"
					}
				>
					{prev ? fmtSet(prev, ex).replace(" × ", "×") : "–"}
				</ButtonBase>
				{secs ? (
					<span
						className="text-center text-muted-foreground text-xs"
						aria-hidden="true"
					>
						–
					</span>
				) : (
					<NumInput
						inputRef={weightRef}
						decimal
						value={s.w}
						sign={e.assisted ? -1 : 1}
						onValue={(v) => updateSet(w.id, e.id, s.id, { w: v })}
						placeholder={wHint}
						label={`${e.name}, set ${i + 1}, ${bw ? (e.assisted ? "assistance" : "added weight") : "weight"} in ${unit()}`}
					/>
				)}
				<NumInput
					inputRef={repsRef}
					value={s.reps}
					onValue={(v) => updateSet(w.id, e.id, s.id, { reps: v })}
					placeholder={h.reps != null ? String(h.reps) : ""}
					label={`${e.name}, set ${i + 1}, ${secs ? "seconds" : "reps"}`}
				/>
				{secs ? (
					<span
						className="text-center text-muted-foreground text-xs"
						aria-hidden="true"
					>
						–
					</span>
				) : (
					<NumInput
						value={s.rir}
						onValue={(v) => updateSet(w.id, e.id, s.id, { rir: v })}
						placeholder={h.rir != null ? String(h.rir) : ""}
						label={`${e.name}, set ${i + 1}, reps in reserve`}
					/>
				)}
				<Toggle
					onPressedChange={tick}
					pressed={s.done}
					aria-label={`${e.name}, set ${i + 1} done`}
					className={cn(
						"grid h-11 w-full place-items-center rounded-2xl transition-colors",
						s.done
							? "bg-success-fill text-white"
							: "bg-muted text-muted-foreground hover:bg-secondary",
					)}
				>
					<CheckIcon className="size-5" strokeWidth={2.75} aria-hidden="true" />
				</Toggle>
			</div>
			{typo ? (
				<output className="flex items-center gap-1 px-8 pt-0.5 text-warning text-xs">
					<TriangleAlertIcon className="size-3.5" aria-hidden="true" /> Much
					heavier than last time ({fmtKg(prev?.w)}). Typo?
				</output>
			) : null}
		</li>
	);
}

function Footer({ w }: { w: Workout }) {
	const navigate = useNavigate();
	const [confirm, setConfirm] = useState(false);
	return (
		<div className="mt-6 flex flex-col gap-3">
			{!w.endedAt ? <FinishButton w={w} big /> : null}
			{w.endedAt ? (
				<Button
					className="h-13 font-semibold text-base"
					onClick={() => navigate({ to: "/" })}
				>
					Done
				</Button>
			) : null}
			{w.endedAt ? (
				<Button
					variant="outline"
					className="h-12"
					onClick={() => reopenWorkout(w.id)}
				>
					Reopen to add sets
				</Button>
			) : null}
			<Button
				variant="ghost"
				className="h-12 text-destructive"
				onClick={() => setConfirm(true)}
			>
				<Trash2Icon data-icon="inline-start" />
				{w.endedAt ? "Delete workout" : "Discard workout"}
			</Button>
			<Dialog open={confirm} onOpenChange={setConfirm}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>
							{w.endedAt ? "Delete this workout?" : "Discard this workout?"}
						</DialogTitle>
						<DialogDescription>
							Its sets will be removed from your history and progress.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<DialogClose render={<Button variant="outline" className="h-11" />}>
							Cancel
						</DialogClose>
						<Button
							variant="destructive"
							className="h-11"
							data-agent-confirm={
								w.endedAt
									? "Deletes this finished workout and its sets"
									: "Discards the workout in progress and its sets"
							}
							onClick={() => {
								const undo = undoable(w.id, () => deleteWorkout(w.id));
								void navigate({ to: "/" });
								toast(w.endedAt ? "Workout deleted" : "Workout discarded", {
									action: { label: "Undo", onClick: undo },
								});
							}}
						>
							{w.endedAt ? "Delete" : "Discard"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
