// How a figure is written for one person: their locale, and the units they count in. Everything is kept
// in kcal, kg, grams and millilitres; what is shown in kJ or lb is converted here and nowhere else.
//
//   const { fmtKcal, fmtKg } = useFormat();        // in a component (src/lib/use-format.ts)
//   const { fmtKcal, fmtKg } = formatFor(style);   // anywhere else
//
// Rounding only happens here. The words are English like the rest of the app; the order of a date
// follows the locale when it is an English one.

import type { Day, QuantityUnit } from "../contract";
import { KJ_PER_KCAL } from "./energy";

export const NBSP = "\u00a0";
export const NNBSP = "\u202f";
const MINUS = "\u2212";
const TIMES = "\u00d7";
export const KG_PER_LB = 0.45359237;

/** How to write for one person: a part of the frame's Viewer and of its Subject. */
export interface FoodStyle {
	/** BCP 47, "en-GB" */
	locale: string;
	units: { weight: "kg" | "lb"; energy: "kcal" | "kJ" };
}

/** Nobody known: the frame's neutral place. */
export const NEUTRAL_STYLE: FoodStyle = {
	locale: "en-GB",
	units: { weight: "kg", energy: "kcal" },
};

export type FoodFormat = ReturnType<typeof build>;

const kept = new Map<string, FoodFormat>();

/** The formats of one person. The same object for the same style. */
export function formatFor(style: FoodStyle): FoodFormat {
	const { weight, energy } = style.units;
	const key = `${style.locale}|${weight}|${energy}`;
	let f = kept.get(key);
	if (!f) {
		f = build({ locale: style.locale, units: { weight, energy } });
		kept.set(key, f);
	}
	return f;
}

const round = (n: number, decimals: number) => {
	const by = 10 ** decimals;
	return Math.round(n * by) / by;
};

