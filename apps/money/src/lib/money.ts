// Amounts and days in words, for the screens, the engine and the tools alike. An amount is an integer in
// the smallest unit of its currency (cents, pence, yen: Intl says how many make a whole one). A day is
// "YYYY-MM-DD" text and never slides to the one before in another time zone.
//
//   const { money, whole, formatDay } = useFormat();        // in a component (use-format.ts)
//   const { money, whole, formatDay } = formatFor(style);   // anywhere else
//
// Numbers follow the person's own locale. The words are English like the rest of the app: the names of the
// months, the sign of a currency ("US$", never "$US") and the letter of a thousand. The order of a date is
// the one of their country (wordsIn of the frame).

import { addDays, wordsIn } from "@lifewright/app/dates";
import { parseNumber } from "@lifewright/app/numbers";

/** How to write for one person: a part of the frame's Viewer and of its Subject. */
export type MoneyStyle = {
	/** BCP 47, "en-GB" */
	locale: string;
	/** ISO 4217, "GBP" */
	currency: string;
};

/** Nobody known: the frame's neutral place. */
export const NEUTRAL_STYLE: MoneyStyle = { locale: "en-GB", currency: "GBP" };

/** The true minus sign (U+2212): the same width as + in tabular figures, unlike the hyphen. */
export const MINUS = "\u2212";
const NBSP = "\u00a0";
const NNBSP = "\u202f";
/** What an amount that is not a number shows. */
const NOTHING = "\u2014";

export type MoneyOptions = {
	/** "+12.00" for a gain, "−12.00" for a spend, no sign for zero */
	signed?: boolean;
	/** "1.2K" (one decimal at most) */
	compact?: boolean;
	/** false: whole units only. Default: cents unless compact */
	cents?: boolean;
};

/** How many digits the smallest unit takes: 2 for most, 0 for the yen, 3 for the Kuwaiti dinar. */
export function currencyDigits(currency: string): number {
	let n = digitsOf.get(currency);
	if (n === undefined) {
		n =
			new Intl.NumberFormat("en", {
				style: "currency",
				currency,
			}).resolvedOptions().maximumFractionDigits ?? 2;
		digitsOf.set(currency, n);
	}
	return n;
}
const digitsOf = new Map<string, number>();

/** An amount in whole units ("1850.5" pounds) to the smallest unit. */
export const toCents = (amount: number, currency: string): number =>
	Math.round(amount * 10 ** currencyDigits(currency));

export type MoneyFormat = ReturnType<typeof build>;

const kept = new Map<string, MoneyFormat>();

/** The formats of one person. The same object for the same style. */
export function formatFor(style: MoneyStyle): MoneyFormat {
	const key = `${style.locale}|${style.currency}`;
	let f = kept.get(key);
	if (!f) {
		f = build({ locale: style.locale, currency: style.currency });
		kept.set(key, f);
	}
	return f;
}

/** The formats for an amount in `currency`, written as `f` writes the person's own. */
export const inCurrency = (f: MoneyFormat, currency: string): MoneyFormat =>
	currency === f.style.currency
		? f
		: formatFor({ locale: f.style.locale, currency });

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SPACES = ` ${NBSP}${NNBSP}`;
/** What some locales put around a number so that it reads from right to left: here the sentence is English. */
const MARKS = /[\u061c\u200e\u200f]/g;

/** The sign of a currency in an English sentence, as short as in their own language when it is the same. */
function symbolOf(locale: string, currency: string): string {
	const sign = (where: string, currencyDisplay: "symbol" | "narrowSymbol") =>
		new Intl.NumberFormat(where, {
			style: "currency",
			currency,
			currencyDisplay,
		})
			.formatToParts(1)
			.find((p) => p.type === "currency")?.value ?? currency;
	const own = sign(locale, "symbol");
	const english = wordsIn(locale);
	return own === sign(english, "narrowSymbol") ? own : sign(english, "symbol");
}

/** "1.2k", "3M", with the decimal sign of their locale and its space before the letter. The letter is the
 * English one: "123,5 tis." says nothing here. */
export function compactNumber(value: number, locale: string): string {
	const options = {
		numberingSystem: "latn",
		notation: "compact",
		maximumFractionDigits: 1,
	} as const;
	const own = new Intl.NumberFormat(locale, options).formatToParts(1_234_567.8);
	const at = own.findIndex((p) => p.type === "compact");
	const space = own[at - 1]?.type === "literal" ? own[at - 1]?.value : "";
	const decimal = own.find((p) => p.type === "decimal")?.value ?? ".";
	return new Intl.NumberFormat(wordsIn(locale), options)
		.formatToParts(value)
		.map((p) =>
			p.type === "decimal"
				? decimal
				: p.type === "compact"
					? // a small k is what the rest of the world writes
						`${space}${p.value === "K" && !/^en\b/i.test(locale) ? "k" : p.value}`
					: p.value,
		)
		.join("");
}

