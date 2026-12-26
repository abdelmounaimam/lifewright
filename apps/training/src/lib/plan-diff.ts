// What changed between two versions of a proposed plan, exercise by exercise. Shared by the plan card
// (the "Changed since the last version" box) and the propose_plan tool (which asks the coach to undo
// any change the person did not ask for).

import { fmtKg, fmtW } from "#/gym/logic";
import { days, type Muscle, plannedSets, settingsText } from "#/gym/program";

import type { PlanBlock } from "./genui";

export const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const restText = ([a, b]: [number, number]) => {
	const m = (s: number) =>
		s % 60
			? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
			: `${s / 60}`;
	return a === b ? `${m(a)} min` : `${m(a)}–${m(b)} min`;
};
type Exercise = PlanBlock["plan"]["days"][number]["exercises"][number];

/** What changed in one exercise between two versions of the plan: what matters, then wording. */
function exerciseChanges(a: Exercise, b: Exercise) {
	const out: string[] = [];
	const wording: string[] = [];
	if (a.sets !== b.sets) out.push(`${a.sets} → ${b.sets} sets`);
	if (a.repMin !== b.repMin || a.repMax !== b.repMax)
		out.push(`${a.repMin}–${a.repMax} → ${b.repMin}–${b.repMax} reps`);
	if (a.rest[0] !== b.rest[0] || a.rest[1] !== b.rest[1])
		out.push(`rest ${restText(a.rest)} → ${restText(b.rest)}`);
	if (a.effort !== b.effort) out.push(`effort “${a.effort}” → “${b.effort}”`);
	if (a.progression !== b.progression)
		out.push(`${a.progression} → ${b.progression} progression`);
	if (a.step !== b.step) out.push(`step ${fmtW(a.step)} → ${fmtKg(b.step)}`);
	if (a.harder !== b.harder) out.push(`harder variant ${b.harder ?? "none"}`);
	if ([...a.muscles].sort().join() !== [...b.muscles].sort().join())
		out.push(`muscles ${a.muscles.join("/")} → ${b.muscles.join("/")}`);
	if (a.alt.name !== b.alt.name)
		out.push(`alternative ${a.alt.name} → ${b.alt.name}`);
	if (a.cue !== b.cue) wording.push("cue");
	if (a.why?.id !== b.why?.id) wording.push("source");
	return { out, wording };
}

/**
 * Every difference between the previous proposal and this one. `lines`: what changes the training
 * (exercises, sets, reps, rest, effort, days, rules); `wording`: rewritten cues and moved sources,
 * counted apart so a reworded plan never hides the one change asked for.
 */
export function versionDiff(prev: PlanBlock["plan"], next: PlanBlock["plan"]) {
	const lines: string[] = [];
	let cues = 0;
	let sources = 0;
	const marks = new Map<string, "new" | "changed">();
	for (const d of next.days) {
		const old =
			prev.days.find((x) => x.name === d.name) ??
			prev.days.find((x) => x.weekday === d.weekday);
		if (!old) {
			lines.push(`New day: ${WD[d.weekday]} ${d.name}`);
			for (const e of d.exercises) marks.set(`${d.id}:${e.key}`, "new");
			continue;
		}
		if (old.weekday !== d.weekday)
			lines.push(`${d.name} moves from ${WD[old.weekday]} to ${WD[d.weekday]}`);
		if (old.name !== d.name) lines.push(`${old.name} is now ${d.name}`);
		if (old.focus !== d.focus) lines.push(`${d.name}: focus “${d.focus}”`);
		for (const e of d.exercises) {
			const o = old.exercises.find((x) => x.name === e.name);
			if (!o) {
				lines.push(`${d.name}: ${e.name} added`);
				marks.set(`${d.id}:${e.key}`, "new");
				continue;
			}
			const c = exerciseChanges(o, e);
			if (c.out.length) {
				lines.push(`${d.name}, ${e.name}: ${c.out.join(", ")}`);
				marks.set(`${d.id}:${e.key}`, "changed");
			}
			if (c.wording.includes("cue")) cues++;
			if (c.wording.includes("source")) sources++;
		}
		for (const o of old.exercises)
			if (!d.exercises.some((e) => e.name === o.name))
				lines.push(`${d.name}: ${o.name} removed`);
	}
	for (const o of prev.days)
		if (!next.days.some((d) => d.name === o.name || d.weekday === o.weekday))
			lines.push(`Day removed: ${WD[o.weekday]} ${o.name}`);
	type Rule = NonNullable<PlanBlock["plan"]["rules"]>[number];
	const sig = (r: Rule) => `${r.title}|${r.body}|${r.ref?.id}`;
	const pr = prev.rules ?? [];
	const nr = next.rules ?? [];
	for (const r of nr) {
		const o = pr.find((x) => x.title === r.title);
		if (!o) lines.push(`Rule added: ${r.title}`);
		else if (sig(o) !== sig(r)) lines.push(`Rule changed: ${r.title}`);
	}
	for (const o of pr)
		if (!nr.some((r) => r.title === o.title))
			lines.push(`Rule removed: ${o.title}`);
	if (settingsText(prev) !== settingsText(next)) lines.push(settingsText(next));
	const wording: string[] = [];
	if (cues) wording.push(`${cues} cue${cues === 1 ? "" : "s"} reworded`);
	if (sources)
		wording.push(`${sources} source${sources === 1 ? "" : "s"} moved`);
	return { lines, wording, marks };
}

/** A proposed plan against the plan in use right now: days, exercises and weekly sets per muscle. */
export function liveDiff(next: PlanBlock["plan"]["days"]) {
	const now = days();
	const before = new Set(now.flatMap((d) => d.exercises.map((e) => e.name)));
	const after = new Set(next.flatMap((d) => d.exercises.map((e) => e.name)));
	const a = plannedSets(now);
	const b = plannedSets(next);
	return {
		days: [now.length, next.length] as [number, number],
		added: [...after].filter((n) => !before.has(n)),
		removed: [...before].filter((n) => !after.has(n)),
		sets: (Object.keys({ ...a, ...b }) as Muscle[])
			.filter((m) => (a[m] ?? 0) !== (b[m] ?? 0))
			.map((m) => ({ muscle: m, from: a[m] ?? 0, to: b[m] ?? 0 })),
	};
}
