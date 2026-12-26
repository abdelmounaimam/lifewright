// The body map of the Lifts tab: strength per muscle over 4 weeks, front and back. Each muscle of the
// drawing (body-figure.ts) and its chip below is coloured by its own trend (muscles.ts): green
// stronger, grey flat, red weaker, a dashed outline without data. On a phone the two sides are pages
// swiped sideways (a Front | Back control doubles the swipe); from 1024 px they stand side by side.
// Tapping a muscle opens its card: the trend over the last weeks and the lifts behind it.

import { Button, ButtonBase } from "@lifewright/ui/button";
import {
	Carousel,
	CarouselContent,
	CarouselItem,
	useCarouselPages,
} from "@lifewright/ui/carousel";
import { FigureMap } from "@lifewright/ui/figure-map";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { cn } from "@lifewright/ui/utils";
import { useRouter } from "@tanstack/react-router";
import {
	ArrowDownRightIcon,
	ArrowUpRightIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CircleDashedIcon,
	MinusIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ExerciseSummary } from "#/gym/logic";
import { type MuscleTrend, muscleTrends, type Tone } from "#/gym/muscles";
import { type Muscle, MUSCLE_LABEL } from "#/gym/program";
import { today } from "#/gym/store";

import { BODY, type FigureSide, SIDE_LABEL, SIDES } from "./body-figure";
import { LineChart } from "./chart";
import { CARD, LIST } from "./group";
import { LiftRow } from "./lift-row";

const ORDER = Object.keys(MUSCLE_LABEL) as Muscle[];

/**
 * The box around the body itself, the same for both sides, so the drawing's margins take no room on a
 * phone. Read from the silhouette's numbers: its paths hold absolute x,y pairs only (body-figure.ts).
 */
const VIEW_BOX = (() => {
	const xs: number[] = [];
	const ys: number[] = [];
	for (const s of SIDES)
		for (const path of BODY[s].outline)
			for (const [, x, y] of path.matchAll(
				/(-?\d*\.?\d+)[ ,]+(-?\d*\.?\d+)/g,
			)) {
				xs.push(Number(x));
				ys.push(Number(y));
			}
	const left = Math.min(...xs) - 2;
	const top = Math.min(...ys) - 2;
	return `${left} ${top} ${Math.max(...xs) + 2 - left} ${Math.max(...ys) + 2 - top}`;
})();

/** The fill and stroke of a muscle in the drawing, by tone. */
const REGION: Record<Tone, string> = {
	up: "fill-success stroke-card [stroke-width:1]",
	down: "fill-destructive stroke-card [stroke-width:1]",
	flat: "fill-muted-foreground/55 stroke-card [stroke-width:1]",
	none: "fill-card stroke-muted-foreground/70 [stroke-dasharray:3_2] [stroke-width:1]",
};
const TEXT: Record<Tone, string> = {
	up: "text-success",
	down: "text-destructive",
	flat: "text-muted-foreground",
	none: "text-muted-foreground",
};
const ICON: Record<Tone, typeof MinusIcon> = {
	up: ArrowUpRightIcon,
	down: ArrowDownRightIcon,
	flat: MinusIcon,
	none: CircleDashedIcon,
};
const READING: Record<Tone, string> = {
	up: "Getting stronger",
	flat: "Holding steady",
	down: "Going backwards",
	none: "Not enough sessions yet: a lift needs two sessions in 4 weeks",
};

/** "+6%", "0%", "−3%" (a real minus sign), "–" without data. */
function number(t: MuscleTrend) {
	if (t.percent == null) return "–";
	if (t.percent > 0) return `+${t.percent}%`;
	if (t.percent < 0) return `\u2212${-t.percent}%`;
	return "0%";
}

/** What a screen reader hears for a muscle: "Chest, up 6% over 4 weeks". */
function spoken(t: MuscleTrend) {
	const name = MUSCLE_LABEL[t.muscle];
	if (t.percent == null)
		return t.planned || t.lifts.length
			? `${name}, not enough sessions yet`
			: `${name}, no lift of your plan trains it`;
	if (t.percent === 0) return `${name}, flat over 4 weeks`;
	return `${name}, ${t.percent > 0 ? "up" : "down"} ${Math.abs(t.percent)}% over 4 weeks`;
}

