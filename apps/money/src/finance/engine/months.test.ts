import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { Snapshot, TxRow } from "../contract";
import {
	addMonths,
	isBusinessDay,
	lastBusinessDay,
	paydayIn,
	ymOf,
} from "./dates";
import { mockSnapshot } from "./fixture";
import { engine } from "./index";
import { Calendar } from "./months";

const at = (d: string) => mockSnapshot(new Date(`${d}T10:00:00Z`));

describe("business days", () => {
	it("skips weekends and the public holidays of France", () => {
		assert.equal(lastBusinessDay("2026-11", "FR"), "2026-11-30");
		assert.equal(lastBusinessDay("2027-02", "FR"), "2027-02-26");
		assert.equal(isBusinessDay("2026-11-11", "FR"), false); // Armistice
		assert.equal(isBusinessDay("2027-03-29", "FR"), false); // Easter Monday 2027
		assert.equal(paydayIn("2027-05", 1, "FR"), "2027-04-30"); // 1 May is a Saturday and a holiday
		assert.equal(paydayIn("2026-02", 31, "FR"), "2026-02-27");
	});
	it("a country whose holidays are not known: weekends only", () => {
		assert.equal(isBusinessDay("2026-11-11", "GB"), true);
		assert.equal(isBusinessDay("2026-11-14", "GB"), false);
		assert.equal(paydayIn("2026-02", 28, "GB"), "2026-02-27");
	});
});

describe("budget months", () => {
	it("runs from payday to the day before the next payday", () => {
		const s = at("2026-11-17");
		assert.deepEqual(engine.monthOf(s, "2026-11-17"), {
			month: "2026-11",
			start: "2026-10-30",
			end: "2026-11-29",
		});
		// the pay of 30/11 opens December
		assert.deepEqual(engine.monthOf(s, "2026-11-30"), {
			month: "2026-12",
			start: "2026-11-30",
			end: "2026-12-30",
		});
		// future months from the payday rule
		assert.deepEqual(engine.monthOf(s, "2027-02-10"), {
			month: "2027-02",
			start: "2027-01-29",
			end: "2027-02-25",
		});
		const later = at("2027-03-10");
		assert.deepEqual(engine.monthOf(later, "2027-03-10"), {
			month: "2027-03",
			start: "2027-02-26",
			end: "2027-03-30",
		});
	});

	it("falls back to calendar months when no salary landed", () => {
		const s = at("2026-11-17");
		assert.deepEqual(engine.monthOf(s, "2026-05-20"), {
			month: "2026-05",
			start: "2026-05-01",
			end: "2026-05-31",
		});
		// the first pay of the studio (30/06) opens July, so June stops the day before
		assert.deepEqual(engine.monthOf(s, "2026-06-10"), {
			month: "2026-06",
			start: "2026-06-01",
			end: "2026-06-29",
		});
		assert.equal(engine.monthOf(s, "2026-06-30").month, "2026-07");
		// the loan received is no income
		const v = engine.month(s, "2026-05");
		assert.equal(v.flow.inCents, 0);
		assert.equal(v.savingsRate.status, "neutral");
	});

	it("tiles the calendar without gaps or overlaps", () => {
		const s = at("2026-11-17");
		let prev = engine.monthOf(s, "2025-08-01");
		for (let d = "2025-08-01"; d <= "2027-06-30"; d = addDays(d, 1)) {
			const m = engine.monthOf(s, d);
			assert.ok(m.start <= d && d <= m.end, `${d} in ${m.month}`);
			if (m.month !== prev.month) {
				assert.equal(
					m.start,
					addDays(prev.end, 1),
					`${prev.month} -> ${m.month}`,
				);
				assert.ok(m.month > prev.month);
			}
			prev = m;
		}
	});

	it("does not let a tax refund open a month", () => {
		const s = at("2027-05-10");
		assert.deepEqual(engine.monthOf(s, "2027-04-15"), {
			month: "2027-04",
			start: "2027-03-31",
			end: "2027-04-29",
		});
		const april = engine.month(s, "2027-04");
		assert.equal(april.flow.exceptionalInCents, 41_000);
	});
});

