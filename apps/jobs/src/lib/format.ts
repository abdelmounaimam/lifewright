// Pay and days in words, for the screens and the tools alike. Numbers and the order of a date follow the
// person's own locale; the words are English, like the rest of the app.
//
//   const { pay, day } = useFormat();     // in a component (use-format.ts)
//   const { pay, day } = formatFor(who);  // anywhere else

import { formatDay } from "@lifewright/app/dates";

import type { Pay } from "#/jobs/contract";

export type Style = { locale: string; currency: string };

const NBSP = "\u00a0";

export function formatFor({ locale, currency }: Style) {
	const words = /^en\b/i.test(locale) ? locale : "en-GB";
	const amount = (n: number, of = currency) =>
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: of,
			maximumFractionDigits: 0,
			numberingSystem: "latn",
		}).format(n);
	return {
		locale,
		currency,
		amount,
		number: (n: number) => new Intl.NumberFormat(locale).format(n),
		percent: (part: number) =>
			new Intl.NumberFormat(locale, {
				style: "percent",
				maximumFractionDigits: 0,
			}).format(part),
		/** "£45,000 to £52,000", "from £45,000", for a year */
		pay: ({ min, max, currency: of }: Pay): string => {
			if (min !== null && max !== null && min !== max)
				return `${amount(min, of)} to ${amount(max, of)}`;
			if (max === null && min !== null) return `from ${amount(min, of)}`;
			return `${min === null ? "up to " : ""}${amount(max ?? min ?? 0, of)}`;
		},
		/** "Thu 9 Apr" */
		day: (day: string) => formatDay(day, words),
		/** "9 Apr", with its year when it is not the one of `today` */
		shortDay: (day: string, today?: string) =>
			formatDay(day, words, {
				day: "numeric",
				month: "short",
				...(today && today.slice(0, 4) !== day.slice(0, 4)
					? { year: "numeric" }
					: {}),
			}).replaceAll(" ", NBSP),
		month: (day: string) => formatDay(day, words, { month: "short" }),
	};
}
export type Format = ReturnType<typeof formatFor>;
