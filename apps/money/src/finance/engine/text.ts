// What the engine says, written for one person: their currency, their numbers and the order of their
// dates, always with a no-break space (U+00A0) inside an amount and before a unit, so a number never
// wraps away from it (the narrow U+202F that Intl gives reads as "1337" in some clients). The tools
// (src/server/mcp) use the same texts. Every Ctx carries them as `c.say`.

import { formatFor, type MoneyStyle } from "#/lib/money";

import type { Cents, Day, MonthKey } from "../contract";

/** The no-break space every amount, percentage and unit uses. */
export const NBSP = "\u00a0";

/** Intl's narrow no-break space (and any plain space it may give) to U+00A0. */
export const plain = (s: string) => s.replace(/[\u202f ]/g, NBSP);

export type Texts = ReturnType<typeof build>;

const kept = new WeakMap<object, Texts>();

/** The texts of one person. The same object for the same style. */
export function textsFor(style: MoneyStyle): Texts {
	const f = formatFor(style);
	let t = kept.get(f);
	if (!t) {
		t = build(f);
		kept.set(f, t);
	}
	return t;
}

function build(f: ReturnType<typeof formatFor>) {
	const oneDecimal = new Intl.NumberFormat(f.style.locale, {
		numberingSystem: "latn",
		minimumFractionDigits: 1,
		maximumFractionDigits: 1,
	});

	/** No cents from 100 up or on a whole amount, cents below ("£1.84"). */
	function money(c: Cents): string {
		const whole = Math.abs(c) >= 100 * f.unit || Math.round(c) % f.unit === 0;
		return plain(f.money(c, { cents: !whole }));
	}

	/** With its cents whatever the size: a promise of money (a cover) never rounds above what is there. */
	const exactMoney = (c: Cents): string =>
		plain(f.money(c, { cents: Math.round(c) % f.unit !== 0 }));

	/** Always rounded to the whole unit. */
	const whole = (c: Cents): string => plain(f.whole(c));

	/** Rounded to the whole unit like every screen, with its cents only under one unit (never "£0 over"). */
	const brief = (c: Cents): string =>
		Math.abs(c) < f.unit ? money(c) : whole(c);

	const signedWhole = (c: Cents): string =>
		plain(f.money(c, { cents: false, signed: true }));

	const pct = (ratio: number): string =>
		plain(f.percent(Number.isFinite(ratio) ? ratio : 0));

	/** One decimal, always: "0.1". */
	const dec1 = (n: number): string =>
		oneDecimal.format(Number.isFinite(n) ? n : 0);

	function months(n: number): string {
		const v = Number.isFinite(n) ? Math.max(0, n) : 0;
		return `${dec1(v)}${NBSP}month${Math.round(v * 10) === 10 ? "" : "s"}`;
	}

	function hours(n: number): string {
		const v = Number.isFinite(n) ? n : 0;
		return `${v >= 10 ? Math.round(v) : dec1(v)}${NBSP}hours`;
	}

	/** "Mon 30 Nov" */
	const shortDay = (d: Day): string => f.formatWeekday(d);

	/** "Mon 30 Nov", with the year when it is not the reference year: "Sun 28 Feb 2027" */
	const dayAround = (d: Day, ref: Day): string =>
		f.formatWeekday(d, d.slice(0, 4) !== ref.slice(0, 4));

	/** "December 2026", or "December" */
	function monthName(ym: MonthKey, withYear = true): string {
		const name = f.formatMonthKey(ym);
		return withYear ? name : name.replace(/\s*\d{4}$/, "");
	}

	return {
		money,
		exactMoney,
		whole,
		brief,
		signedWhole,
		pct,
		dec1,
		months,
		hours,
		shortDay,
		dayAround,
		monthName,
	};
}

/** "a", "a and b", "a, b and c". */
export const listOf = (xs: string[]) =>
	xs.length <= 1
		? (xs[0] ?? "")
		: `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/** Up to the next 1,000 of the smallest unit: £10, ¥1,000 (times `scale`, see scaleOf). */
export function round10(c: Cents, scale = 1): Cents {
	const step = 1_000 * scale;
	return Math.ceil(c / step) * step;
}

/** To the nearest 1,000 of the smallest unit (half up), an "about" figure, and never below it: a £3
 * overrun reads "about £10", never "about £0". */
export function nearest10(c: Cents, scale = 1): Cents {
	const step = 1_000 * scale;
	return Math.max(step, Math.round(c / step) * step);
}
