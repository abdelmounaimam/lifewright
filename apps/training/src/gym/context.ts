// A compact text picture of the plan and the log, sent with each chat message so the coach can
// answer about this person's actual numbers.

import {
	deloadInfo,
	fmtSet,
	isStalled,
	parse,
	summaries,
	weeklySets,
	weekStart,
	weightTrend,
} from "./logic";
import { bodyUnit, fmtFixed, fromKg } from "./measure";
import {
	activePlan,
	dayById,
	days,
	MUSCLE_LABEL,
	type Muscle,
	planFor,
	plannedSets,
	stallRule,
} from "./program";
import { today } from "./store";
import type { Logbook } from "./types";

const DAY_NAME = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const weighed = (kg: number) =>
	`${fmtFixed(fromKg(kg, bodyUnit()))} ${bodyUnit()}`;

export function coachContext(b: Logbook): string {
	const t = today();
	const out: string[] = [`Today: ${t} (${DAY_NAME[parse(t).getDay()]}).`];

	const custom = activePlan();
	out.push(
		custom
			? `\nPROGRAM IN USE: "${custom.name}" (chosen on ${new Date(custom.createdAt).toISOString().slice(0, 10)}):`
			: "\nNO PLAN YET: the person has none in use.",
	);
	for (const d of days()) {
		out.push(
			`- ${DAY_NAME[d.weekday]} ${d.name}: ${d.exercises.map((e) => `${e.name} ${e.sets}×${e.repMin}-${e.repMax}${e.unit === "secs" ? "s" : ""}`).join("; ")}`,
		);
	}

	const workouts = Object.values(b.workouts)
		.filter(
			(w) => !w.deleted && w.entries.some((e) => e.sets.some((s) => s.done)),
		)
		.sort((a, c) => c.startedAt - a.startedAt)
		.slice(0, 8);
	out.push(
		workouts.length
			? "\nRECENT WORKOUTS (newest first):"
			: "\nNo workout logged yet.",
	);
	for (const w of workouts) {
		const day = dayById(w.dayId);
		out.push(
			`${w.date} ${day?.name ?? w.dayId}${w.deload ? " (deload)" : ""}${w.endedAt ? "" : " (in progress)"}:`,
		);
		for (const e of w.entries) {
			const sets = e.sets.filter((s) => s.done);
			if (!sets.length) continue;
			const ex = planFor(e.key, e.name);
			out.push(
				`  ${e.name}${e.swapped ? " (swapped)" : ""}: ${sets.map((s) => `${fmtSet(s, ex)}${s.rir != null ? ` @${s.rir}RIR` : ""}`).join(", ")}${e.note ? ` [note: ${e.note}]` : ""}`,
			);
		}
	}

	const ws = weekStart(t);
	const done = weeklySets(b, ws);
	const plan = plannedSets();
	if (custom)
		out.push(
			`\nHARD SETS THIS WEEK (since ${ws}) done/planned: ${(Object.keys(plan) as Muscle[]).map((m) => `${MUSCLE_LABEL[m]} ${done[m] ?? 0}/${plan[m]}`).join(", ")}`,
		);

	const stalled = summaries(b).filter((x) => isStalled(x.sessions));
	if (stalled.length)
		out.push(
			`Stalled lifts (${stallRule().after} sessions without beating their best): ${stalled.map((x) => x.name).join(", ")}`,
		);

	const trend = weightTrend(b).slice(-14);
	if (trend.length) {
		const last = trend.at(-1);
		out.push(
			`\nBODY WEIGHT: latest ${last ? weighed(last.weight) : ""} on ${last?.date}, 7-day average ${last ? weighed(last.avg) : ""}${trend.length > 7 ? `, average a week before ${weighed(trend.at(-8)?.avg ?? 0)}` : ""}.`,
		);
	}
	const dl = deloadInfo(t);
	if (b.settings.deloadUntil && b.settings.deloadUntil >= t)
		out.push(`Deload week on until ${b.settings.deloadUntil}.`);
	else if (dl)
		out.push(`Next planned deload week: ${dl.next} (in ${dl.days} days).`);
	return out.join("\n").slice(0, 11000);
}
