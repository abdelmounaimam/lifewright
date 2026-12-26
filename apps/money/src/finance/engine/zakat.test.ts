// Zakat: never a reading picked for the person, and the defaults while undecided.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Snapshot } from "../contract";
import { alexSettings } from "./fixture";
import { engine } from "./index";
import { at } from "./test-kit";

const zakatOf = (s: Snapshot) => {
	const z = engine.goals(s).zakat;
	assert.ok(z, "Alex follows zakat");
	return z;
};

describe("F4 never picks a zakat reading for them", () => {
	it("undecided: every reading with its date and amount, settle before the earliest, nothing to put aside", () => {
		const s = at("2027-11-01");
		const z = zakatOf(s);
		assert.equal(z.decided, false);
		const f4 = engine.nudges(s).filter((n) => n.rule === "F4");
		assert.equal(f4.length, 1);
		const msg = f4[0]?.message ?? "";
		assert.match(f4[0]?.key ?? "", /^F4:undecided:/);
		assert.match(msg, /silver nisab:/);
		assert.match(msg, /gold nisab:/);
		assert.match(msg, /with the debt to Sam deducted/);
		assert.match(msg, /Settle it with your reference before/);
		assert.ok(!/Zakat pocket/.test(msg), msg);
	});
	it("decided: one reading, and then the amount to put aside", () => {
		const base = at("2027-11-01");
		const settings = {
			...base.settings,
			zakat: {
				...base.settings.zakat,
				nisab: "silver" as const,
				continuity: "start_end" as const,
				deductDebts: true,
			},
		};
		const f4 = engine
			.nudges({ ...base, settings })
			.filter((n) => n.rule === "F4");
		assert.equal(f4.length, 1);
		assert.match(f4[0]?.message ?? "", /Put it in the Zakat pocket/);
	});
});

describe("zakat while undecided", () => {
	it("defaults to start and end continuity, says so, and shows the debt deducted", () => {
		const z = zakatOf(at("2026-12-15"));
		assert.equal(z.continuityUsed, "start_end");
		assert.match(z.message, /start and end/);
		assert.ok(z.withDebtsDeducted?.length === 2);
		assert.match(z.message, /debt to Sam deducted/);
		assert.match(z.message, /prices set on/);
		assert.ok(!/today/.test(z.message), z.message);
	});
	it("F3 is a suggestion with a stable key, and silent once a start is recorded", () => {
		// the silver nisab is crossed with the pay and the bonus of 30/11 under the strict reading
		const settings = alexSettings();
		settings.zakat.continuity = "strict";
		for (const d of ["2026-12-02", "2026-12-20"]) {
			const f3 = engine
				.nudges(at(d, { settings }))
				.find((n) => n.rule === "F3");
			if (!f3) continue;
			assert.equal(f3.key, "F3:silver");
			assert.match(f3.message, /Suggested hawl start/);
			assert.match(f3.message, /prices set on/);
			assert.ok(!/recorded:/.test(f3.message));
		}
		const recorded = alexSettings();
		recorded.zakat.continuity = "strict";
		recorded.zakat.hawlStart = "2026-11-30";
		assert.ok(
			!engine
				.nudges(at("2026-12-02", { settings: recorded }))
				.some((n) => n.rule === "F3"),
		);
	});
});

describe("someone who does not follow zakat", () => {
	it("has no zakat view, no nudge and no word about it, and lets no metal price ask for one", () => {
		const settings = {
			...alexSettings(),
			rules: { interestFree: true, zakat: false },
		};
		for (const d of ["2026-12-02", "2027-03-01", "2027-11-10"]) {
			const s = at(d, { settings });
			assert.equal(engine.goals(s).zakat, null);
			const nudges = engine.nudges(s);
			assert.ok(!nudges.some((n) => n.rule === "F3" || n.rule === "F4"));
			assert.ok(
				!/zakat|nisab|hawl/i.test(
					nudges.map((n) => `${n.title} ${n.message}`).join(" "),
				),
			);
		}
	});
});

describe("prices of the metals not given", () => {
	it("no reading, and the message says where to give them", () => {
		const settings = alexSettings();
		settings.zakat.goldPerGram = null;
		settings.zakat.silverPerGram = null;
		const z = zakatOf(at("2027-03-01", { settings }));
		assert.deepEqual(z.readings, []);
		assert.match(z.message, /price of a gram of silver and gold in Settings/);
	});
});