export function MuscleMap({ list }: { list: ExerciseSummary[] }) {
	const t = today();
	const trends = useMemo(() => muscleTrends(list, t), [list, t]);
	const byMuscle = useMemo(
		() => new Map(trends.map((x) => [x.muscle, x])),
		[trends],
	);
	const [open, setOpen] = useState<Muscle | null>(null);
	const close = useCallback(() => setOpen(null), []);
	// the phone's page, from 1: Front, then Back
	const pages = useCarouselPages(1);
	const carousel = useRef<HTMLDivElement>(null);
	const side = (s: FigureSide, swiped: boolean) => (
		<Side
			side={s}
			byMuscle={byMuscle}
			selected={open}
			onSelect={setOpen}
			swiped={swiped}
		/>
	);
	return (
		<section
			aria-labelledby="muscle-map-title"
			className={cn(CARD, "flex flex-col gap-3 px-4 pt-3 pb-4")}
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex min-w-0 flex-col">
					<h2 id="muscle-map-title" className="font-semibold">
						Strength by muscle
					</h2>
					<span className="text-muted-foreground text-xs">last 4 weeks</span>
				</div>
				<Segmented
					label="Side of the body"
					value={SIDES[pages.near - 1]}
					options={SIDES.map((s) => ({ value: s, label: SIDE_LABEL[s] }))}
					onChange={(s) => pages.show(SIDES.indexOf(s) + 1)}
					className="w-36 shrink-0 lg:hidden"
				/>
			</div>
			<div ref={carousel} className="lg:hidden">
				<Carousel
					aria-label="Sides of the body"
					{...pages.carousel}
					// focus left on the page that went away follows to the one that came in
					onPageChangeComplete={(p) => {
						const to = SIDES[p - 1];
						const from = document.activeElement?.closest("[data-side]");
						if (!from || from.getAttribute("data-side") === to) return;
						carousel.current
							?.querySelector<HTMLElement>(`[data-side="${to}"] [data-region]`)
							?.focus({ preventScroll: true });
					}}
				>
					{/* out to the card's edges; the back has one more row of chips */}
					<CarouselContent
						autoHeight
						viewportClassName="-mx-4"
						className="ml-0"
					>
						{SIDES.map((s) => (
							<CarouselItem
								key={s}
								aria-label={SIDE_LABEL[s]}
								className="px-4 py-px"
							>
								{side(s, true)}
							</CarouselItem>
						))}
					</CarouselContent>
				</Carousel>
			</div>
			<div className="hidden grid-cols-2 gap-4 lg:grid">
				{SIDES.map((s) => (
					<div key={s} className="flex flex-col gap-2">
						<h3 className="text-center font-medium text-muted-foreground text-sm">
							{SIDE_LABEL[s]}
						</h3>
						{side(s, false)}
					</div>
				))}
			</div>
			<Legend />
			<p className="text-muted-foreground text-xs">
				The % is the change of your estimated 1-rep max over 4 weeks, averaged
				over the lifts that train the muscle.
			</p>
			<MuscleSheet
				muscle={open}
				byMuscle={byMuscle}
				onMove={setOpen}
				onClose={close}
			/>
		</section>
	);
}

/** One side of the body: the drawing, then its muscles as chips. */
function Side({
	side,
	byMuscle,
	selected,
	onSelect,
	swiped,
}: {
	side: FigureSide;
	byMuscle: Map<Muscle, MuscleTrend>;
	selected: Muscle | null;
	onSelect: (m: Muscle) => void;
	/** a page of the phone's carousel (measured by its height) */
	swiped: boolean;
}) {
	const figure = BODY[side];
	const muscles = figure.regions.map((r) => r.muscle);
	return (
		<div
			data-side={swiped ? side : undefined}
			className="flex flex-col items-center gap-3"
		>
			<FigureMap
				label={`Body, ${SIDE_LABEL[side].toLowerCase()}`}
				viewBox={VIEW_BOX}
				outline={figure.outline}
				outlineClassName="fill-muted-foreground/15"
				regions={figure.regions.map((r) => {
					const trend = byMuscle.get(r.muscle);
					return {
						id: r.muscle,
						label: trend ? spoken(trend) : MUSCLE_LABEL[r.muscle],
						paths: r.paths,
						className: REGION[trend?.tone ?? "none"],
					};
				})}
				onSelect={(id) => {
					const m = ORDER.find((x) => x === id);
					if (m) onSelect(m);
				}}
				// only while a card is open: the drawing beside a desktop panel shows which muscle it is
				selected={selected ?? undefined}
				className="h-[21rem] w-auto lg:h-[22rem]"
			/>
			<ul
				aria-label={`Muscles, ${SIDE_LABEL[side].toLowerCase()}`}
				className="grid w-full grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-3 lg:gap-1"
			>
				{muscles.map((m) => {
					const trend = byMuscle.get(m);
					return trend ? (
						<li key={m} className="min-w-0">
							<Chip trend={trend} onSelect={() => onSelect(m)} />
						</li>
					) : null;
				})}
			</ul>
		</div>
	);
}

