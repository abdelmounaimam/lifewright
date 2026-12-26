// Rest timer: starts when a set is ticked, sits above the tab bar on every screen (Coach included).
// The beep itself is scheduled on the audio clock by the store when the set is ticked (iPhone rule);
// here: the countdown, a vibration where supported, and an announcement for screen readers.

import { ButtonBase } from "@lifewright/ui/button";
import { useEffect, useRef, useState } from "react";

import { addRest, clearRest, useRest } from "#/gym/store";

import { useNow } from "./live";

const mmss = (s: number) =>
	`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Seconds left of the current rest (0 or less once it is over). */
function useLeft() {
	const rest = useRest();
	const now = useNow(250);
	return [rest, rest ? Math.ceil((rest.endsAt - now) / 1000) : 0] as const;
}

/**
 * The end of a rest: vibration, the "Rest over" announcement, and the "Go" card cleared 8 seconds
 * later. Rendered outside the bottom stack, which is hidden while typing: the announcement still
 * happens with the keyboard up.
 */
export function RestAnnouncer() {
	const [rest, left] = useLeft();
	const endsAt = rest?.endsAt;
	const over = endsAt !== undefined && left <= 0;
	const fired = useRef<number | null>(null);
	const [announce, setAnnounce] = useState("");

	useEffect(() => {
		// a new rest: the next "Rest over" is a new announcement
		if (endsAt !== undefined && !over) setAnnounce("");
		if (endsAt === undefined || !over) return;
		if (fired.current !== endsAt) {
			fired.current = endsAt;
			navigator.vibrate?.([200, 100, 200]);
			setAnnounce("Rest over. Next set.");
		}
		// armed once when the rest ends (not on every tick): the card stays a few seconds on "Go"
		const t = setTimeout(clearRest, 8000);
		return () => clearTimeout(t);
	}, [endsAt, over]);

	return (
		<div className="sr-only" aria-live="assertive">
			{announce}
		</div>
	);
}

/** The countdown card, in the bottom stack. */
export function RestTimer() {
	const [rest, left] = useLeft();
	return rest ? (
		<Bar left={left} total={rest.total} label={rest.label} />
	) : null;
}

function Bar({
	left,
	total,
	label,
}: {
	left: number;
	total: number;
	label: string;
}) {
	const over = left <= 0;
	const pct = Math.max(0, Math.min(1, left / total));
	return (
		<section
			aria-label={over ? "Rest over" : `Rest, ${mmss(Math.max(0, left))} left`}
			className="overflow-hidden rounded-2xl bg-card shadow-[var(--shadow-pop)] ring-1 ring-border"
		>
			<div className="h-1 bg-muted" aria-hidden="true">
				<div
					className={
						over
							? "h-full bg-success"
							: "h-full bg-primary transition-[width] duration-300 ease-linear"
					}
					style={{ width: `${over ? 100 : pct * 100}%` }}
				/>
			</div>
			<div className="flex h-14 items-center gap-1 pl-4">
				<div className="flex min-w-0 flex-1 items-baseline gap-2">
					<span
						className={
							over
								? "font-semibold text-2xl text-success"
								: "font-semibold text-2xl tabular-nums"
						}
					>
						{over ? "Go" : mmss(left)}
					</span>
					<span className="line-clamp-2 text-muted-foreground text-xs leading-tight">
						{over ? "Rest over" : label}
					</span>
				</div>
				<ButtonBase
					type="button"
					onClick={() => addRest(-15)}
					className="h-14 w-12 font-semibold text-sm tabular-nums"
					aria-label="15 seconds less"
				>
					−15
				</ButtonBase>
				<ButtonBase
					type="button"
					onClick={() => addRest(15)}
					className="h-14 w-12 font-semibold text-sm tabular-nums"
					aria-label="15 seconds more"
				>
					+15
				</ButtonBase>
				<ButtonBase
					type="button"
					onClick={clearRest}
					className="h-14 px-4 font-semibold text-primary-strong text-sm"
				>
					{over ? "Close" : "Skip"}
				</ButtonBase>
			</div>
		</section>
	);
}
