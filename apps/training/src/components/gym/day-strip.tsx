// The week strip of Today: one cell per training day of the plan in use, the done ones checked, the
// missed ones struck through, today marked. A single choice (native radios, so arrow keys and Tab work
// as the platform does). Rest days stay out of the strip.

import { RadioGroup, RadioGroupItem } from "@lifewright/ui/radio-group";
import { cn } from "@lifewright/ui/utils";
import { CheckIcon, PlayIcon } from "lucide-react";
import {
	type RefObject,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { dayLabels, fitSize, LABEL_MIN_PX, LABEL_PX } from "#/gym/label";
import { parse } from "#/gym/logic";
import { days, type PlanDay } from "#/gym/program";
import { activeWorkout } from "#/gym/store";
import type { Logbook } from "#/gym/types";
import {
	defaultSlot,
	nextSession,
	startedOn,
	type WeekSlot,
	weekSlots,
} from "#/gym/week";

import { dayMonth } from "./dates";

export type { WeekSlot } from "#/gym/week";

export const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WDL = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];

/** This week from the logbook: the slots, the next session, the slot Today opens on. */
export function weekOf(book: Logbook, t: string) {
	const slots = weekSlots({
		days: days(),
		workouts: Object.values(book.workouts),
		active: activeWorkout(book),
		today: t,
		since: startedOn(book),
	});
	const next = nextSession(slots, t);
	return { slots, next, open: defaultSlot(slots, next) };
}

/** Smooth scrolling, unless the person asked for reduced motion. */
export const scrollBehavior = (): ScrollBehavior =>
	typeof matchMedia === "function" &&
	matchMedia("(prefers-reduced-motion: reduce)").matches
		? "auto"
		: "smooth";

let ruler: CanvasRenderingContext2D | null | undefined;

/**
 * Each day's label and font size for a row of equal cells in `box` (strip, day pills): the label
 * is measured against the cell, so it is shown whole, at 11.5px or more, or else wraps or widens.
 * `minRem` and `padRem` are the cell's min width and side padding.
 */
export function useDayLabels(
	list: PlanDay[],
	box: RefObject<HTMLElement | null>,
	minRem: number,
	padRem: number,
) {
	const [room, setRoom] = useState<number | null>(null);
	const [font, setFont] = useState("");
	const n = list.length;
	useLayoutEffect(() => {
		const el = box.current;
		if (!el || !n) return;
		const read = () => {
			const cs = getComputedStyle(el);
			const rem = Number.parseFloat(
				getComputedStyle(document.documentElement).fontSize,
			);
			const width =
				el.clientWidth -
				Number.parseFloat(cs.paddingLeft) -
				Number.parseFloat(cs.paddingRight);
			const gap = Number.parseFloat(cs.columnGap) || 0;
			const cell = Math.max(minRem * rem, (width - gap * (n - 1)) / n);
			// a pixel spare: the canvas and the page round text a little differently
			setRoom(cell - padRem * rem - 1);
			setFont(`600 ${LABEL_PX}px ${cs.fontFamily}`);
		};
		read();
		const ro = new ResizeObserver(read);
		ro.observe(el);
		// the web font may land after the first measure
		let live = true;
		void document.fonts?.ready.then(() => live && setFont((f) => `${f} `));
		return () => {
			live = false;
			ro.disconnect();
		};
	}, [box, n, minRem, padRem]);
	const key = list.map((d) => `${d.id}:${d.name}:${d.short}`).join("|");
	return useMemo(() => {
		if (ruler === undefined)
			ruler =
				typeof document === "undefined"
					? null
					: document.createElement("canvas").getContext("2d");
		if (room === null || !ruler || !font)
			return { label: dayLabels(list), size: {} as Record<string, number> };
		ruler.font = font.trim();
		const ctx = ruler;
		const width = (t: string) => ctx.measureText(t).width;
		const label = dayLabels(list, (t) => fitSize(width(t), room) !== null);
		const size: Record<string, number> = {};
		for (const d of list) {
			const px = fitSize(width(label[d.id]), room);
			if (px !== LABEL_PX) size[d.id] = px ?? LABEL_MIN_PX;
		}
		return { label, size };
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `list`: recompute when the days' ids or names change, not on every new array
	}, [key, room, font]);
}

