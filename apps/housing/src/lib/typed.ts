// What a person types in a form, and the value it means.

import { parseNumber } from "@lifewright/app/numbers";

import { linksIn } from "#/housing/engine/links";

export type Kind =
	| "text"
	| "long"
	| "phone"
	| "email"
	| "url"
	| "amount"
	| "number"
	| "area"
	| "day"
	| "time"
	| "list"
	| "yesno"
	| "choice";

const SQUARE_FEET = 10.7639;

/** A value as it is shown in its field. */
export function toText(value: unknown, kind: Kind, feet = false): string {
	if (value === null || value === undefined) return "";
	if (Array.isArray(value)) return value.join(", ");
	if (typeof value === "boolean") return value ? "yes" : "no";
	if (kind === "area" && feet)
		return String(Math.round(Number(value) * SQUARE_FEET));
	return typeof value === "string" ? value : String(Number(value));
}

/** "1500 €" in a field in pounds is not 1500 pounds. */
export const otherCurrency = (text: string, sign: string) =>
	(text.match(/\p{Sc}/gu) ?? []).some((c) => !sign.includes(c));

/** What a field means: null when it is empty, undefined when it cannot be read. */
export function fromText(text: string, kind: Kind, feet = false): unknown {
	const typed = text.trim();
	if (kind === "list")
		return typed
			.split(/[,\n]/)
			.map((s) => s.trim())
			.filter(Boolean);
	if (!typed) return null;
	switch (kind) {
		case "yesno":
			return typed === "yes";
		case "url":
			return linksIn(typed)[0];
		// a point on the map: "48.125" has three decimals, it is not forty eight thousand
		case "number": {
			const n = Number(typed.replace(",", "."));
			return Number.isFinite(n) ? n : undefined;
		}
		case "amount":
		case "area": {
			const n = parseNumber(typed);
			if (n === null) return undefined;
			return !(kind === "area" && feet)
				? n
				: // enough digits for the same square feet to come back
					Math.round((n / SQUARE_FEET) * 10_000) / 10_000;
		}
		default:
			return typed;
	}
}
