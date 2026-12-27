// How a figure, a day or an hour is written for a person. Screens (useFormat) and tools share it.

import { formatDay } from "@lifewright/app/dates";

export type Style = {
	locale: string;
	currency: string;
	units: { distance: "km" | "mi" };
};

const KM_PER_MILE = 1.609344;
const SQUARE_FEET = 10.7639;

/** Homes are measured in square feet in the United States only; everywhere else square metres are
 * understood. */
export const inSquareFeet = (locale: string) =>
	new Intl.Locale(locale).maximize().region === "US";

/** What an amount of theirs is written with: "£", "€", "CHF" */
export const signOf = ({
	locale,
	currency,
}: Pick<Style, "locale" | "currency">) =>
	new Intl.NumberFormat(locale, { style: "currency", currency })
		.formatToParts(0)
		.find((p) => p.type === "currency")?.value ?? currency;

/** "40 min", "1 h 15" */
export const duration = (minutes: number) =>
	minutes < 60
		? `${minutes} min`
		: `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")}` : ""}`;

export function textsFor({ locale, currency, units }: Style) {
	const number = (n: number, digits = 0) =>
		new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(n);
	const feet = inSquareFeet(locale);
	return {
		/** cents only when there are some */
		money: (n: number) =>
			new Intl.NumberFormat(locale, {
				style: "currency",
				currency,
				...(Number.isInteger(n) ? { maximumFractionDigits: 0 } : {}),
			}).format(n),
		area: (m2: number) =>
			feet
				? `${number(m2 * SQUARE_FEET)} sq ft`
				: `${number(m2, Number.isInteger(m2) ? 0 : 1)} m²`,
		distance: (km: number) => {
			const n = units.distance === "mi" ? km / KM_PER_MILE : km;
			return `${number(n, n < 10 ? 1 : 0)} ${units.distance}`;
		},
		day: (day: string) => formatDay(day, locale),
		/** without the weekday: an axis has little room */
		dayShort: (day: string) =>
			formatDay(day, locale, { day: "numeric", month: "short" }),
		dayLong: (day: string) =>
			formatDay(day, locale, {
				weekday: "long",
				day: "numeric",
				month: "long",
			}),
		time: (time: string) =>
			new Intl.DateTimeFormat(locale, {
				hour: "2-digit",
				minute: "2-digit",
				timeZone: "UTC",
			}).format(new Date(`2026-01-01T${time}:00Z`)),
	};
}
export type Texts = ReturnType<typeof textsFor>;
