// Shared by the engine's behaviour tests (*.test.ts): the mock snapshot on a day, day ranges, the days
// the scans visit, and the text helpers. Not imported by the app.

import type { AffordVerdict, Snapshot } from "../contract";
import { alexSettings, mockSnapshot } from "./fixture";

/** The mock snapshot at 10:00 UTC on day `d`. */
export const at = (d: string, overrides: Partial<Snapshot> = {}) =>
	mockSnapshot(new Date(`${d}T10:00:00Z`), overrides);

/** Alex with a steeper schedule for the loan, £500 a month from February 2027: behind by April. */
export function behind(d: string, overrides: Partial<Snapshot> = {}): Snapshot {
	const settings = alexSettings();
	settings.loan.plan = settings.loan.plan
		.slice(0, 5)
		.map((p, i) => ({ ...p, amountCents: i < 4 ? 50_000 : 40_000 }));
	return at(d, { settings, ...overrides });
}

/** Alex with a first level of `cents` by the end of 2026, too high to be reached in time. */
export function highFirstLevel(
	d: string,
	cents = 350_000,
	overrides: Partial<Snapshot> = {},
): Snapshot {
	const settings = alexSettings();
	const first = settings.emergencyLevels[0];
	if (first) first.cents = cents;
	const s = at(d, { settings, ...overrides });
	return {
		...s,
		goals: s.goals.map((g) =>
			g.id === "goal-emergency" ? { ...g, targetCents: cents } : g,
		),
	};
}

/** Alex as if they had changed home and gym in September 2026, and let the transport pass go. */
export function moved(d: string): Snapshot {
	const s = at(d);
	const before: Record<string, string> = {
		"Northside Lettings": "Old Mill Lettings",
		"Peak Gym": "Corner Gym",
		"City Transport Pass": "City Transport Pass",
	};
	return {
		...s,
		transactions: s.transactions.flatMap((t) => {
			const old = before[t.merchant];
			if (!old) return [t];
			if (t.bookingDate < "2026-09-01") return [{ ...t, merchant: old }];
			return old === t.merchant ? [] : [t];
		}),
	};
}

/** Every `step` days from `from` to `to`, both included. */
export const days = (from: string, to: string, step = 1) => {
	const out: string[] = [];
	for (
		let d = new Date(`${from}T10:00:00Z`);
		d <= new Date(`${to}T10:00:00Z`);
		d = new Date(d.getTime() + step * 86_400_000)
	)
		out.push(d.toISOString().slice(0, 10));
	return out;
};

/** Text with its no-break spaces (U+00A0, U+202F) as plain spaces. */
export const sp = (x: string) => x.replace(/[  ]/g, " ");

/** The verdicts that buy now. */
export const NOW = new Set<AffordVerdict>(["yes", "yes_from_envelope"]);

/** The days the per-day scans visit: short and full months, payday, the turn of the year. */
export const DATES = [
	"2026-11-17",
	"2026-11-30",
	"2026-12-02",
	"2027-01-02",
	"2027-02-20",
	"2027-07-03",
];
