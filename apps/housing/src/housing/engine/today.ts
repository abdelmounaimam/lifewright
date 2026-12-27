// The first screen: what waits for the person, the most pressing first, and one sentence that says it.

import { addDays } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";

import type {
	Asked,
	Clash,
	ContactRow,
	HomeRow,
	Paper,
	Slot,
	VisitRow,
	Wait,
} from "../contract";
import { duration, type Texts } from "../text";
import { holdsTime, notLeft, readWish } from "./asked";
import { USUAL_MINUTES } from "./clashes";
import { minutesOf } from "./clock";

/** What a clash means, in one sentence. */
export function clashText(c: Clash, t: Texts): string {
	const at = t.time(c.time);
	if (c.kind === "overlap") return `At the same time as another visit at ${at}`;
	const between = `${c.gap ? duration(c.gap) : "No time"} between this one and the one at ${at}`;
	if (c.kind === "tight" && c.way)
		return `${between}, and the way takes ${duration(c.way.minutes)} (${c.way.means})`;
	const far =
		c.distanceKm === null
			? ""
			: `, ${t.distance(c.distanceKm)} apart in a straight line`;
	return `${between}${far}. How long is the way?`;
}

export const slotText = (
	v: Pick<VisitRow, "day" | "time" | "slots">,
	t: Texts,
) => {
	if (v.day)
		return `${t.day(v.day)}${v.time ? ` at ${t.time(v.time)}` : ", hour not said"}`;
	const left = v.slots.filter((s) => !s.past);
	if (!left.length) return "No time yet";
	return left.length > 3
		? `${plural(left.length, "time")} offered, the first on ${slotAt(left[0], t)}`
		: left.map((s) => slotAt(s, t)).join(", or ");
};

const slotAt = (s: Slot, t: Texts) => `${t.day(s.day)} at ${t.time(s.time)}`;

/** Offered or agreed, and its hour is not over. */
export const toCome = (v: VisitRow) =>
	(v.status === "offered" || v.status === "accepted") && !v.past;

/** Someone waits for their answer. */
const toAnswer = (v: VisitRow) =>
	v.status === "offered" && !v.past && !notLeft(v.asked);

/** What they asked for a visit and that did not leave yet, in their words. */
const YOURS: Partial<Record<Asked["kind"], string>> = {
	accept_visit: "Your yes",
	move_visit: "Your other time",
	decline_visit: "Your no",
};
function unsentDetail(v: VisitRow, t: Texts): string {
	if (v.past) return "Its hour has passed. Take it back, or tell them";
	const { at, words } = readWish(v.asked?.note ?? null);
	const time =
		v.asked?.kind === "decline_visit"
			? v.day && slotText(v, t)
			: at
				? slotAt(at, t)
				: words;
	return `${time ? `${time}. ` : ""}Your assistant shows you the exact answer, then sends it`;
}

