// Run: pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";

import type { PlanLine, PlanVersion } from "#/finance/contract";

import { formatFor } from "./money.ts";
import { planSavedText, upcomingOverride } from "./plan-notice.ts";

const style = {
	format: formatFor({ locale: "en-GB", currency: "GBP" }),
	loan: "Sam",
};
let n = 0;
const v = (
	effectiveMonth: string,
	lines: Partial<Record<string, number>>,
	more: Partial<PlanVersion> = {},
): PlanVersion => ({
	id: `p${++n}`,
	effectiveMonth,
	lines: Object.entries({ groceries: 30000, going_out: 15000, ...lines }).map(
		([envelope, amountCents]) => ({ envelope, amountCents }) as PlanLine,
	),
	savingsTargetCents: 0,
	debtTargetCents: 0,
	expectedNetCents: 200000,
	reason: "r",
	createdAt: `2026-11-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`,
	...more,
});

test("an upcoming version that set the changed envelope its own way is named", () => {
	const nov = v("2026-11", {});
	const dec = v("2026-12", { groceries: 28000 });
	const saved = v("2026-11", { groceries: 35000 });
	assert.equal(
		planSavedText([nov, dec], saved, style),
		"Plan saved from November 2026. December 2026 already plans Groceries at £280: change it there too if needed.",
	);
});

test("an upcoming version that followed the old amount is carried: nothing to say", () => {
	const nov = v("2026-11", {});
	const dec = v("2026-12", { going_out: 9000 });
	const saved = v("2026-11", { groceries: 35000 });
	assert.equal(upcomingOverride([nov, dec], saved, style), null);
	assert.equal(
		planSavedText([nov, dec], saved, style),
		"Plan saved from November 2026",
	);
});

test("a later version already at the new amount, or one-off moves, say nothing", () => {
	const nov = v("2026-11", {});
	const dec = v("2026-12", { groceries: 35000 });
	const move = v("2027-01", { groceries: 31000 }, { kind: "move" });
	const saved = v("2026-11", { groceries: 35000 });
	assert.equal(upcomingOverride([nov, dec, move], saved, style), null);
});

test("a changed promise kept differently later is named too", () => {
	const nov = v("2026-11", {}, { debtTargetCents: 20000 });
	const jan = v("2027-01", {}, { debtTargetCents: 42000 });
	const saved = v("2026-11", {}, { debtTargetCents: 0 });
	assert.equal(
		upcomingOverride([nov, jan], saved, style),
		"January 2027 already plans Sam at £420: change it there too if needed.",
	);
});

test("the month's one-off moves on top of the saved lines are not read as changes", () => {
	const nov = v("2026-11", {});
	const move = v(
		"2026-11",
		{ groceries: 25000, going_out: 20000 },
		{ kind: "move" },
	);
	const dec = v("2026-12", { going_out: 9000, groceries: 28000 });
	// asked: groceries £350, going out untouched; stored with the move on top (−£50, +£50)
	const saved = v("2026-11", { groceries: 30000, going_out: 20000 });
	assert.equal(
		upcomingOverride([nov, move, dec], saved, style),
		"December 2026 already plans Groceries at £280: change it there too if needed.",
	);
});
