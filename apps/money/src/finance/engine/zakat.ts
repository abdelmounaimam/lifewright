// Zakat: zakatable wealth against the nisab, hawl start per the continuity rule, due 354 days later,
// 2.5 %. Until the person decides with the one they ask, both nisab readings are shown side by side.
// Only for someone who follows zakat (settings.rules.zakat).

import { addDays, daysBetween } from "@lifewright/app/dates";

import { toCents } from "#/lib/money";

import type {
	Day,
	NisabBasis,
	StatusLevel,
	ZakatReading,
	ZakatView,
} from "../contract";
import type { Ctx } from "./context";

const HAWL_DAYS = 354;
const GOLD_GRAMS = 85;
const SILVER_GRAMS = 595;

/** Null while the price of that metal is not given. */
export function nisabCents(c: Ctx, basis: NisabBasis): number | null {
	const z = c.s.settings.zakat;
	const price = basis === "gold" ? z.goldPerGram : z.silverPerGram;
	if (!price) return null;
	return toCents(
		(basis === "gold" ? GOLD_GRAMS : SILVER_GRAMS) * price,
		c.s.style.currency,
	);
}

function wealthSeries(c: Ctx, deduct: boolean): { day: Day; cents: number }[] {
	return c.cached(`wealth:${deduct}`, () => {
		const s = c.s;
		let first = s.today;
		for (const t of s.transactions)
			if (t.bookingDate < first) first = t.bookingDate;
		const out: { day: Day; cents: number }[] = [];
		for (let d = first; d <= s.today; d = addDays(d, 1)) {
			const w =
				c.balances.total(d) +
				c.balances.assets(d) -
				(deduct ? c.balances.debtLeft(d) : 0);
			out.push({ day: d, cents: w });
		}
		return out;
	});
}

export function hawlStart(
	series: { day: Day; cents: number }[],
	nisab: number,
	continuity: "strict" | "start_end",
	today: Day,
): Day | null {
	let start: Day | null = null;
	for (const p of series) {
		if (continuity === "strict") {
			if (p.cents >= nisab) start ??= p.day;
			else start = null;
		} else if (p.cents <= 0) start = null;
		else if (p.cents >= nisab && start === null) start = p.day;
	}
	// a completed hawl rolls into the next one
	while (start && addDays(start, HAWL_DAYS) < today)
		start = addDays(start, HAWL_DAYS);
	return start;
}

function readingsFor(
	c: Ctx,
	bases: NisabBasis[],
	deduct: boolean,
	continuity: "strict" | "start_end",
	recorded: Day | null,
): ZakatReading[] {
	const today = c.s.today;
	const series = wealthSeries(c, deduct);
	const now = series[series.length - 1]?.cents ?? 0;
	return bases.flatMap((basis): ZakatReading[] => {
		const nisab = nisabCents(c, basis);
		if (nisab === null) return [];
		const start = recorded ?? hawlStart(series, nisab, continuity, today);
		const above = now >= nisab;
		return [
			{
				basis,
				nisabCents: nisab,
				zakatableCents: Math.max(0, now),
				aboveNisab: above,
				hawlStart: start,
				dueDay: start ? addDays(start, HAWL_DAYS) : null,
				estimatedDueCents: above ? Math.round(now * 0.025) : 0,
			},
		];
	});
}

export function zakatView(c: Ctx): ZakatView {
	return c.cached("zakat", () => {
		const z = c.s.settings.zakat;
		const today = c.s.today;
		const decided =
			z.nisab !== null && z.continuity !== null && z.deductDebts !== null;
		const deduct = z.deductDebts === true;
		// undecided continuity: start and end only (the lighter reading), said in the message
		const continuity = z.continuity ?? "start_end";
		const bases: NisabBasis[] = z.nisab ? [z.nisab] : ["silver", "gold"];
		const recorded = decided && z.hawlStart ? z.hawlStart : null;
		const readings = readingsFor(c, bases, deduct, continuity, recorded);
		// until they choose, the reading with the loan deducted is shown too
		const withDebtsDeducted =
			z.deductDebts === null && c.shown.loan
				? readingsFor(c, bases, true, continuity, null)
				: undefined;
		const soon = readings.find(
			(r) => r.dueDay && r.aboveNisab && daysBetween(today, r.dueDay) <= 30,
		);
		let status: StatusLevel = "neutral";
		if (z.paidThisHawl) status = "good";
		else if (soon) status = "watch";
		else if (readings.some((r) => r.hawlStart && r.aboveNisab)) status = "info";
		const describe = (r: ZakatReading) => {
			const name = r.basis === "gold" ? "Gold" : "Silver";
			if (!r.aboveNisab)
				return `${name} nisab (${c.say.whole(r.nisabCents)}): below it.`;
			return `${name} nisab (${c.say.whole(r.nisabCents)}): ${recorded ? "hawl" : "suggested hawl"} from ${c.say.dayAround(r.hawlStart ?? today, today)}, due around ${c.say.dayAround(r.dueDay ?? addDays(today, HAWL_DAYS), today)}, about ${c.say.whole(r.estimatedDueCents)}.`;
		};
		const prices = z.pricesAsOf
			? `Metal prices set on ${c.say.dayAround(z.pricesAsOf, today)}.`
			: "";
		const missing = bases
			.filter((b) => nisabCents(c, b) === null)
			.map((b) => (b === "gold" ? "gold" : "silver"));
		const ask = missing.length
			? `Give the price of a gram of ${missing.join(" and ")} in Settings: the nisab is worked out from it.`
			: "";
		let message: string;
		// a nisab is held against what they own, which only the bank tells
		if (c.written)
			return {
				decided,
				readings: [],
				continuityUsed: continuity,
				continuityChosen: z.continuity !== null,
				pricesAsOf: z.pricesAsOf,
				deductedDebtCents: 0,
				status: "neutral",
				message:
					"What you own is not known without a bank, so there is nothing to work zakat out from yet.",
			};
		if (z.paidThisHawl) message = "Zakat paid for this hawl.";
		else if (readings.length === 0) message = ask;
		else if (decided)
			message = `${describe(readings[0] as ZakatReading)} ${prices}`.trim();
		else {
			const parts = [
				`${readings.length === 1 ? "Your reading" : "Two readings"} until you settle them with your reference. ${readings.map(describe).join(" ")}`,
			];
			if (z.continuity === null)
				parts.push(
					"Continuity not chosen yet: these use the start and end of the hawl only (a dip below the nisab in between does not restart it).",
				);
			if (withDebtsDeducted)
				parts.push(
					`With the debt to ${c.loan} deducted (${c.say.whole(c.balances.debtLeft(today))}): ${withDebtsDeducted.map(describe).join(" ")}`,
				);
			parts.push(prices, ask);
			message = parts.filter(Boolean).join(" ");
		}
		return {
			decided,
			readings,
			withDebtsDeducted,
			continuityUsed: continuity,
			continuityChosen: z.continuity !== null,
			pricesAsOf: z.pricesAsOf,
			deductedDebtCents: deduct ? c.balances.debtLeft(today) : 0,
			status,
			message,
		};
	});
}
