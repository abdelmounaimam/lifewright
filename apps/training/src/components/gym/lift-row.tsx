// One lift on a row: its name, the last top set, the trend of its estimated 1-rep max and the change
// over 4 weeks. The whole row opens the lift's page. Used by the muscle cards of the Lifts tab, which
// pass the change their muscle's number is made of (muscles.ts), so a row never disagrees with it.

import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import { AlertTriangleIcon, ChevronRightIcon } from "lucide-react";

import { fmtSet, type summaries } from "#/gym/logic";

import { Sparkline } from "./chart";
import { short } from "./dates";

const pct = (d: number) => Math.round(d * 100);

export function LiftRow({
	x,
	change = x.change,
}: {
	x: ReturnType<typeof summaries>[number];
	/** the 4-week change to show, when the screen counts it its own way */
	change?: number | null;
}) {
	const c = change == null ? null : pct(change);
	// red is a lift going backwards, as on the body map; a lift stalled without losing strength is
	// amber. A lift flat for 3 sessions reads flat, whatever its 4-week %
	const down = c != null && c < 0;
	const tone =
		x.stalled && !down
			? "stalled"
			: (x.flat && !x.stalled) || c == null || c === 0
				? "flat"
				: down
					? "down"
					: "up";
	const last = x.last?.top
		? `Last ${fmtSet(x.last.top, x.ex)} · ${short(x.last.date)}`
		: "";
	// one name for the whole row: the visual pieces read badly once joined
	const label = [
		x.name,
		x.stalled ? "stalled" : x.flat ? "flat 3 sessions" : null,
		x.last?.top
			? `last ${fmtSet(x.last.top, x.ex)} on ${short(x.last.date)}`
			: null,
		c == null
			? null
			: c === 0
				? "estimated 1-rep max unchanged over 4 weeks"
				: `estimated 1-rep max ${c > 0 ? "up" : "down"} ${Math.abs(c)}% over 4 weeks`,
	]
		.filter(Boolean)
		.join(", ");
	return (
		<li>
			<Link
				to="/exercise/$name"
				params={{ name: x.name }}
				aria-label={label}
				className="flex min-h-16 items-center gap-2.5 py-2.5 pr-3 pl-4 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
			>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="line-clamp-2 font-medium leading-snug">
						{x.name}
						{x.flat && !x.stalled ? (
							<span className="ml-1.5 font-normal text-muted-foreground text-xs">
								flat 3 sessions
							</span>
						) : null}
						{x.stalled ? (
							<AlertTriangleIcon
								className="ml-1.5 inline size-3.5 align-[-2px] text-warning"
								aria-hidden="true"
							/>
						) : null}
					</span>
					<span className="text-muted-foreground text-xs tabular-nums">
						{last}
					</span>
				</span>
				<Sparkline
					points={x.sessions
						.filter((s) => s.best != null)
						.map((s) => ({ date: s.date, v: s.best as number }))}
					tone={tone}
				/>
				<span
					className={cn(
						"w-11 shrink-0 text-right text-sm tabular-nums",
						tone === "up"
							? "text-success"
							: tone === "down"
								? "text-destructive"
								: tone === "stalled"
									? "text-warning"
									: "text-muted-foreground",
					)}
				>
					{c == null
						? "–"
						: `${c > 0 ? "+" : c < 0 ? "\u2212" : ""}${Math.abs(c)}%`}
				</span>
				<ChevronRightIcon
					className="size-4 shrink-0 text-muted-foreground"
					aria-hidden="true"
				/>
			</Link>
		</li>
	);
}
