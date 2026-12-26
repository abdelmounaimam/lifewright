// An amount taken out of a text, whatever the currency and the side its symbol stands on: the engine
// writes its sentences and its figures in the person's own format, and a screen sets the number and
// the unit apart, or shows the amount at the end of a row.

import { MINUS, type MoneyFormat } from "./money";

const SPACE = "\\s\\u00a0\\u202f";
const NUMBER = `\\d+(?:[${SPACE}.,'’]\\d{3})*(?:[.,]\\d{1,3})?`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The source of a regular expression for one amount: "−£1,234.50", "1 234,50 €". No group in it. */
export function amountSource(f: MoneyFormat): string {
	const symbol = escape(f.symbol);
	return f.symbolFirst
		? `[+−-]?${symbol}[${SPACE}]?${NUMBER}`
		: `[+−-]?${NUMBER}[${SPACE}]?${symbol}`;
}

export type FigureParts = { value: string; unit?: string; suffix?: string };

/**
 * A headline figure: the number, its unit one step smaller, and what follows. A symbol written before
 * the number stays with it ("£34"), one written after becomes the unit ("34" and "€"):
 * "34 € / day" → 34, €, "/ day"; "£34 / day" → £34, "/ day"; "37%" → 37, %; "2.1 months" → 2.1, months.
 */
export function figureParts(text: string, f: MoneyFormat): FigureParts {
	const t = text.trim();
	const amount = new RegExp(`^(${amountSource(f)})(?:[${SPACE}]+(.+))?$`, "u");
	const m = amount.exec(t);
	if (m) {
		const suffix = m[2] || undefined;
		if (f.symbolFirst) return { value: m[1], suffix };
		const number = m[1].slice(0, -f.symbol.length).trim();
		return { value: number, unit: f.symbol, suffix };
	}
	const other = new RegExp(
		`^([+−-]?${NUMBER})[${SPACE}]*(%|[^\\d${SPACE}]+)(?:[${SPACE}]+(.+))?$`,
		"u",
	).exec(t);
	if (other)
		return { value: other[1], unit: other[2], suffix: other[3] || undefined };
	return { value: t };
}

/** An amount the engine wrote, read back with its sign; null when it is not one. */
export function readAmount(text: string, f: MoneyFormat): number | null {
	const t = text.trim();
	const cents = f.parseAmount(t);
	return cents !== null && /^[−-]/.test(t) ? -cents : cents;
}

/** A chart's axis: "2K", "−1.5K", "500", without the currency (the figures around the chart have it). */
export function axisNumber(value: number, f: MoneyFormat): string {
	const body = new Intl.NumberFormat(f.style.locale, {
		numberingSystem: "latn",
		notation: "compact",
		maximumFractionDigits: 1,
	}).format(Math.abs(value));
	return value < 0 && body !== "0" ? `${MINUS}${body}` : body;
}