function build(style: FoodStyle) {
	const { locale, units } = style;
	const words = /^en\b/i.test(locale) ? locale : "en-GB";
	const formats = new Map<string, Intl.NumberFormat>();
	const nf = (min: number, max: number) => {
		const key = `${min}:${max}`;
		let f = formats.get(key);
		if (!f) {
			// Western digits everywhere: a field must be able to read back what it shows. Four digits are
			// grouped like the longer ones ("1.830"), so a column of figures reads the same
			f = new Intl.NumberFormat(locale, {
				numberingSystem: "latn",
				useGrouping: "always",
				minimumFractionDigits: min,
				maximumFractionDigits: max,
			} as Intl.NumberFormatOptions & { useGrouping: "always" });
			formats.set(key, f);
		}
		return f;
	};
	const part = (type: string) =>
		nf(1, 1)
			.formatToParts(1234567.5)
			.find((p) => p.type === type)?.value;
	const group = part("group") ?? ",";
	const decimal = part("decimal") ?? ".";

	/** A number with exactly `decimals` decimals, or at most `decimals` when `trim` is set. */
	function fmtNumber(n: number, decimals = 0, trim = false): string {
		if (!Number.isFinite(n)) return "?";
		const size = Number(Math.abs(n).toFixed(decimals));
		const s = nf(trim ? 0 : decimals, decimals).format(size);
		return n < 0 && size !== 0 ? `${MINUS}${s}` : s;
	}

	/** Whole number: "1,830". */
	const fmtInt = (n: number) => fmtNumber(n, 0);

	/** A quantity as typed: up to two decimals, trailing zeros dropped ("150", "13.5", "0.25"). */
	const fmtAmount = (n: number) => fmtNumber(n, 2, true);

	function signed(n: number, decimals: number): string {
		const s = fmtNumber(n, decimals);
		return n > 0 && Number(n.toFixed(decimals)) !== 0 ? `+${s}` : s;
	}

	// ---- energy

	const kj = units.energy === "kJ";
	/** "kcal" or "kJ" */
	const energyUnit = units.energy;
	/** What they read for a stored figure: 100 kcal is 418.4 kJ. */
	const energyOf = (kcal: number) => (kj ? kcal * KJ_PER_KCAL : kcal);
	/** What is stored for a figure they typed. */
	const kcalFrom = (typed: number) =>
		kj ? round(typed / KJ_PER_KCAL, 2) : typed;
	/** The figure alone, whole: "1,830". */
	const fmtEnergy = (kcal: number) => fmtInt(energyOf(kcal));
	/** "1,830 kcal" */
	const fmtKcal = (kcal: number) => `${fmtEnergy(kcal)}${NBSP}${energyUnit}`;
	/** An estimate, already rounded to 50 kcal: kJ are rounded too (to 100), never falsely precise. */
	const aboutEnergy = (kcal: number) =>
		kj ? Math.round(energyOf(kcal) / 100) * 100 : kcal;
	const fmtAbout = (kcal: number) =>
		`${fmtInt(aboutEnergy(kcal))}${NBSP}${energyUnit}`;

	// ---- body weight

	const lb = units.weight === "lb";
	/** "kg" or "lb" */
	const weightUnit = units.weight;
	const weightOf = (kg: number) => (lb ? kg / KG_PER_LB : kg);
	/** What is stored for a weight they typed: to 10 g, so a pound figure comes back as it was typed. */
	const kgFrom = (typed: number) => (lb ? round(typed * KG_PER_LB, 2) : typed);
	/** The figure alone, one decimal: "74.2". */
	const fmtWeight = (kg: number) => fmtNumber(weightOf(kg), 1);
	/** A weight as a field shows it, to type over: "74.2", "74.25". */
	const weightField = (kg: number) => fmtNumber(weightOf(kg), lb ? 1 : 2, true);
	/** Body weight, always one decimal: "74.2 kg". */
	const fmtKg = (kg: number) => `${fmtWeight(kg)}${NBSP}${weightUnit}`;
	/** A change, one decimal, with an explicit sign: "+0.4 kg", "−""0.3 kg", "0.0 kg". */
	const fmtKgDelta = (kg: number) =>
		`${signed(weightOf(kg), 1)}${NBSP}${weightUnit}`;
	/** Weekly rate: "−""0.3 kg/week", "+0.2 kg/week", "0.0 kg/week". */
	const fmtRate = (kgPerWeek: number) => `${fmtKgDelta(kgPerWeek)}/week`;
	/** Protein against body weight: "1.9 g/kg", "0.86 g/lb". */
	const fmtGPerKg = (perKg: number) =>
		lb
			? `${fmtNumber(perKg * KG_PER_LB, 2)}${NBSP}g/lb`
			: `${fmtNumber(perKg, 1)}${NBSP}g/kg`;

	// ---- food

	/**
	 * Grams of a nutrient (EU 2012 guidance for labels): whole grams from 10 g, one decimal from 0.5 to
	 * 10 g ("8.5 g", "5 g"), "< 0.5 g" below, "0 g" for zero. With `precise: false`, always whole grams
	 * (compact rows and sentences).
	 */
	function fmtGrams(n: number, opts: { precise?: boolean } = {}): string {
		const a = Math.abs(n);
		if (opts.precise === false || a >= 9.95) return `${fmtInt(n)}${NBSP}g`;
		if (a === 0) return `0${NBSP}g`;
		if (a < 0.5) return `<${NBSP}${fmtNumber(0.5, 1)}${NBSP}g`;
		return `${fmtNumber(n, 1, true)}${NBSP}g`;
	}

	/** A share: 0.734 is "73%", in the locale's spacing. */
	const percents = new Intl.NumberFormat(locale, {
		numberingSystem: "latn",
		style: "percent",
		maximumFractionDigits: 2,
	});
	const fmtPercent = (share: number) => percents.format(round(share, 2));
	/** A share that keeps its decimals: 0.0025 is "0.25%". */
	const fmtPercentExact = (share: number) => percents.format(share);

	/**
	 * A logged quantity, short and readable:
	 *   150 g -> "150 g", 250 ml -> "250 ml",
	 *   1 serving "1 pot (125 g)" -> "1 pot (125 g)",
	 *   2 servings "1 pot (125 g)" -> "2 × pot (125 g)" (the label's leading "1 " is dropped),
	 *   a serving without label -> "2 servings".
	 */
	function fmtQuantity(
		quantity: number,
		unit: QuantityUnit,
		servingLabel?: string | null,
	): string {
		if (unit === "g" || unit === "ml")
			return `${fmtNumber(quantity, 1, true)}${NBSP}${unit}`;
		const q = fmtAmount(quantity);
		const label = servingLabel?.trim();
		if (!label) return `${q}${NBSP}${quantity === 1 ? "serving" : "servings"}`;
		const bare = label.replace(/^1\s+/, "");
		if (quantity === 1)
			return label === bare ? `1${NBSP}${TIMES}${NBSP}${label}` : label;
		return `${q}${NBSP}${TIMES}${NBSP}${bare}`;
	}

	/**
	 * A number typed on a phone keyboard, or null when it is not one. A comma and a point both work for
	 * the decimals, whatever the locale, unless exactly three digits follow the one that groups thousands
	 * there ("1,500" is 1500 in English and 1.5 in French). Spaces group thousands, a separator may be
	 * first or last while typing ("12," is 12). No sign, no letter.
	 */
	function parseDecimal(raw: string): number | null {
		let s = raw.trim().replace(/(?<=\d)[\s\u00a0\u202f'’](?=\d{3}(\D|$))/g, "");
		if (
			(group === "," || group === ".") &&
			new RegExp(
				`^[1-9]\\d{0,2}(\\${group}\\d{3})+(\\${group === "," ? "." : ","}\\d*)?$`,
			).test(s)
		)
			s = s.replaceAll(group, "");
		if (!/^(\d+([.,]\d*)?|[.,]\d+)$/.test(s)) return null;
		const n = Number(s.replace(",", "."));
		return Number.isFinite(n) ? n : null;
	}

	// ---- days

	const date = (day: Day, o: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat(words, { ...o, timeZone: "UTC" })
			.format(new Date(`${day}T12:00:00Z`))
			// three letters for every month: "Sep", where British English writes "Sept"
			.replace(/\bSept\b/, "Sep");
	/** "9 Nov", or "9 Nov 2026" with the year. */
	const fmtDay = (day: Day, withYear = false) =>
		date(day, {
			day: "numeric",
			month: "short",
			year: withYear ? "numeric" : undefined,
		});
	/** "Thu 19 Nov", or "Thursday 19 Nov" with `long`. */
	const fmtWeekday = (day: Day, long = false) =>
		`${date(day, { weekday: long ? "long" : "short" })} ${fmtDay(day)}`;
	/** "Saturday 21 November", with the year on request. */
	const fmtLongDay = (day: Day, withYear = false) =>
		`${date(day, { weekday: "long" })} ${date(day, {
			day: "numeric",
			month: "long",
			year: withYear ? "numeric" : undefined,
		})}`;

	return {
		style,
		/** what separates the decimals here: "." or "," */
		decimal,
		fmtNumber,
		fmtInt,
		fmtAmount,
		energyUnit,
		energyOf,
		kcalFrom,
		fmtEnergy,
		fmtKcal,
		aboutEnergy,
		fmtAbout,
		weightUnit,
		weightOf,
		kgFrom,
		fmtWeight,
		weightField,
		fmtKg,
		fmtKgDelta,
		fmtRate,
		fmtGPerKg,
		fmtGrams,
		fmtPercent,
		fmtPercentExact,
		fmtQuantity,
		parseDecimal,
		fmtDay,
		fmtWeekday,
		fmtLongDay,
	};
}