describe("one month for each pay, whatever the pay day", () => {
	const FIRST = "2024-01";
	const MONTHS = 36;
	const base = at("2026-11-17");
	/** A person paid on these days, whose settings expect the pay on `rule`. */
	const paidOn = (
		days: string[],
		rule: Snapshot["settings"]["payday"]["rule"],
	): Snapshot => ({
		...base,
		today: addDays(days.at(-1) as string, 3),
		settings: { ...base.settings, payday: { ...base.settings.payday, rule } },
		transactions: days.map(
			(day, i) =>
				({
					...(base.transactions.find((t) => t.isSalary) as TxRow),
					id: `pay-${i}`,
					bookingDate: day,
					valueDate: day,
				}) satisfies TxRow,
		),
	});
	const check = (
		days: string[],
		rule: Snapshot["settings"]["payday"]["rule"],
		what: string,
	) => {
		const c = new Calendar(paidOn(days, rule));
		const opened = c.months.filter((m) => m.payday);
		assert.deepEqual(
			opened.map((m) => m.start),
			days,
			`${what}: each pay opens a month`,
		);
		for (const [i, m] of c.months.entries()) {
			const next = c.months[i + 1];
			if (m.start < (days[0] as string) || !next) continue;
			assert.equal(next.key, addMonths(m.key, 1), `${what}: after ${m.key}`);
			assert.equal(next.start, addDays(m.end, 1), `${what}: ${m.key} ends`);
			assert.ok(
				[ymOf(m.start), addMonths(ymOf(m.start), 1)].includes(m.key),
				`${what}: ${m.start} is named ${m.key}`,
			);
		}
	};
	const RULES = [
		...Array.from({ length: 31 }, (_, i) => i + 1),
		"last_business_day" as const,
	];
	const paydays = (rule: (typeof RULES)[number], late = (_i: number) => 0) =>
		Array.from({ length: MONTHS }, (_, i) =>
			addDays(paydayIn(addMonths(FIRST, i), rule, "GB"), late(i)),
		);

	it("on the expected day, from the 1st to the 31st, over three years", () => {
		for (const rule of RULES) check(paydays(rule), rule, `day ${rule}`);
	});
	it("some days early or late", () => {
		for (const rule of RULES)
			for (let shift = 0; shift < 9; shift++)
				check(
					paydays(rule, (i) => ((i * 7 + shift) % 9) - 4),
					rule,
					`day ${rule}, shift ${shift}`,
				);
	});
	it("on another day than the one of the settings", () => {
		for (const rule of RULES) {
			const days = paydays(rule);
			const c = new Calendar(paidOn(days, "last_business_day"));
			const keys = c.months.filter((m) => m.payday).map((m) => m.key);
			assert.deepEqual(
				keys,
				keys.map((_, i) => addMonths(keys[0] as string, i)),
				`day ${rule}`,
			);
			assert.equal(keys.length, MONTHS);
		}
	});
	it("a name does not depend on how far back the lines go", () => {
		for (const rule of RULES) {
			const days = paydays(rule, (i) => ((i * 7) % 9) - 4);
			const names = (from: number) =>
				new Calendar(paidOn(days.slice(from), rule)).months
					.filter((m) => m.payday)
					.map((m) => m.key);
			for (const from of [1, 2, 5, 13])
				assert.deepEqual(names(from), names(0).slice(from), `day ${rule}`);
		}
	});
	it("months without pay keep their place, and a pay on the 1st after them opens its own", () => {
		const c = new Calendar(
			paidOn(["2025-10-31", "2025-11-28", "2026-02-01", "2026-02-27"], 31),
		);
		assert.deepEqual(
			c.months.slice(1, 6).map((m) => [m.key, m.start, m.calendar]),
			[
				["2025-11", "2025-10-31", false],
				["2025-12", "2025-11-28", false],
				["2026-01", "2026-01-01", true],
				["2026-02", "2026-02-01", false],
				["2026-03", "2026-02-27", false],
			],
		);
	});
	it("thirteen pays a year do not push the names away from the calendar", () => {
		const days = Array.from({ length: 40 }, (_, i) =>
			addDays("2023-01-06", i * 28),
		);
		const c = new Calendar(paidOn(days, 6));
		for (const m of c.months.filter((x) => x.payday))
			assert.ok(
				[ymOf(m.start), addMonths(ymOf(m.start), 1)].includes(m.key),
				`${m.start} is named ${m.key}`,
			);
	});
});
