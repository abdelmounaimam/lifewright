// How the person counts and reads: kilos or pounds, centimetres or inches, the day their week starts on,
// the way they write a date. The logbook always holds kilos and centimetres: a value is changed only when
// it is shown or typed, and only here.
//
// Module state, like the plan in use (program.ts): the shell sets it from the person signed in, the server
// for the person it works for, before each piece of work that has no await in it (withBook of
// src/server/person.server.ts).

import { wordsIn } from "@lifewright/app/dates";

export type Unit = "kg" | "lb";
export type Measure = {
	/** of what they lift */
	unit: Unit;
	/** of what they weigh: it may be the other one */
	body: Unit;
	length: "cm" | "in";
	/** 1 is Monday, 7 is Sunday */
	weekStartsOn: number;
	/** BCP 47: how a number and a date are written */
	locale: string;
	/** the days of this person are those of this zone; null: the device's own */
	timeZone: string | null;
};

export const NEUTRAL: Measure = {
	unit: "kg",
	body: "kg",
	length: "cm",
	weekStartsOn: 1,
	locale: "en-GB",
	timeZone: null,
};

let current: Measure = NEUTRAL;
let decimal = ".";

/** The person's units and formats, from the frame's Viewer or Subject (they have the same fields). */
export const measureOf = (p: {
	units: { weight: Unit; gym?: Unit; height: "cm" | "ft" };
	weekStartsOn: number;
	locale: string;
	timeZone?: string;
}): Measure => ({
	unit: p.units.gym ?? p.units.weight,
	body: p.units.weight,
	length: p.units.height === "ft" ? "in" : "cm",
	weekStartsOn: p.weekStartsOn,
	locale: p.locale,
	timeZone: p.timeZone ?? null,
});

/** Today in a time zone (the device's own when null), YYYY-MM-DD. */
export const dayIn = (timeZone: string | null, d = new Date()) =>
	// en-CA writes YYYY-MM-DD
	new Intl.DateTimeFormat("en-CA", {
		timeZone: timeZone ?? undefined,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(d);

const dayMemo = new Map<string, string>();
/** The day a moment fell on, where the person is. Asked for the same few moments again and again (the
 * history of plans, for every workout), so the answers are kept. */
export function dayAt(ms: number) {
	const key = `${current.timeZone ?? ""}|${ms}`;
	let day = dayMemo.get(key);
	if (!day) {
		if (dayMemo.size > 2000) dayMemo.clear();
		day = dayIn(current.timeZone, new Date(ms));
		dayMemo.set(key, day);
	}
	return day;
}

export function setMeasure(m: Measure) {
	current = m;
	// the digits of a field must be read back by it: Western ones everywhere, the person's own separator
	decimal =
		new Intl.NumberFormat(m.locale, { numberingSystem: "latn" })
			.formatToParts(1.5)
			.find((p) => p.type === "decimal")?.value ?? ".";
}
export const measure = () => current;
/** "kg" or "lb", for a weight they lift */
export const unit = () => current.unit;
/** "kg" or "lb", for their body: give it to every function below that writes or reads a body weight */
export const bodyUnit = () => current.body;
/** "cm" or "in" */
export const lengthUnit = () => current.length;

const KG_PER_LB = 0.45359237;
const CM_PER_IN = 2.54;
const round = (x: number, step: number) => Math.round(x / step) * step;

/** Kilos as the person counts them. Pounds are rounded to 0.05, finer than any plate, so a weight typed
 * in pounds reads the same when it comes back from kilos. */
export const fromKg = (kg: number, of: Unit = current.unit) =>
	of === "lb" ? round(kg / KG_PER_LB, 0.05) : kg;
/** What the person typed, in kilos (to the gram, so the same pounds are always the same kilos). */
export const toKg = (v: number, of: Unit = current.unit) =>
	of === "lb" ? Math.round(v * KG_PER_LB * 1000) / 1000 : v;
/** A computed weight (last time plus a step), snapped to one the person can type. */
export const snapKg = (kg: number) =>
	current.unit === "lb" ? toKg(fromKg(kg)) : Math.round(kg * 1000) / 1000;

export const fromCm = (cm: number) =>
	current.length === "in" ? Math.round((cm / CM_PER_IN) * 10) / 10 : cm;
export const toCm = (v: number) =>
	current.length === "in" ? Math.round(v * CM_PER_IN * 100) / 100 : v;

/** A number written their way: "62.5", "62,5". At most `digits` decimals, none that is a zero. */
export function fmtNum(n: number, digits = 2) {
	const s = n.toFixed(digits);
	const short = s.includes(".") ? s.replace(/\.?0+$/, "") : s;
	return (short === "-0" ? "0" : short).replace(".", decimal);
}
/** Always `digits` decimals: "80.0". */
export const fmtFixed = (n: number, digits = 1) =>
	n.toFixed(digits).replace(".", decimal);

/** The locale of the words: English, in the order of their country (the frame decides). */
export const words = () => wordsIn(current.locale);
