// What the person's own computer did for this app, on one line: quiet when all is well, plain when it is
// old, when a source did not answer or when it failed. The app gives it `await me.computer.lastRun()`.

import type { LastRun } from "@lifewright/core/worker";
import { SURFACE } from "@lifewright/ui/page";
import { cn } from "@lifewright/ui/utils";
import { LaptopIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";

const MINUTE = 60_000;
const relative = new Intl.RelativeTimeFormat("en");

function ago(at: string, now: number): string {
	const minutes = Math.floor((now - Date.parse(at)) / MINUTE);
	if (minutes < 1) return "just now";
	if (minutes < 60) return relative.format(-minutes, "minute");
	if (minutes < 48 * 60)
		return relative.format(-Math.floor(minutes / 60), "hour");
	return relative.format(-Math.floor(minutes / (24 * 60)), "day");
}

/** What the card says, and whether it is something to look at. */
export function computerSays(
	run: LastRun | null,
	now: number,
): { text: string; wrong: boolean } {
	if (!run) return { text: "Your computer has not looked yet.", wrong: false };
	if (!run.ok)
		return {
			text: [
				`The last look failed, ${ago(run.endedAt, now)}.`,
				run.lastGoodAt
					? `What is here is from ${ago(run.lastGoodAt, now)}.`
					: "",
				"Your assistant can say why.",
			]
				.filter(Boolean)
				.join(" "),
			wrong: true,
		};
	const old =
		now - Date.parse(run.lookedAt) > run.staleAfterHours * 60 * MINUTE;
	const silent = run.sources.filter((s) => !s.ok).map((s) => s.name);
	const { seen, kept, waiting } = run.counts;
	return {
		text: [
			`Looked ${ago(run.lookedAt, now)}.`,
			// what it kept before is on the screen already
			`${seen} seen, ${kept || "nothing"} new.`,
			waiting ? `${waiting} more wait for the next look.` : "",
			silent.length ? `${silent.join(", ")} did not answer.` : "",
			old ? "Nothing since: is your computer on?" : "",
		]
			.filter(Boolean)
			.join(" "),
		wrong: old || silent.length > 0,
	};
}

export function ComputerCard({ run }: { run: LastRun | null }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), MINUTE);
		return () => clearInterval(timer);
	}, []);
	const { text, wrong } = computerSays(run, now);
	const Icon = wrong ? TriangleAlertIcon : LaptopIcon;
	return (
		<div
			className={cn(
				SURFACE,
				"flex items-start gap-2.5 px-4 py-3 text-meta",
				wrong ? "text-caution" : "text-muted-foreground",
			)}
		>
			<Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			{/* the server wrote it a moment earlier: "2 minutes" may already be 3 */}
			<p className="text-pretty" suppressHydrationWarning>
				{text}
			</p>
		</div>
	);
}
