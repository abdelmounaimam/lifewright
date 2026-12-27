// What the search gives, counted: by source, week by week, and the pay of what was applied to against the
// floor. An average found on the web is never next to them: nobody knows where it comes from.

import { addDays, daysBetween, weekOf } from "@lifewright/app/dates";

import type { Application, Pay, Search } from "../contract";
import { type Branch, funnelOf } from "./funnel";
import { forAYear, topOf, type YearlyPay } from "./pay";

export type SourceCount = {
	/** null: nobody said where it was found */
	source: string | null;
	sent: number;
	interviews: number;
	offers: number;
};
/** A week or a month. */
export type Period = {
	/** its first day */
	start: string;
	sent: number;
	interviews: number;
};
export type PaidApplication = {
	id: string;
	company: string;
	title: string;
	pay: Pay;
	/** what it makes in a year, to draw it against the floor */
	year: YearlyPay;
	/** its top is under the floor */
	under: boolean;
};
export type Insights = {
	tree: Branch;
	silenceDays: number;
	sent: number;
	interviews: number;
	offers: number;
	open: number;
	sources: SourceCount[];
	weeks: Period[];
	months: Period[];
	/** the last interviews, the newest first, each with the source that gave it */
	lastInterviews: {
		id: string;
		company: string;
		day: string;
		source: string | null;
	}[];
	pay: {
		floor: number | null;
		currency: string;
		known: PaidApplication[];
		/** sent, and nobody wrote what it pays */
		unknown: number;
		/** in another currency: no line can be drawn against the floor */
		otherCurrency: number;
		/** by the hour or by the day: nobody can say what it makes in a year */
		noYear: number;
	};
	/** days from sending to the first answer, their own median; null under five answers */
	answersIn: { days: number; answers: number } | null;
	/** why offers were refused, the most frequent first */
	refusals: { why: string; count: number }[];
};

const WEEKS_SHOWN = 12;
const MONTHS_SHOWN = 6;
const ANSWERS_MIN = 5;

const firstDay = (a: Application, ...kinds: string[]) =>
	a.steps.find((s) => kinds.includes(s.kind))?.day ?? null;

/** Those that took place or still may. */
const interviewsOf = (a: Application) =>
	a.steps.filter((s) => s.kind === "interview" && !s.calledOff);

export function counted<K>(values: readonly K[]): [K, number][] {
	const out = new Map<K, number>();
	for (const v of values) out.set(v, (out.get(v) ?? 0) + 1);
	return [...out].sort((a, b) => b[1] - a[1]);
}

/** The first day of the month that is `n` months before the one of `day`. */
function monthsBefore(day: string, n: number): string {
	const [y = 0, m = 0] = day.split("-").map(Number);
	const at = y * 12 + (m - 1) - n;
	return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}-01`;
}

/** What was sent and which interviews took place in each period. One without anything is a bar of zero,
 * never a period that is missing. */
function rhythm(
	sent: readonly Application[],
	starts: readonly string[],
	startOf: (day: string) => string,
): Period[] {
	const periods = new Map(
		starts.map((start) => [start, { start, sent: 0, interviews: 0 }]),
	);
	for (const a of sent) {
		const day = firstDay(a, "sent");
		const its = day && periods.get(startOf(day));
		if (its) its.sent++;
		// the same interview is written twice when two people, or two devices, write it: one a day counts
		for (const met of new Set(interviewsOf(a).map((s) => s.day))) {
			const its = periods.get(startOf(met));
			if (its) its.interviews++;
		}
	}
	return [...periods.values()];
}

export function insightsOf(
	applications: readonly Application[],
	refusals: readonly string[],
	o: {
		today: string;
		weekStartsOn: number;
		currency: string;
		search: Pick<Search, "silenceDays" | "payFloor">;
	},
): Insights {
	const sent = applications.filter((a) => a.standing.sent);
	const interviewed = sent.filter((a) => a.standing.interviewed);

	const sources = new Map<string | null, SourceCount>();
	for (const a of sent) {
		const s = sources.get(a.source) ?? {
			source: a.source,
			sent: 0,
			interviews: 0,
			offers: 0,
		};
		s.sent++;
		if (a.standing.interviewed) s.interviews++;
		if (a.standing.offered) s.offers++;
		sources.set(a.source, s);
	}

	const thisWeek = weekOf(o.today, o.weekStartsOn);
	const weeks = rhythm(
		sent,
		Array.from({ length: WEEKS_SHOWN }, (_, i) =>
			addDays(thisWeek, -7 * (WEEKS_SHOWN - 1 - i)),
		),
		(day) => weekOf(day, o.weekStartsOn),
	);
	const months = rhythm(
		sent,
		Array.from({ length: MONTHS_SHOWN }, (_, i) =>
			monthsBefore(o.today, MONTHS_SHOWN - 1 - i),
		),
		(day) => monthsBefore(day, 0),
	);

	const paid = sent.filter((a) => a.pay !== null);
	const own = paid.filter((a) => a.pay?.currency === o.currency);
	const { payFloor: floor, silenceDays } = o.search;
	const known = own
		.flatMap((a) => {
			const year = a.pay && forAYear(a.pay);
			if (!a.pay || !year) return [];
			const top = year.max ?? year.min;
			return [
				{
					id: a.id,
					company: a.company,
					title: a.title,
					pay: a.pay,
					year,
					under: floor !== null && top !== null && top < floor,
				},
			];
		})
		.sort((a, b) => topOf(b.year) - topOf(a.year));

	const waits = sent.flatMap((a) => {
		const from = firstDay(a, "sent");
		const to = firstDay(a, "answered", "interview", "refused");
		return from && to && to >= from ? [daysBetween(from, to)] : [];
	});
	waits.sort((a, b) => a - b);

	return {
		tree: funnelOf(
			applications.map((a) => a.standing),
			silenceDays,
		),
		silenceDays,
		sent: sent.length,
		interviews: interviewed.length,
		offers: sent.filter((a) => a.standing.offered).length,
		open: applications.filter((a) => a.standing.open).length,
		sources: [...sources.values()].sort(
			(a, b) => b.sent - a.sent || b.interviews - a.interviews,
		),
		weeks,
		months,
		lastInterviews: interviewed
			.flatMap((a) => {
				const day = interviewsOf(a).at(-1)?.day;
				return day
					? [{ id: a.id, company: a.company, day, source: a.source }]
					: [];
			})
			.sort((a, b) => (a.day < b.day ? 1 : -1))
			.slice(0, 5),
		pay: {
			floor,
			currency: o.currency,
			known,
			unknown: sent.length - paid.length,
			otherCurrency: paid.length - own.length,
			noYear: own.length - known.length,
		},
		answersIn:
			waits.length >= ANSWERS_MIN
				? { days: waits[Math.floor(waits.length / 2)], answers: waits.length }
				: null,
		refusals: counted(refusals).map(([why, count]) => ({ why, count })),
	};
}