/** What a screen reader hears for a cell: the day, the session, its state. */
function slotLabel(s: WeekSlot) {
	const state = s.done
		? `done on ${WDL[parse(s.done.date).getDay()]}`
		: s.active
			? "in progress"
			: s.missed
				? "missed"
				: s.before
					? "before you started"
					: "planned";
	return `${s.today ? "Today, " : ""}${WDL[s.day.weekday]} ${dayMonth(s.date)}, ${s.day.name}${s.optional ? ", optional" : ""}, ${state}`;
}

export function DayStrip({
	slots,
	value,
	onChange,
	label,
	className,
}: {
	slots: WeekSlot[];
	/** the chosen day, or null when none is (the next session is next week) */
	value: string | null;
	onChange: (dayId: string) => void;
	label: string;
	className?: string;
}) {
	const name = useId();
	const scroller = useRef<HTMLDivElement>(null);
	const fit = useDayLabels(
		slots.map((s) => s.day),
		scroller,
		3.75,
		0.25,
	);
	// a plan of 6 or 7 days scrolls inside the strip: keep the chosen day in view
	useEffect(() => {
		const box = scroller.current;
		const el = value
			? box?.querySelector<HTMLElement>(`[data-day="${value}"]`)
			: null;
		if (!box || !el || box.scrollWidth <= box.clientWidth) return;
		const left = el.offsetLeft - box.offsetLeft;
		const behavior = scrollBehavior();
		if (left < box.scrollLeft) box.scrollTo({ left: left - 4, behavior });
		else if (left + el.offsetWidth > box.scrollLeft + box.clientWidth)
			box.scrollTo({
				left: left + el.offsetWidth - box.clientWidth + 4,
				behavior,
			});
	}, [value]);
	return (
		<RadioGroup
			render={<fieldset />}
			name={name}
			value={value ?? null}
			onValueChange={(v) => {
				if (v) onChange(v);
			}}
			className={cn("m-0 min-w-0 border-0 p-0", className)}
		>
			<legend className="sr-only">{label}</legend>
			<div
				ref={scroller}
				// the padding keeps the focus outline inside the scroll box; a cell is never narrower
				// than its longest word
				className="-m-1 grid snap-x auto-cols-[minmax(min-content,1fr)] grid-flow-col gap-1.5 overflow-x-auto p-1 [scrollbar-width:none]"
			>
				{slots.map((s) => {
					const on = s.day.id === value;
					return (
						<label
							key={s.day.id}
							data-day={s.day.id}
							className={cn(
								"relative flex h-[4.5rem] min-w-15 cursor-pointer snap-start flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-offset-2",
								s.done
									? "bg-success/12 text-success"
									: s.missed
										? "bg-muted/50 text-muted-foreground"
										: s.optional && !on
											? "border border-border border-dashed"
											: "bg-muted",
								on && "bg-primary-soft text-foreground ring-2 ring-primary",
								on && s.done && "bg-success/12 text-success",
							)}
						>
							<RadioGroupItem
								value={s.day.id}
								aria-label={slotLabel(s)}
								className="sr-only"
							/>
							<span
								aria-hidden="true"
								className={cn(
									"font-medium text-xs",
									s.done
										? ""
										: s.today
											? "font-semibold text-primary-strong"
											: // muted text on the tinted chosen cell is under 4.5:1 in light
												on
												? "text-foreground/75"
												: "text-muted-foreground",
								)}
							>
								{/* the planned weekday keeps the row in order; the day it was really trained is in the label */}
								{s.today ? "Today" : WD[s.day.weekday]}
							</span>
							{/* shrunk to fit, down to 11.5px; past that it wraps on two lines, never cut */}
							<span
								aria-hidden="true"
								style={{ fontSize: fit.size[s.day.id] }}
								className={cn(
									"w-full text-balance text-center font-semibold text-[0.8125rem] leading-tight",
									s.missed &&
										"font-medium line-through decoration-muted-foreground/70",
								)}
							>
								{fit.label[s.day.id]}
							</span>
							<span aria-hidden="true" className="grid h-4 place-items-center">
								{s.done ? (
									<CheckIcon className="size-4" strokeWidth={2.75} />
								) : s.active ? (
									<PlayIcon className="size-3 fill-current text-primary-strong" />
								) : s.today ? (
									<span className="size-1.5 rounded-full bg-primary" />
								) : s.missed ? (
									// missed: a hollow mark, apart from the plain upcoming days
									<span className="size-1.5 rounded-full ring-1 ring-muted-foreground/70" />
								) : null}
							</span>
						</label>
					);
				})}
			</div>
		</RadioGroup>
	);
}
