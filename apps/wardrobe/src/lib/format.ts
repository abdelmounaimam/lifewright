import { dayIn, formatDay, formatMoment } from "@lifewright/app/dates";
import { useViewer } from "@lifewright/app/screen";
import { useMemo } from "react";

import { usd, usdLeft } from "#/pictures/contract";

/** "Atelier" + "Atelier shirt" reads "Atelier shirt", not "Atelier Atelier shirt". */
export const fullName = (i: { brand: string; name: string }) =>
	!i.brand || i.name.toLowerCase().startsWith(i.brand.toLowerCase())
		? i.name
		: `${i.brand} ${i.name}`;

/**
 * What pieces cost together. Currencies are added apart, and a missing price is said: "120 € + $40, 1 without a price".
 * One that is owned already owes nothing to the sum, so its missing price is not said; empty when only such ones are left.
 */
export function sumOf(
	pieces: { price: number | null; currency: string; owned?: boolean }[],
	money: (n: number, currency?: string) => string,
) {
	const sums = new Map<string, number>();
	let unknown = 0;
	for (const { price, currency, owned } of pieces)
		if (price === null) unknown += owned ? 0 : 1;
		else sums.set(currency, (sums.get(currency) ?? 0) + price);
	const known = [...sums]
		.map(([currency, n]) => money(n, currency))
		.join(" + ");
	if (!unknown) return known || (pieces.length ? "" : money(0));
	const without = `${unknown} without a price`;
	return known ? `${known}, ${without}` : without;
}

/** Amounts and days as the person writes them. A dollar amount is the bill of a picture, never the price of a piece. */
export function useFormat() {
	const { locale, timeZone, currency: theirs } = useViewer();
	return useMemo(() => {
		const money = (n: number, currency = theirs) =>
			new Intl.NumberFormat(locale, {
				style: "currency",
				currency,
				minimumFractionDigits: Number.isInteger(n) ? 0 : undefined,
				maximumFractionDigits: 2,
			}).format(n);
		// a day on its own is that day everywhere; a moment is a day of the person
		const dayOf = (iso: string) =>
			iso.length === 10 ? iso : dayIn(timeZone, new Date(iso));
		/** "3 Nov", the year only when it is not this one. */
		const shortDay = (iso: string) => {
			const day = dayOf(iso);
			return formatDay(day, locale, {
				day: "numeric",
				month: "short",
				...(day.slice(0, 4) !== dayIn(timeZone).slice(0, 4) && {
					year: "numeric",
				}),
			});
		};
		/** "3 Nov, 14:20" */
		const moment = (iso: string) => formatMoment(iso, { locale, timeZone });
		/** How long ago, short: "5 min", "2 h", "3 d", then the date. */
		const ago = (iso: string) => {
			const min = Math.max(
				0,
				Math.round((Date.now() - new Date(iso).getTime()) / 60_000),
			);
			if (min < 60) return `${min} min`;
			if (min < 24 * 60) return `${Math.round(min / 60)} h`;
			if (min < 30 * 24 * 60) return `${Math.round(min / (24 * 60))} d`;
			return shortDay(iso);
		};
		return {
			money,
			/** a price that may be unknown; nothing for a piece that is owned already */
			price: (n: number | null, currency?: string, owned = false) =>
				n === null ? (owned ? null : "No price") : money(n, currency),
			usd,
			usdLeft,
			day: shortDay,
			shortDay,
			moment,
			ago,
		};
	}, [locale, timeZone, theirs]);
}
