// Pay and days in words, for the screens and the tools alike. Numbers and the order of a date follow the
// person's own locale; the words are English, like the rest of the app.
//
//   const { pay, day } = useFormat();     // in a component (use-format.ts)
//   const { pay, day } = formatFor(who);  // anywhere else

import { daysBetween, formatDay } from "@lifewright/app/dates";

import type { Pay } from "#/jobs/contract";

export type Style = {
	locale: string;
	currency: string;
	/** a day of another year is written with its year, unless it is near: in January, "22 Dec" is enough */
	today: string;
};

const NBSP = "\u00a0";

export function formatFor({ locale, currency, today }: Style) {
	const words = /^en\b/i.test(locale) ? locale : "en-GB";
	const amount = (n: number, of = currency) =>
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: of,
			maximumFractionDigits: 0,
			numberingSystem: "latn",
		}).format(n);
	const year = (day: string) =>
		day.slice(0, 4) === today.slice(0, 4) ||
		Math.abs(daysBetween(day, today)) < 180
			? {}
			: { year: "numeric" as const };
	const long = (day: string) =>
		formatDay(day, words, {
			weekday: "short",
			day: "numeric",
			month: "short",
			...year(day),
		});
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
		day: long,
		/** the last day for something: "until Thu 9 Apr", "today", "it was for Thu 9 Apr" */
		until: (day: string) =>
			day === today
				? "today"
				: day < today
					? `it was for ${long(day)}`
					: `until ${long(day)}`,
		/** "9 Apr" */
		shortDay: (day: string) =>
			formatDay(day, words, {
				day: "numeric",
				month: "short",
				...year(day),
			}).replaceAll(" ", NBSP),
		month: (day: string) => formatDay(day, words, { month: "short" }),
	};
}
export type Format = ReturnType<typeof formatFor>;