export function waitsFor(
	o: {
		visits: readonly VisitRow[];
		contacts: readonly ContactRow[];
		homes: readonly HomeRow[];
		papers: readonly Paper[];
	},
	t: Texts,
): Wait[] {
	const waits: Wait[] = [];
	// nobody on the other side knows of it: it stays until the visit says that it left
	for (const v of o.visits) {
		const { asked } = v;
		if (notLeft(asked))
			waits.push({
				kind: "unsent",
				about: v.id,
				title: `${YOURS[asked?.kind ?? "accept_visit"] ?? "Your answer"} has not left: ${v.homeName}`,
				detail: unsentDetail(v, t),
				urgent: true,
			});
		// dealt with, they say, and the visit is still on
		else if (asked?.kind === "decline_visit" && v.status === "accepted")
			if (!v.past)
				waits.push({
					kind: "visit",
					about: v.id,
					title: `Is this visit cancelled? ${v.homeName}`,
					detail: `Your assistant wrote: ${asked.result ?? "done"}`,
					urgent: true,
				});
	}
	for (const v of o.visits)
		if (toAnswer(v))
			waits.push({
				kind: "visit",
				about: v.id,
				title: `Visit offered: ${v.homeName}`,
				detail: slotText(v, t),
				urgent: true,
			});
	// a clash is between two visits: it is said once, on the later one
	const seen = new Set<string>();
	for (const v of o.visits) {
		if (!holdsTime(v) || v.past) continue;
		for (const c of v.clashes) {
			const pair = [v.id, c.visitId].sort().join();
			if (seen.has(pair)) continue;
			seen.add(pair);
			waits.push({
				kind: "clash",
				about: v.id,
				title:
					c.kind === "check"
						? "Two visits close to each other"
						: "Two visits you cannot both make",
				detail: `${v.homeName}, ${slotAt(c.at, t)}. ${clashText(c, t)}`,
				urgent: c.kind !== "check",
			});
		}
	}
	for (const c of o.contacts)
		if (c.waits)
			waits.push({
				kind: c.stage === "prepared" ? "message" : "answer",
				about: c.id,
				title:
					c.stage === "prepared"
						? `Message ready: ${c.homeName}`
						: `${c.name ?? "Someone"} answered`,
				detail:
					c.stage === "prepared"
						? "Read it, then say yes to your assistant"
						: `${c.homeName}, ${t.day(c.since)}${c.namesHour ? ". It names an hour: is it a visit?" : ""}`,
				urgent: c.stage === "answered",
			});
	for (const h of o.homes)
		if (notLeft(h.asked)?.kind === "write_message")
			waits.push({
				kind: "asked",
				about: h.id,
				title: `Message asked for: ${h.name}`,
				detail: "Not written yet: your assistant prepares it with you",
				urgent: false,
			});
	for (const v of o.visits) {
		const toTell =
			(v.status === "accepted" && v.past) ||
			(v.status === "done" && v.verdict === null);
		if (toTell)
			waits.push({
				kind: "after",
				about: v.id,
				title: `How was it? ${v.homeName}`,
				detail: "Write what you liked and did not while it is fresh",
				urgent: false,
			});
	}
	const unread = o.homes.filter((h) => h.unread);
	if (unread.length)
		waits.push({
			kind: "unread",
			about: unread.length === 1 ? unread[0].id : null,
			title: `${plural(unread.length, "home")} not read yet`,
			detail:
				'Say to your assistant: "read what I pasted". Or type it yourself',
			urgent: false,
		});
	const pairs = new Set(
		o.homes.flatMap((h) => h.maybeSame.map((m) => [h.id, m.id].sort().join())),
	);
	if (pairs.size)
		waits.push({
			kind: "same",
			about: o.homes.find((h) => h.maybeSame.length)?.id ?? null,
			title:
				pairs.size === 1
					? "Two homes may be the same one"
					: `${pairs.size} pairs of homes may be the same`,
			detail: "Join them, or say that they are two",
			urgent: false,
		});
	const missing = o.papers.filter((p) => !p.ready).length;
	if (missing)
		waits.push({
			kind: "papers",
			about: null,
			title: `${plural(missing, "paper")} missing from your file`,
			detail: "A complete file is what gets the home",
			urgent: false,
		});
	return waits;
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six"];
const said = (n: number, one: string, many = `${one}s`) =>
	`${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const sentence = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}.`;

/** "Two visits tomorrow, 40 min apart. One answer waits for you." */
export function sayToday(
	visits: readonly VisitRow[],
	waits: readonly Wait[],
	today: string,
	t: Texts,
): string {
	const held = visits
		.filter((v) => v.status === "accepted" && !v.past && v.day && v.time)
		.sort((a, b) => at(a) - at(b));
	const next = held[0]?.day;
	const parts: string[] = [];
	if (next) {
		const on = held.filter((v) => v.day === next);
		const when =
			next === today
				? "today"
				: next === addDays(today, 1)
					? "tomorrow"
					: `on ${t.dayLong(next)}`;
		const apart =
			on.length === 2
				? at(on[1]) - at(on[0]) - (on[0].minutes ?? USUAL_MINUTES)
				: null;
		parts.push(
			sentence(
				`${said(on.length, "visit")} ${when}${
					apart === null
						? `, ${on.length === 1 ? "at" : "the first at"} ${t.time(on[0].time ?? "")}`
						: apart < 0
							? ", at the same time"
							: `, ${duration(apart)} apart`
				}`,
			),
		);
	}
	const count = (kind: Wait["kind"]) =>
		waits.filter((w) => w.kind === kind).length;
	const unsent = count("unsent");
	if (unsent)
		parts.push(
			sentence(
				`${said(unsent, "answer")} of yours ${unsent === 1 ? "has" : "have"} not left yet`,
			),
		);
	const offered = visits.filter(toAnswer).length;
	if (offered)
		parts.push(
			sentence(
				`${said(offered, "offered visit")} ${offered === 1 ? "waits" : "wait"} for your answer`,
			),
		);
	const answers = count("answer");
	if (answers)
		parts.push(
			sentence(
				`${said(answers, "answer")} ${answers === 1 ? "waits" : "wait"} for you`,
			),
		);
	const ready = count("message");
	if (ready)
		parts.push(
			sentence(
				`${said(ready, "message")} ${ready === 1 ? "is" : "are"} ready, and ${ready === 1 ? "waits" : "wait"} for your yes`,
			),
		);
	if (parts.length) return parts.join(" ");
	return waits.length
		? sentence(
				`${said(waits.length, "thing")} ${waits.length === 1 ? "waits" : "wait"} for you`,
			)
		: "Nothing waits for you today.";
}
const at = (v: VisitRow) => minutesOf(v.day ?? "", v.time ?? "");
