// The plan: the days of the week side by side in a swipeable row of cards, every exercise one tap from
// its page, and, one tab away each, the rules behind it (with the sets per muscle) and the other plans.

import { pageScroller } from "@lifewright/ui/app-shell";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { ButtonLink, Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	ChevronDownIcon,
	ChevronRightIcon,
	CircleAlertIcon,
	MessageSquareTextIcon,
	SparklesIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { words } from "#/gym/measure";
import {
	activePlan,
	cleanName,
	GOAL_LABEL,
	MUSCLE_LABEL,
	type Muscle,
	type PlanRule,
	type Ref,
	planLabel,
	plannedSets,
	rules,
	type StoredPlan,
} from "#/gym/program";
import { selectPlan, today, undoPlan, useBook, useHydrated } from "#/gym/store";
import { isStartingPlan } from "#/gym/templates";
import { send } from "#/lib/chat";
import { useCoach } from "#/lib/coach";
import { visitKey } from "#/lib/device-owner";
import {
	createThread,
	hydrate as hydrateThreads,
	useThreads,
} from "#/lib/store";

import {
	scrollBehavior,
	useDayLabels,
	WD,
	WDL,
	type WeekSlot,
	weekOf,
} from "./day-strip";
import { CARD, Group, LIST } from "./group";
import { SourceMoment, useSource } from "./source";
import { NoPlan, planStays, StartingPlans } from "./start-plan";

/** The conversation that opens on the card of its last plan (message.tsx reads it). */
export const REVEAL_PLAN_KEY = visitKey("reveal-plan");

/** Opens a new coach conversation that starts building a plan. */
export function useBuildPlan() {
	const navigate = useNavigate();
	const { held } = useCoach();
	return () => {
		const starter = held
			? `Let’s build a new training plan for me, based on what ${held.name} recommends.`
			: "Let’s build a new training plan for me.";
		// the chat history loads from the phone first, or the new thread would be dropped by it
		hydrateThreads();
		const t = createThread(starter);
		// open the conversation first, then ask: a page load during the navigation (a new version
		// of the app) would otherwise cut the request it had already started
		void navigate({
			to: "/coach/c/$threadId",
			params: { threadId: t.id },
		}).then(() => void send(t.id, starter));
	};
}

// focus stays on this screen after a switch: its heading names the plan now in use
const focusHeading = () =>
	requestAnimationFrame(() =>
		document.querySelector<HTMLElement>("h1")?.focus(),
	);

const TABS = [
	{ value: "days", label: "Days" },
	{ value: "rules", label: "Rules" },
	{ value: "plans", label: "Plans" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const TAB_VALUES = TABS.map((t) => t.value);

/** How a plan came to be, in a few words. */
const madeWith = (p: StoredPlan) =>
	isStartingPlan(p.id)
		? "an ordinary starting point"
		: p.threadId
			? "built with the coach"
			: "built with your assistant";

export function PlanScreen() {
	useBook(); // re-render when the plan in use changes
	const hydrated = useHydrated();
	const custom = activePlan();
	const [tab, setTab] = useScreenTab<Tab>("plan", TAB_VALUES, "days");
	return (
		<>
			<PageHeader
				title={custom ? cleanName(custom.name) : "Plan"}
				description={
					custom
						? `Plan${custom.version ? ` · version ${custom.version}` : ""}${custom.goal ? ` · goal: ${GOAL_LABEL[custom.goal]}` : ""} · ${madeWith(custom)}`
						: "Your days, the rules and your plans"
				}
			/>
			<ScreenTabs tabs={TABS} value={tab} onChange={setTab} label="Plan">
				<ScreenTabPanel value="days" className="pt-5">
					{hydrated && !custom ? (
						<NoPlan>
							<BuildRow />
						</NoPlan>
					) : (
						<Days />
					)}
				</ScreenTabPanel>
				<ScreenTabPanel value="rules" className="pt-5">
					<Rules />
				</ScreenTabPanel>
				<ScreenTabPanel value="plans" className="pt-5">
					<Plans />
				</ScreenTabPanel>
			</ScreenTabs>
		</>
	);
}

/**
 * The week as a horizontal pager of day cards (scroll snap, the next card peeking), with a row of day
 * pills above it that shows where you are and jumps to a day. Opens on today or the next session.
 */
function Days() {
	const book = useBook();
	const t = today();
	const { slots, next } = weekOf(book, t);
	const first =
		slots.find((s) => s.today) ??
		(next ? slots.find((s) => s.day.id === next.day.id) : undefined) ??
		slots[0];
	const [current, setCurrent] = useState<string | null>(null);
	const shown = current ?? first?.day.id;
	const pager = useRef<HTMLDivElement>(null);
	const pills = useRef<HTMLFieldSetElement>(null);
	const fit = useDayLabels(
		slots.map((s) => s.day),
		pills,
		3.75,
		0.25,
	);
	// the day a pill jumped to: the scroll on the way there does not move the pills
	const target = useRef<string | null>(null);
	// the days the pager was opened on: a plan loaded or switched later opens it again
	const opened = useRef("");
	const frame = useRef(0);
	const daysKey = slots.map((s) => s.day.id).join();
	useDayPins(pager, pills, daysKey);

	const cards = () =>
		Array.from(
			pager.current?.querySelectorAll<HTMLElement>("[data-day]") ?? [],
		);
	const scrollTo = (id: string, behavior: ScrollBehavior) => {
		const box = pager.current;
		const all = cards();
		const el = all.find((c) => c.dataset.day === id);
		if (!box || !el || !all[0]) return;
		box.scrollTo({ left: el.offsetLeft - all[0].offsetLeft, behavior });
	};
	// open on today or the next session, without animation (read once the plan has loaded)
	useEffect(() => {
		if (opened.current === daysKey || !first) return;
		opened.current = daysKey;
		setCurrent(null);
		scrollTo(first.day.id, "instant");
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- opens once per plan (`daysKey`); `first` and scrollTo are read at that moment only
	}, [daysKey]);

	const onScroll = () => {
		cancelAnimationFrame(frame.current);
		frame.current = requestAnimationFrame(() => {
			const box = pager.current;
			const all = cards();
			if (!box || !all[0]) return;
			const x = box.scrollLeft + all[0].offsetLeft;
			let near = all[0];
			for (const c of all)
				if (Math.abs(c.offsetLeft - x) < Math.abs(near.offsetLeft - x))
					near = c;
			const id = near.dataset.day ?? null;
			if (target.current) {
				if (id !== target.current) return;
				target.current = null;
			}
			setCurrent(id);
		});
	};
	const jump = (id: string) => {
		target.current = id;
		setCurrent(id);
		scrollTo(id, scrollBehavior());
		// a scroll that never reaches the card (already there) does not hold the pills
		setTimeout(() => {
			if (target.current === id) target.current = null;
		}, 1000);
	};

	if (!first) return null;
	return (
		<div className="flex flex-col gap-3">
			<fieldset
				ref={pills}
				className="-mx-4 -my-1 flex min-w-0 gap-1.5 overflow-x-auto border-0 px-4 py-1 [scrollbar-width:none]"
			>
				<legend className="sr-only">Go to day</legend>
				{slots.map((s) => {
					const on = s.day.id === shown;
					return (
						<ButtonBase
							key={s.day.id}
							type="button"
							onClick={() => jump(s.day.id)}
							aria-current={on ? "true" : undefined}
							aria-label={`${WDL[s.day.weekday]}, ${s.day.name}${s.today ? ", today" : ""}`}
							className={cn(
								// never narrower than its label: a label too long even at 11.5px widens its pill
								"flex h-12 min-w-fit flex-1 flex-col items-center justify-center rounded-full px-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
								on
									? "bg-primary-soft text-primary-strong"
									: "bg-muted text-muted-foreground hover:text-foreground",
							)}
						>
							<span className="font-medium text-xs leading-4">
								{s.today ? "Today" : WD[s.day.weekday]}
							</span>
							<span
								style={{ fontSize: fit.size[s.day.id] }}
								className={cn(
									"min-w-13 whitespace-nowrap text-center font-semibold text-[0.8125rem] leading-4",
									!on && "text-foreground",
								)}
							>
								{fit.label[s.day.id]}
							</span>
						</ButtonBase>
					);
				})}
			</fieldset>
			<section
				aria-label="Days of the plan"
				ref={pager}
				onScroll={onScroll}
				// the scroll box clips on every side: py-1 keeps the cards' top and bottom ring inside it
				className="-mx-4 -my-1 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto overscroll-x-contain px-4 py-1 scroll-px-4 [scrollbar-width:none]"
			>
				{slots.map((s) => (
					<DayCard key={s.day.id} slot={s} current={s.day.id === shown} />
				))}
			</section>
		</div>
	);
}

/**
 * The days under the pinned tabs. The pills fade out as they reach the tabs, so they never show as
 * a row of half words through the header's fade. Deep in a long day, its pills and title are gone:
 * each card shows a one line reminder of its day, pinned just under the tabs while the card's own
 * title is above them (a sticky row by hand: the pager scrolls sideways, so CSS sticky cannot hold
 * it vertically).
 */
function useDayPins(
	pager: React.RefObject<HTMLElement | null>,
	pills: React.RefObject<HTMLElement | null>,
	key: string,
) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the cards
	useEffect(() => {
		const box = pager.current;
		const page = pageScroller();
		if (!box || !page) return;
		let frame = 0;
		const place = () => {
			frame = 0;
			const tabs = page.querySelector("[data-pinned-tabs]");
			if (!tabs) return;
			const edge = tabs.getBoundingClientRect().bottom;
			// gone by the time their top is under the tabs, fully there 12px lower: at rest they sit
			// 16px under the tabs, so they are never dimmed before the page scrolls
			const row = pills.current;
			if (row) {
				const o = Math.min(
					1,
					Math.max(0, (row.getBoundingClientRect().top - edge) / 12),
				);
				row.style.opacity = o < 1 ? String(o) : "";
			}
			// a hair under the tabs, where the header's backdrop already hides the content
			const pin = edge + 4;
			for (const card of box.querySelectorAll<HTMLElement>("[data-day]")) {
				const bar = card.querySelector<HTMLElement>("[data-day-pin]");
				const title = card.querySelector<HTMLElement>("h2");
				if (!bar || !title) continue;
				const top = card.getBoundingClientRect().top;
				const y = Math.min(
					Math.max(0, pin - top),
					card.offsetHeight - bar.offsetHeight,
				);
				// on once the title has gone under, off before the card's end would lift it over the tabs
				const on =
					pin - top >= title.offsetTop + title.offsetHeight - 6 &&
					top + y >= pin - 1;
				bar.style.transform = `translateY(${y}px)`;
				if (on) bar.dataset.on = "";
				else delete bar.dataset.on;
			}
		};
		const queue = () => {
			if (!frame) frame = requestAnimationFrame(place);
		};
		place();
		page.addEventListener("scroll", queue, { passive: true });
		const ro = new ResizeObserver(queue);
		ro.observe(box);
		return () => {
			cancelAnimationFrame(frame);
			page.removeEventListener("scroll", queue);
			ro.disconnect();
		};
	}, [pager, pills, key]);
}

/** A day of the plan: its weekday, name and size, then each exercise, which opens its page. */
function DayCard({ slot: s, current }: { slot: WeekSlot; current: boolean }) {
	const d = s.day;
	const titleId = useId();
	const sets = d.exercises.reduce((n, e) => n + e.sets, 0);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a group of links, not of form controls
		<div
			role="group"
			aria-labelledby={titleId}
			data-day={d.id}
			className={cn(
				CARD,
				"relative flex w-[88%] only:w-full shrink-0 snap-start snap-always flex-col overflow-hidden transition-opacity duration-200 motion-reduce:transition-none",
				// the neighbours that peek in stay quiet, so their clipped edges do not read as content
				!current && "opacity-40",
			)}
		>
			{/* the day, pinned under the tabs once its title is scrolled away (useDayPins); seen only,
			    the heading below says it */}
			<div
				data-day-pin
				aria-hidden="true"
				className="pointer-events-none invisible absolute inset-x-0 top-0 z-[31] flex h-11 items-center gap-2 border-border border-b bg-card px-5 opacity-0 transition-opacity duration-150 data-[on]:visible data-[on]:opacity-100 motion-reduce:transition-none"
			>
				<span className="text-muted-foreground text-sm">{WDL[d.weekday]}</span>
				<span className="truncate font-semibold text-[15px]">{d.name}</span>
			</div>
			<div className="flex flex-col gap-0.5 px-5 pt-4 pb-3">
				{/* read once, in the heading */}
				<p
					aria-hidden="true"
					className="flex items-center gap-2 text-muted-foreground text-sm"
				>
					{WDL[d.weekday]}
					{s.today ? (
						<span className="rounded-full bg-primary-soft px-2.5 py-0.5 font-semibold text-primary-strong text-xs">
							Today
						</span>
					) : null}
					{s.optional ? <span>· optional</span> : null}
				</p>
				<h2
					id={titleId}
					className="font-semibold text-xl leading-tight tracking-tight"
				>
					<span className="sr-only">
						{WDL[d.weekday]}
						{s.today ? ", today" : ""}
						{s.optional ? ", optional" : ""},{" "}
					</span>
					{d.name}
				</h2>
				<p className="text-muted-foreground text-sm">
					{d.focus} · {d.exercises.length} exercises · {sets} sets
				</p>
			</div>
			<ol className="flex flex-col">
				{d.exercises.map((e) => (
					<li key={e.key} className="border-border border-t">
						<Link
							to="/exercise/$name"
							params={{ name: e.name }}
							className="flex min-h-12 items-center gap-3 py-2 pr-4 pl-5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 active:bg-muted"
						>
							{/* the name gets the whole width; sets, reps and effort go under it */}
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="font-medium text-[0.9375rem] leading-snug">
									{e.name}
								</span>
								<span className="line-clamp-2 text-muted-foreground text-xs tabular-nums">
									{e.sets} ×{" "}
									{e.unit === "secs"
										? `${e.repMin}–${e.repMax} s`
										: `${e.repMin}–${e.repMax}`}{" "}
									· {e.effort}
								</span>
							</span>
							<ChevronRightIcon
								className="size-4 shrink-0 text-muted-foreground"
								aria-hidden="true"
							/>
						</Link>
					</li>
				))}
			</ol>
		</div>
	);
}

/** The rules of the plan in use, with the app's checks against its numbers, then the sets per muscle. */
function Rules() {
	const planRules = rules();
	const checks = planRules.filter((r) => r.check).length;
	if (!planRules.length && !activePlan())
		return (
			<p className="px-4 py-6 text-center text-muted-foreground text-sm">
				The rules of your plan show up here once you have one.
			</p>
		);
	return (
		<div className="flex flex-col gap-6">
			<Group
				label="The rules of this plan"
				action={
					<span
						className={cn(
							"inline-flex items-center gap-1 text-xs",
							checks ? "font-medium text-foreground" : "text-muted-foreground",
						)}
					>
						{checks ? (
							<CircleAlertIcon
								className="size-3.5 shrink-0 text-warning"
								aria-hidden="true"
							/>
						) : null}
						{planRules.length} rules{checks ? ` · ${checks} to look at` : ""}
					</span>
				}
			>
				<ul className="flex flex-col gap-3">
					{planRules.map((r) => (
						<Rule key={r.title} rule={r} />
					))}
				</ul>
			</Group>
			<WeeklySets />
		</div>
	);
}

/** Planned hard sets per muscle per week, two columns in one compact card. */
function WeeklySets() {
	const plan = plannedSets();
	const muscles = (Object.keys(plan) as Muscle[]).sort(
		(a, b) => plan[b] - plan[a],
	);
	return (
		<Group label="Weekly sets">
			<div className={cn(CARD, "px-5 py-2")}>
				<dl className="grid grid-cols-2 gap-x-6 text-[0.9375rem]">
					{muscles.map((m) => (
						<div
							key={m}
							className="flex min-h-10 items-center justify-between gap-2 border-border border-b [&:nth-last-child(-n+2)]:border-b-0"
						>
							<dt className="truncate">{MUSCLE_LABEL[m]}</dt>
							<dd className="font-medium text-muted-foreground tabular-nums">
								{plan[m]}
								<span className="sr-only"> hard sets</span>
							</dd>
						</div>
					))}
				</dl>
			</div>
			<p className="px-4 text-muted-foreground text-xs leading-relaxed">
				Hard sets per muscle per week, every day of the plan.
			</p>
		</Group>
	);
}

/** The plan in use, building a new one with the coach, and the other plans built with it. */
function Plans() {
	const book = useBook();
	// the conversations on this device, read from storage after a reload of this screen
	const { threads } = useThreads();
	useEffect(() => hydrateThreads(), []);
	const saved = Object.values(book.plans ?? {})
		.filter((p) => !p.deleted && p.id !== book.settings.planId)
		.sort((a, b) => b.updatedAt - a.updatedAt);
	const [allSaved, setAllSaved] = useState(false);
	// how each saved plan reads next to the plan in use; two that still read alike get their time
	// to the second
	const when = (p: { updatedAt: number }, seconds = false) =>
		new Date(p.updatedAt).toLocaleString(words(), {
			day: "numeric",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
			...(seconds ? { second: "2-digit" } : {}),
		});
	const base = (p: (typeof saved)[number]) => `${planLabel(p)} · ${when(p)}`;
	const labelOf = (p: (typeof saved)[number]) =>
		saved.filter((x) => base(x) === base(p)).length > 1
			? `${planLabel(p)} · ${when(p, true)}`
			: base(p);
	const custom = activePlan();
	return (
		<div className="flex flex-col gap-6">
			<Group label="In use">
				<div className={cn(CARD, "flex flex-col gap-3 p-5")}>
					<p className="font-semibold">
						{custom ? cleanName(custom.name) : "No plan yet"}
					</p>
					{custom ? (
						<>
							<p className="text-sm leading-relaxed">
								{custom.summary ??
									(custom.threadId
										? "Built with the coach."
										: "Built with your assistant.")}{" "}
								<span className="text-muted-foreground">
									Since{" "}
									{new Date(custom.createdAt).toLocaleDateString(words(), {
										day: "numeric",
										month: "short",
									})}
									.
								</span>
							</p>
							<div className="flex flex-wrap gap-2">
								{custom.threadId &&
								threads.some((t) => t.id === custom.threadId) ? (
									<ButtonLink
										variant="outline"
										size="sm"
										className="pointer-coarse:h-11"
										to="/coach/c/$threadId"
										params={{ threadId: custom.threadId }}
										// the thread opens on this plan's card, not at its end
										onClick={() => {
											try {
												sessionStorage.setItem(REVEAL_PLAN_KEY, custom.id);
											} catch {}
										}}
									>
										<MessageSquareTextIcon data-icon="inline-start" />
										Open the conversation
									</ButtonLink>
								) : custom.threadId ? (
									<p className="w-full text-muted-foreground text-xs">
										Built in a conversation on another device.
									</p>
								) : null}
							</div>
						</>
					) : (
						<p className="text-muted-foreground text-sm leading-relaxed">
							Use one of those below, or make your own.
						</p>
					)}
				</div>
			</Group>

			<BuildRow />

			{saved.length ? (
				<Group label="Your other plans">
					<ul className={LIST}>
						{(allSaved ? saved : saved.slice(0, 3)).map((p) => (
							<li
								key={p.id}
								className="flex min-h-14 items-center gap-3 py-2.5 pr-3 pl-5"
							>
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="line-clamp-2 font-medium text-sm">
										{planLabel(p)}
									</span>
									<span className="text-muted-foreground text-xs">
										{p.days.length} days a week · saved{" "}
										{labelOf(p).split(" · ").pop()}
									</span>
									{p.summary ? (
										<span className="line-clamp-1 text-muted-foreground text-xs">
											{p.summary}
										</span>
									) : null}
								</span>
								<Button
									variant="outline"
									size="sm"
									className="pointer-coarse:h-11"
									aria-label={`Use ${planLabel(p)}`}
									onClick={() => {
										const prev = book.settings.planId;
										selectPlan(p.id);
										focusHeading();
										toast(`Now using “${planLabel(p)}”`, {
											id: "plan-switch",
											duration: 10000,
											action: {
												label: "Undo",
												onClick: () => {
													if (!undoPlan(p.id, prev)) planStays();
													focusHeading();
												},
											},
										});
									}}
								>
									Use
								</Button>
							</li>
						))}
					</ul>
					{saved.length > 3 ? (
						<ButtonBase
							type="button"
							onClick={() => setAllSaved((x) => !x)}
							aria-expanded={allSaved}
							className="min-h-11 self-start px-4 text-link text-sm"
						>
							{allSaved ? "Show fewer" : `Show all ${saved.length}`}
						</ButtonBase>
					) : null}
				</Group>
			) : null}

			<StartingPlans
				label="Ordinary starting points"
				hide={[custom?.id, ...saved.map((p) => p.id)]}
			/>
		</div>
	);
}

/** The way to a plan of their own: the conversation here when it is on, else their assistant (the Coach tab says
 * how it is connected). */
function BuildRow() {
	const { chat, held } = useCoach();
	const build = useBuildPlan();
	const row = cn(
		CARD,
		"flex min-h-16 w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted active:bg-muted",
	);
	const inside = (
		<>
			<SparklesIcon
				className="size-5 shrink-0 text-primary-strong"
				aria-hidden="true"
			/>
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="font-medium">
					Build a plan with {chat ? "the coach" : "your assistant"}
				</span>
				<span className="text-muted-foreground text-xs">
					A few questions,{" "}
					{held ? `what ${held.name} recommends` : "your exercises"}, you
					approve every detail
				</span>
			</span>
			<ChevronRightIcon
				className="size-4 shrink-0 text-muted-foreground"
				aria-hidden="true"
			/>
		</>
	);
	return chat ? (
		<ButtonBase type="button" onClick={build} className={row}>
			{inside}
		</ButtonBase>
	) : (
		<Link to="/coach" className={row}>
			{inside}
		</Link>
	);
}

function Rule({ rule }: { rule: PlanRule }) {
	const [open, setOpen] = useState(false);
	const checkId = useId();
	const bodyId = useId();
	const { held } = useCoach();
	const ref = held ? rule.ref : undefined;
	return (
		<li className={cn(CARD, "flex flex-col")}>
			<div className="relative flex items-start gap-3 px-5 py-4">
				<div className="flex min-w-0 flex-1 flex-col gap-1">
					{ref ? (
						// the title names the toggle; the whole card is its target (the ::after layer)
						<ButtonBase
							type="button"
							onClick={() => setOpen((o) => !o)}
							aria-expanded={open}
							// short name: the title (the body is its description)
							aria-label={`${rule.title}, where it comes from`}
							aria-describedby={rule.check ? `${bodyId} ${checkId}` : bodyId}
							className="text-left font-medium outline-none after:absolute after:inset-0 after:rounded-3xl focus-visible:after:outline-2 focus-visible:after:outline-ring"
						>
							{rule.title}
						</ButtonBase>
					) : (
						<p className="font-medium">{rule.title}</p>
					)}
					<p id={bodyId} className="text-muted-foreground text-sm leading-snug">
						{rule.body}
					</p>
				</div>
				{ref ? (
					<span
						aria-hidden="true"
						className="flex shrink-0 items-center gap-1 pt-0.5 text-link text-xs"
					>
						Source
						<ChevronDownIcon
							className={cn(
								"size-4 transition-transform motion-reduce:transition-none",
								open && "rotate-180",
							)}
						/>
					</span>
				) : null}
			</div>
			{rule.check ? (
				// the app's check of the rule against this plan's own numbers
				<p
					id={checkId}
					className="mx-5 mb-4 -mt-1 inline-flex self-start items-start gap-1.5 rounded-2xl bg-warning/10 px-2.5 py-1 font-medium text-foreground text-xs"
				>
					<CircleAlertIcon
						className="mt-0.5 size-3.5 shrink-0 text-warning"
						aria-hidden="true"
					/>
					<span>
						<span className="sr-only">Check: </span>
						{rule.check}
					</span>
				</p>
			) : null}
			{open && ref ? <RuleSource refv={ref} /> : null}
		</li>
	);
}

function RuleSource({ refv }: { refv: Ref }) {
	const source = useSource(refv);
	return (
		<div className="px-4 pb-4">
			{source ? (
				<SourceMoment source={source} />
			) : (
				<p className="px-1 text-muted-foreground text-sm">
					{source === undefined
						? "Loading…"
						: "The app no longer holds this statement, or is offline."}
				</p>
			)}
		</div>
	);
}