function build(style: MoneyStyle) {
	const { locale, currency } = style;
	const digits = currencyDigits(currency);
	const unit = 10 ** digits;
	const words = wordsIn(locale);
	const symbol = symbolOf(locale, currency);

	const formats = new Map<string, Intl.NumberFormat>();
	const nf = (key: string, o: Intl.NumberFormatOptions) => {
		let f = formats.get(key);
		if (!f) {
			// Western digits everywhere: a field must be able to read back what it shows
			f = new Intl.NumberFormat(locale, { numberingSystem: "latn", ...o });
			formats.set(key, f);
		}
		return f;
	};
	const inFull = (value: number, cents: boolean) =>
		nf(`m:${cents}`, {
			style: "currency",
			currency,
			minimumFractionDigits: cents ? digits : 0,
			maximumFractionDigits: cents ? digits : 0,
		})
			.formatToParts(value)
			.map((p) => (p.type === "currency" ? symbol : p.value))
			.join("")
			.replace(MARKS, "");

	const parts = nf("parts", {
		style: "currency",
		currency,
		useGrouping: true,
	}).formatToParts(1_234_567.891);
	const part = (type: string) => parts.find((p) => p.type === type)?.value;
	const group = part("group") ?? ",";
	const decimal =
		nf("d1", { maximumFractionDigits: 1 })
			.formatToParts(1.5)
			.find((p) => p.type === "decimal")?.value ?? ".";
	const symbolFirst =
		parts.findIndex((p) => p.type === "currency") <
		parts.findIndex((p) => p.type === "integer");

	/** An amount in full: "£1,234.56", "1 234,56 €". */
	function money(cents: number, opts: MoneyOptions = {}): string {
		if (!Number.isFinite(cents)) return NOTHING;
		const withCents = opts.cents ?? !opts.compact;
		// "−0" never shows: a value that rounds to zero is zero
		const smallest = withCents ? 0.5 : unit / 2;
		const value = Math.abs(cents) < smallest ? 0 : cents / unit;
		const body = opts.compact
			? short(Math.abs(value))
			: inFull(Math.abs(value), withCents);
		if (value < 0) return `${MINUS}${body}`;
		return opts.signed && value > 0 ? `+${body}` : body;
	}

	/** "£1.2k", "1,2 k€": a sign glued to the letter, a word (CHF) with its space. */
	function short(value: number): string {
		const n = compactNumber(value, locale);
		const word = /\p{L}/u.test(symbol);
		if (symbolFirst) return `${symbol}${word ? NBSP : ""}${n}`;
		return `${n}${word || !/\p{L}$/u.test(n) ? NBSP : ""}${symbol}`;
	}

	/** Whole units, no cents: headline figures and charts. */
	const whole = (cents: number) => money(cents, { cents: false });

	/** The starting value of an amount field: "12.50", "1,850", without the currency. parseAmount reads
	 * it back. */
	function centsToInput(cents: number | null | undefined): string {
		if (cents === null || cents === undefined || !Number.isFinite(cents))
			return "";
		const round = cents % unit === 0;
		return nf(`i:${round}`, {
			minimumFractionDigits: round ? 0 : digits,
			maximumFractionDigits: round ? 0 : digits,
		}).format(cents / unit);
	}

	/**
	 * What a person types for an amount, to the smallest unit: "12", "12,5", "12.50", "1 234,56", "£40".
	 * Null when it is not an amount. The sign is dropped: amounts in forms are always positive.
	 */
	function parseAmount(input: string): number | null {
		const typed = input
			.replaceAll(symbol, "")
			.replaceAll(currency, "")
			.trim()
			.replace(/^[+\u2212-]/, "");
		const n = parseNumber(typed, { locale, decimals: digits });
		return n === null ? null : Math.round(n * unit);
	}

	/** 0.374 → "37%", in the locale's spacing; the true minus sign, like amounts. */
	function percent(ratio: number, decimals = 0): string {
		if (!Number.isFinite(ratio)) return NOTHING;
		return nf(`p:${decimals}`, {
			style: "percent",
			maximumFractionDigits: decimals,
			minimumFractionDigits: decimals,
		})
			.format(ratio)
			.replace(MARKS, "")
			.replace(/^-/, MINUS);
	}

	/** One decimal at most, in the locale's own way: "1.5". */
	const decimal1 = (n: number) =>
		nf("d1", { maximumFractionDigits: 1 }).format(n);

	/** "13 h", "1.5 h", "25 min": the work time a price costs. */
	function formatHours(hours: number): string {
		if (!Number.isFinite(hours) || hours <= 0) return `0${NBSP}h`;
		if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}${NBSP}min`;
		return `${hours < 10 ? decimal1(hours) : Math.round(hours)}${NBSP}h`;
	}

	// an amount with its cents, next to the currency on the side this locale writes it
	const number = `\\d{1,3}(?:[${SPACES}${escape(group)}]\\d{3})+|\\d+`;
	const exact = `(?:${number})${escape(decimal)}\\d{${digits}}(?!\\d)`;
	const withCents = digits
		? new RegExp(
				symbolFirst
					? `${escape(symbol)}[${SPACES}]?${exact}`
					: `(?<!\\d)${exact}[${SPACES}]?${escape(symbol)}`,
				"g",
			)
		: null;

	/**
	 * Every amount with cents in `text` rounded to the whole unit, the rest kept as written: a block that
	 * shows whole amounts elsewhere never mixes "£161" with "£10.67".
	 */
	const wholeAmounts = (text: string) =>
		withCents
			? text.replace(withCents, (m) => {
					const cents = parseAmount(m);
					return cents === null ? m : whole(cents);
				})
			: text;

	// kept: a new Intl format costs more than all the sums of a screen
	const dates = new Map<string, Intl.DateTimeFormat>();
	const df = (o: Intl.DateTimeFormatOptions) => {
		const key = JSON.stringify(o);
		let f = dates.get(key);
		if (!f) {
			f = new Intl.DateTimeFormat(words, { ...o, timeZone: "UTC" });
			dates.set(key, f);
		}
		return f;
	};
	const date = (day: string, o: Intl.DateTimeFormatOptions) => {
		const d = dayDate(day);
		return Number.isNaN(d.getTime())
			? day
			: // three letters for every month: "Sep", where British English writes "Sept"
				df(o)
					.format(d)
					.replace(/\bSept\b/, "Sep");
	};

	/** "23 Nov", or "23 Nov 2026" with the year. */
	const formatDay = (day: string, withYear = false) =>
		date(day, {
			day: "numeric",
			month: "short",
			year: withYear ? "numeric" : undefined,
		});

	/** "Mon 23 Nov", or "Mon 23 Nov 2026" with the year. */
	const formatWeekday = (day: string, withYear = false) => {
		const name = date(day, { weekday: "short" });
		return name === day ? day : `${name} ${formatDay(day, withYear)}`;
	};

	/** A day header in a list: "Today", "Yesterday", "Monday 23 November" (the year when not `today`'s). */
	function dayHeading(day: string, today: string): string {
		if (day === today) return "Today";
		if (day === addDays(today, -1)) return "Yesterday";
		const name = date(day, { weekday: "long" });
		if (name === day) return day;
		return `${name} ${date(day, {
			day: "numeric",
			month: "long",
			year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
		})}`;
	}

	/** "December 2026" from "2026-12"; "Dec" short. */
	const formatMonthKey = (month: string, size: "long" | "short" = "long") =>
		/^\d{4}-\d{2}$/.test(month)
			? date(`${month}-15`, {
					month: size,
					year: size === "long" ? "numeric" : undefined,
				})
			: month;

	/** Stored text for a person (the reason of a plan version): amounts kept on one line and a month key
	 * said in words ("for 2026-11" → "for November 2026"). */
	const readableText = (text: string) =>
		glueNumbers(text).replace(/\b(\d{4})-(0[1-9]|1[0-2])\b(?!-\d)/g, (m) =>
			formatMonthKey(m),
		);

	return {
		style,
		/** how many digits the smallest unit takes, and how many of them make a whole one */
		digits,
		unit,
		/** what this locale writes for the currency: "£", "€", "CHF" */
		symbol,
		symbolFirst,
		money,
		whole,
		centsToInput,
		parseAmount,
		percent,
		decimal1,
		formatHours,
		wholeAmounts,
		formatDay,
		formatWeekday,
		dayHeading,
		formatMonthKey,
		readableText,
	};
}

// ---- days, the same for everyone

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day as a Date at noon UTC (formatting it in UTC always gives the same day back). */
export function dayDate(day: string) {
	const m = DAY_RE.exec(day);
	if (!m) return new Date(Number.NaN);
	return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
}

/** "2026-12" plus n months. */
export function addMonths(month: string, n: number) {
	const [y = 0, m = 1] = month.split("-").map(Number);
	const t = y * 12 + (m - 1) + n;
	return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** "just now", "12 min ago", "3 h ago", "2 days ago", from an ISO instant. */
export function timeAgo(iso: string | null, now = Date.now()) {
	if (!iso) return "never";
	const t = Date.parse(iso);
	if (Number.isNaN(t)) return "never";
	const min = Math.round((now - t) / 60_000);
	if (min < 1) return "just now";
	if (min < 60) return `${min} min ago`;
	const h = Math.round(min / 60);
	if (h < 24) return `${h} h ago`;
	const d = Math.round(h / 24);
	return d === 1 ? "yesterday" : `${d} days ago`;
}

/**
 * Engine text made safe to wrap: the space inside a digit group ("1 875") and the one before a unit
 * (a currency, %, h, min) become no-break spaces, so an amount never splits across two lines. Harmless
 * when the text already uses them.
 */
export function glueNumbers(text: string) {
	return text
		.replace(/(\d)[ \u202f](?=\d{3}(?!\d))/g, `$1${NNBSP}`)
		.replace(
			/(\d)[ \u202f](?=(?:\p{L}?\p{Sc}|%|h\b|min\b|[A-Z]{3}\b))/gu,
			`$1${NBSP}`,
		);
}
