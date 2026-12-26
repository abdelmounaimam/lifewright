// The CSV export (Settings): their log, one row per line, or their weigh-ins. Owner scoped,
// deleted lines left out, oldest first. RFC 4180: comma separated, CRLF, a UTF-8 BOM so a spreadsheet
// reads the accents, dot decimals. A text cell that a spreadsheet would read as a formula (=, +, -, @
// first: food names come from Open Food Facts, untrusted) is prefixed with a quote.
//
//   GET /api/export.csv               → food-2026-11-21.csv (the log)
//   GET /api/export.csv?kind=weights  → food-weights-2026-11-21.csv

import { and, asc, eq, isNull } from "drizzle-orm";

import { entries, weights } from "#/db/schema";
import { MEALS } from "#/food/contract";
import { dayInTz } from "#/food/engine/meal";

import module from "../../../module.json" with { type: "json" };
import type { Db, Me } from "./me";
import { readNutrients } from "./rows";

export const LOG_COLUMNS = [
	"date",
	"meal",
	"name",
	"quantity",
	"unit",
	"grams",
	"kcal",
	"protein",
	"carbs",
	"fat",
	"estimated",
] as const;
export const WEIGHT_COLUMNS = ["date", "kg"] as const;

const MEAL_ORDER = new Map<string, number>(MEALS.map((m, i) => [m.id, i]));

/** One CSV cell: numbers rounded to 2 decimals, text quoted when needed and kept from being a formula. */
export function cell(v: string | number | boolean | null | undefined): string {
	if (v === null || v === undefined) return "";
	if (typeof v === "boolean") return v ? "yes" : "no";
	if (typeof v === "number")
		return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "";
	let s = v.replace(/\r\n?/g, "\n");
	if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
	return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(
	header: readonly string[],
	rows: (string | number | boolean | null | undefined)[][],
): string {
	return `﻿${[header.map(cell), ...rows.map((r) => r.map(cell))]
		.map((r) => r.join(","))
		.join("\r\n")}\r\n`;
}

/** Their log as CSV: one row per line, by day, meal (in the day's order), then time of logging. */
export async function logCsv(db: Db, owner: string): Promise<string> {
	const rows = await db
		.select()
		.from(entries)
		.where(and(eq(entries.owner, owner), isNull(entries.deletedAt)))
		.orderBy(asc(entries.day), asc(entries.createdAt));
	rows.sort(
		(a, b) =>
			(a.day < b.day ? -1 : a.day > b.day ? 1 : 0) ||
			(MEAL_ORDER.get(a.meal) ?? 9) - (MEAL_ORDER.get(b.meal) ?? 9) ||
			a.createdAt.getTime() - b.createdAt.getTime(),
	);
	return toCsv(
		LOG_COLUMNS,
		rows.map((r) => {
			const n = readNutrients(r.nutrients);
			const unit =
				r.unit === "serving" ? (r.servingLabel ?? "serving") : r.unit;
			return [
				r.day,
				r.meal,
				r.name,
				r.source === "quick" ? null : r.quantity,
				r.source === "quick" ? null : unit,
				// g, or ml for a drink; empty for a quick add
				r.amount,
				n.kcal,
				r.proteinUnknown ? null : n.protein,
				r.carbsFatUnknown ? null : n.carbs,
				r.carbsFatUnknown ? null : n.fat,
				r.estimated,
			];
		}),
	);
}

/** Their weigh-ins as CSV, oldest first. */
export async function weightsCsv(db: Db, owner: string): Promise<string> {
	const rows = await db
		.select()
		.from(weights)
		.where(eq(weights.owner, owner))
		.orderBy(asc(weights.day));
	return toCsv(
		WEIGHT_COLUMNS,
		rows.map((r) => [r.day, r.kg]),
	);
}

/** The download's response: private, never stored, saved under a dated name. */
export async function exportResponse(
	{ db, owner, timeZone }: Pick<Me, "db" | "owner" | "timeZone">,
	kind: string | null,
	now = new Date(),
): Promise<Response> {
	const weightsOnly = kind === "weights";
	if (kind !== null && kind !== "log" && !weightsOnly)
		return new Response("Ask for kind=log or kind=weights.", { status: 400 });
	const body = weightsOnly
		? await weightsCsv(db, owner)
		: await logCsv(db, owner);
	const name = `${module.id}-${weightsOnly ? "weights-" : ""}${dayInTz(now, timeZone)}.csv`;
	return new Response(body, {
		status: 200,
		headers: {
			"content-type": "text/csv; charset=utf-8",
			"cache-control": "private, no-store",
			"content-disposition": `attachment; filename=${name}`,
			"x-content-type-options": "nosniff",
		},
	});
}