function Chip({
	trend,
	onSelect,
}: {
	trend: MuscleTrend;
	onSelect: () => void;
}) {
	const Icon = ICON[trend.tone];
	return (
		<ButtonBase
			type="button"
			aria-label={spoken(trend)}
			onClick={onSelect}
			className="flex min-h-11 w-full min-w-0 flex-col items-start justify-center rounded-xl bg-muted px-2.5 py-1.5 lg:px-1.5 text-left outline-none transition-colors hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-foreground active:bg-foreground/10"
		>
			<span className="w-full truncate text-xs leading-tight">
				{MUSCLE_LABEL[trend.muscle]}
			</span>
			<span
				className={cn(
					"flex items-center gap-0.5 font-semibold text-sm tabular-nums leading-tight",
					TEXT[trend.tone],
				)}
			>
				<Icon className="size-3.5 shrink-0" aria-hidden="true" />
				{number(trend)}
			</span>
		</ButtonBase>
	);
}

function Legend() {
	const items: { tone: Tone; label: string }[] = [
		{ tone: "up", label: "Stronger" },
		{ tone: "flat", label: "Flat" },
		{ tone: "down", label: "Weaker" },
		{ tone: "none", label: "No data" },
	];
	return (
		<ul
			aria-label="Colours"
			className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs"
		>
			{items.map((i) => (
				<li key={i.tone} className="flex items-center gap-1.5">
					<svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
						<rect
							x="0.5"
							y="0.5"
							width="11"
							height="11"
							rx="3"
							className={REGION[i.tone]}
						/>
					</svg>
					{i.label}
				</li>
			))}
		</ul>
	);
}

/** The card of a muscle: its headline, its weekly trend and the lifts behind it. */
function MuscleSheet({
	muscle,
	byMuscle,
	onMove,
	onClose,
}: {
	muscle: Muscle | null;
	byMuscle: Map<Muscle, MuscleTrend>;
	onMove: (m: Muscle) => void;
	onClose: () => void;
}) {
	// keep the content while the sheet slides away, instead of closing as an empty panel
	const last = useRef(muscle);
	if (muscle) last.current = muscle;
	const shown = muscle ?? last.current;
	const trend = shown ? byMuscle.get(shown) : undefined;
	// following a lift's link leaves the screen: the card does not stay open over the next page
	const router = useRouter();
	const isOpen = muscle != null;
	useEffect(() => {
		if (!isOpen) return;
		return router.subscribe("onBeforeNavigate", onClose);
	}, [isOpen, router, onClose]);
	const at = shown ? ORDER.indexOf(shown) : -1;
	// the step button just pressed keeps the focus as the card changes (the sheet would move it to the
	// title); a card just opened starts on its title
	const [pressed, setPressed] = useState<"previous" | "next" | null>(null);
	useEffect(() => {
		if (!isOpen) setPressed(null);
	}, [isOpen]);
	return (
		<ResponsiveSheet
			open={isOpen}
			onOpenChange={(o) => !o && onClose()}
			title={shown ? MUSCLE_LABEL[shown] : ""}
			description="Strength over the last 4 weeks"
			bodyKey={shown ?? undefined}
			// in the footer, not in the body swapped at each step: the buttons stay in place
			footer={
				<div className="flex items-center justify-between">
					<Step
						label="Previous muscle"
						icon={ChevronLeftIcon}
						to={ORDER[at - 1]}
						focused={pressed === "previous"}
						onMove={(m) => {
							setPressed("previous");
							onMove(m);
						}}
					/>
					<span
						aria-live="polite"
						className="text-muted-foreground text-sm tabular-nums"
					>
						<span className="sr-only">
							{shown ? `${MUSCLE_LABEL[shown]}, ` : ""}
						</span>
						{at + 1} of {ORDER.length}
					</span>
					<Step
						label="Next muscle"
						icon={ChevronRightIcon}
						to={ORDER[at + 1]}
						focused={pressed === "next"}
						onMove={(m) => {
							setPressed("next");
							onMove(m);
						}}
					/>
				</div>
			}
		>
			{trend ? <MuscleCard trend={trend} /> : null}
		</ResponsiveSheet>
	);
}

