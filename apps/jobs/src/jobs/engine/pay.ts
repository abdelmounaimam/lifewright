// A pay as the company writes it, by the hour or for a year, and what it makes in a year when that can be
// said honestly. A pay is kept and shown as it is written; the year is only for the floor and the figures.

import { parseNumber } from "@lifewright/app/numbers";

import type { Pay, Per } from "#/jobs/contract";

const WEEKS = 52;
const MONTHS = 12;

export type YearlyPay = {
	min: number | null;
	max: number | null;
	currency: string;
	/** what was counted; null: it was written for a year */
	counted: string | null;
};

/**
 * What a pay makes in a year before tax. Null when nobody can say it: an hour without the hours of a week,
 * and a day, since nobody knows how many days are sold in a year.
 */
export function forAYear(pay: Pay): YearlyPay | null {
	const { per, hours, currency } = pay;
	const [times, counted] = !per
		? [1, null]
		: per === "month"
			? [MONTHS, `${MONTHS} months`]
			: per === "week"
				? [WEEKS, `${WEEKS} weeks`]
				: per === "hour" && hours
					? [WEEKS * hours, `${WEEKS} weeks of ${hours} hours`]
					: [null, null];
	if (times === null) return null;
	const year = (n: number | null) =>
		n === null ? null : Math.round(n * times);
	return { min: year(pay.min), max: year(pay.max), currency, counted };
}

/** The figure a floor is compared with. */
export const topOf = (pay: Pick<YearlyPay, "min" | "max">): number =>
	pay.max ?? pay.min ?? 0;

// ---- in the words of an offer ----

const CODES = "CAD|USD|AUD|NZD|EUR|GBP|CHF";
const SIGN = String.raw`(?:${CODES}|CA\$|C\$|US\$|AU\$|\$|€|£)`;
const AMOUNT = String.raw`(?:\d{1,3}(?:[ .,'’]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?: ?k)?`;
const ONE = String.raw`(${SIGN})? ?(${AMOUNT})(?: ?(${SIGN})(?![a-z]))?(?: (${CODES})\b)?`;
const PER: Record<string, Per | "year"> = Object.fromEntries(
	(
		[
			["hour", "hour hr h heure stunde std hora"],
			["day", "day jour tag día dia"],
			["week", "week wk semaine sem woche semana"],
			["month", "month mo mois monat mes"],
			["year", "year yr annum an année jahr año"],
		] as const
	).flatMap(([per, words]) => words.split(" ").map((w) => [w, per])),
);
const PERIOD = String.raw`(?: (?:brute?s?|gross|before tax|brutto|brutos?|avant impôts?),?)? ?(?:/|(?:per|an?|par|pro|por|al|de) |(?:de |à )?l['’])? ?(${Object.keys(PER).join("|")})(?![\p{L}])`;
const PAY = new RegExp(
	String.raw`(?<![\p{L}\d.,$€£])${ONE}(?: ?(?:-|–|—|to|and|à|a|et|bis|und|y) ?${ONE})?${PERIOD}`,
	"giu",
);
/** Words that make sure an amount is what the job pays. By the hour, nothing else is usual. */
const SAYS_PAY =
	/salar|salaire|\bpay\b|wage|compensation|r[ée]mun[ée]ration|gehalt|vergütung|sueldo|\btaux\b|\brate\b|\btjm\b|\bbrut|\bgross\b/i;
/** Money that is not the pay. */
const NOT_THE_PAY =
	/bonus|\bprime|allowance|indemnit|stipend|budget|rembours|reimburs|ticket|overtime|suppl[ée]mentaire|parking|training|formation|download/i;
const HOURS =
	/(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)[ -]?(?:h|hours?|hrs?|heures?|stunden|horas)\b ?(?:(?:of work|de travail) )?(?:per|an?|par|pro|por|a la|\/)? ?(?:week|wk|semaine|sem|woche|semana)\b/giu;

const spaced = (text: string) => text.replaceAll(/[^\S\n]+/gu, " ");
const only = <T>(found: T[]): T | null =>
	new Set(found.map((f) => JSON.stringify(f))).size === 1 ? found[0] : null;

/** The hours of a week that the text writes. Two different ones say nothing sure. */
function hoursIn(text: string): number | null {
	const found = [...text.matchAll(HOURS)].flatMap((m) => {
		// "35 to 40 hours a week"
		if (/\d ?(?:-|–|to|à|a|bis) ?$/iu.test(text.slice(0, m.index)))
			return [Number.NaN];
		const n = Number(m[1].replace(",", "."));
		return n >= 5 && n <= 60 ? [n] : [];
	});
	return only(found) || null;
}

/**
 * The pay that the words of an offer say, or null: when none is written, when two differ, or when nothing
 * says that the money is the pay. A bare "$" is the dollar of `dollar`, the person's own currency when they
 * added the offer themselves; null: nobody knows which dollar it is.
 */
export function payIn(text: string, dollar: string | null): Pay | null {
	const words = spaced(text);
	const sentences = words.split(/\n+|(?<=[.;!?]) (?=\p{Lu})/u);
	const found = sentences.flatMap((sentence, i) =>
		[...sentence.matchAll(PAY)].flatMap((m) => {
			const [, sign1, from, sign2, code1, sign3, to, sign4, code2, unit] = m;
			const per = PER[unit.toLowerCase()];
			if (NOT_THE_PAY.test(sentence)) return [];
			// "Salary" is often a title, alone on the line before
			const said = `${sentences[i - 1] ?? ""} ${sentence}`;
			if (per !== "hour" && !SAYS_PAY.test(said)) return [];
			const currency = only(
				[code1, code2, sign1, sign2, sign3, sign4]
					.filter((s) => s !== undefined)
					// "$27 CAD": the letters say which dollar
					.filter((s, _, all) => s !== "$" || all.every((x) => x === "$"))
					.map((s) => currencyOf(s, dollar)),
			);
			const [low, high] = [from, to].map((n) =>
				n === undefined ? null : parseNumber(n, { decimals: 2 }),
			);
			if (!currency || !low || (to !== undefined && !high)) return [];
			// "27 à 31 k€" says thousands once
			const k = /k$/i.test(to ?? "") && !/k$/i.test(from) ? 1000 : 1;
			const [min, max] = [low * k, high ?? low * k].sort((a, b) => a - b);
			return [{ min, max, currency, ...(per !== "year" && { per }) }];
		}),
	);
	const pay = only(found);
	if (!pay) return null;
	const hours = pay.per === "hour" ? hoursIn(words) : null;
	return hours ? { ...pay, hours } : pay;
}

function currencyOf(sign: string, dollar: string | null): string | null {
	const s = sign.toUpperCase();
	if (/^[A-Z]{3}$/.test(s)) return s;
	return (
		{ CA$: "CAD", C$: "CAD", US$: "USD", AU$: "AUD", "€": "EUR", "£": "GBP" }[
			s
		] ?? dollar
	);
}

/** The person's currency when they write it "$", else null. */
export const theirDollar = (currency: string): string | null =>
	new Intl.NumberFormat("en", {
		style: "currency",
		currency,
		currencyDisplay: "narrowSymbol",
	})
		.format(1)
		.startsWith("$")
		? currency
		: null;
