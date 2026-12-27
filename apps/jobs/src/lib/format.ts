// Pay and days in words, for the screens and the tools alike. Numbers follow the person's own locale; the
// frame writes the days, in English words and in the order of their country.
//
//   const { pay, day } = useFormat();     // in a component (use-format.ts)
//   const { pay, day } = formatFor(who);  // anywhere else

import { daysBetween, formatDay } from "@lifewright/app/dates";

import type { Pay } from "#/jobs/contract";
import { forAYear } from "#/jobs/engine/pay";
import { PER } from "#/jobs/words";

export type Style = {
	locale: string;
	currency: string;
	/** a day of another year is written with its year, unless it is near: in January, "22 Dec" is enough */
	today: string;
};

const NBSP = "\u00a0";

export function formatFor({ locale, currency, today }: Style) {
	const amount = (n: number, of = currency) =>
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: of,
			// an hour has cents, a year has none
			minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
			maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
			numberingSystem: "latn",
		}).format(n);
	const range = ({
		min,
		max,
		currency: of,
	}: Pick<Pay, "min" | "max" | "currency">): string => {
		if (min !== null && max !== null && min !== max)
			return `${amount(min, of)} to ${amount(max, of)}`;
		if (max === null && min !== null) return `from ${amount(min, of)}`;
		return `${min === null ? "up to " : ""}${amount(max ?? min ?? 0, of)}`;
	};
	const year = (day: string) =>
		day.slice(0, 4) === today.slice(0, 4) ||
		Math.abs(daysBetween(day, today)) < 180
			? {}
			: { year: "numeric" as const };
	const long = (day: string) =>
		formatDay(day, locale, {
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
		/** As it is written: "£45,000 to £52,000", "from £45,000", for a year; "£14 to £16 an hour" */
		pay: (p: Pay): string => `${range(p)}${p.per ? ` ${PER[p.per]}` : ""}`,
		/** What a pay by the hour or by the month makes in a year, and what was counted: "about £27,300 to £31,200
		 * a year, for 52 weeks of 37.5 hours". Null: it is for a year already, or nobody can say. */
		payInAYear: (p: Pay): string | null => {
			const year = forAYear(p);
			if (!year?.counted) return null;
			// the hours as they write a number: "37,5" beside "52 650 $"
			const counted = p.hours
				? year.counted.replace(
						String(p.hours),
						new Intl.NumberFormat(locale).format(p.hours),
					)
				: year.counted;
			return `about ${range(year)} a year, for ${counted}`;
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
			formatDay(day, locale, {
				day: "numeric",
				month: "short",
				...year(day),
			}).replaceAll(" ", NBSP),
		month: (day: string) => formatDay(day, locale, { month: "short" }),
	};
}
export type Format = ReturnType<typeof formatFor>;