/** Moves the card to the next or previous muscle; off at the ends, but still holding the focus. */
function Step({
	label,
	icon: Icon,
	to,
	focused,
	onMove,
}: {
	label: string;
	icon: typeof ChevronLeftIcon;
	to: Muscle | undefined;
	/** the button that brought the card on screen: the sheet puts the focus back on it */
	focused: boolean;
	onMove: (m: Muscle) => void;
}) {
	return (
		<Button
			variant="ghost"
			size="icon"
			className="size-11 data-disabled:opacity-40"
			aria-label={label}
			data-autofocus={focused || undefined}
			disabled={!to}
			focusableWhenDisabled
			onClick={() => to && onMove(to)}
		>
			<Icon />
		</Button>
	);
}

function MuscleCard({ trend }: { trend: MuscleTrend }) {
	const name = MUSCLE_LABEL[trend.muscle];
	const inPlan = trend.lifts.filter((l) => l.summary.inPlan);
	const other = trend.lifts.filter((l) => !l.summary.inPlan);
	const points = trend.weeks.map((w) => ({
		x: w.date,
		y: Number(((w.index - 1) * 100).toFixed(1)),
	}));
	// without a trend, a line that never moved would read as "flat": left out
	const drawn =
		points.length >= 2 &&
		(trend.tone !== "none" || points.some((p) => p.y !== 0));
	const Icon = ICON[trend.tone];
	return (
		<div className="flex flex-col gap-5">
			<div className="flex flex-col">
				<p
					className={cn(
						"flex items-center gap-1.5 font-semibold text-3xl tabular-nums",
						TEXT[trend.tone],
					)}
				>
					<Icon className="size-6 shrink-0" aria-hidden="true" />
					{trend.percent == null ? (
						"No trend"
					) : (
						<span>
							{number(trend)}
							<span className="ml-1.5 font-normal text-base text-muted-foreground">
								over 4 weeks
							</span>
						</span>
					)}
				</p>
				<p className="text-muted-foreground text-sm">
					{trend.planned || trend.lifts.length
						? READING[trend.tone]
						: "No data"}
				</p>
			</div>
			{drawn ? (
				<section aria-label="Weekly trend" className="flex flex-col gap-1">
					<h3 className="font-medium text-muted-foreground text-sm">
						{points.length === 2
							? "Last week"
							: `Last ${points.length - 1} weeks`}
					</h3>
					<LineChart
						points={points}
						unit="%"
						title={`${name}: change in estimated strength since the first week shown, in percent`}
						format={(v) =>
							v > 0
								? `+${v.toFixed(0)}`
								: v < 0
									? `\u2212${(-v).toFixed(0)}`
									: "0"
						}
						height={140}
						tone={trend.tone === "none" ? "flat" : trend.tone}
					/>
				</section>
			) : null}
			<section aria-label="Lifts behind it" className="flex flex-col gap-2">
				<h3 className="px-1 font-medium text-muted-foreground text-sm">
					Lifts behind it
				</h3>
				{trend.lifts.length ? null : (
					<p className={cn(CARD, "px-4 py-4 text-muted-foreground text-sm")}>
						{trend.planned
							? "The lifts of your plan for this muscle have no session yet."
							: "No lift of your plan trains this muscle."}
					</p>
				)}
				{inPlan.length ? (
					<ul className={LIST}>
						{inPlan.map((l) => (
							<LiftRow key={l.summary.name} x={l.summary} change={l.change} />
						))}
					</ul>
				) : null}
				{other.length ? (
					<>
						<p className="px-1 pt-1 text-muted-foreground text-xs">
							Not in your plan
						</p>
						<ul aria-label="Not in your plan" className={LIST}>
							{other.map((l) => (
								<LiftRow key={l.summary.name} x={l.summary} change={l.change} />
							))}
						</ul>
					</>
				) : null}
			</section>
		</div>
	);
}
