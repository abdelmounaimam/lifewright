// What a balance says and what it leaves open, without a bank: is the pay of the day in it, what leaves before
// the next one, a rent written under another name, and until when money lasts while nobody writes. An invented
// nurse: 2,150 on the 27th, a home of 780. 27 November 2026 is a Friday.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { Snapshot, ToldBalance, TxRow } from "#/finance/contract";

import { engine } from "./index";
import { ANSWERS, line, told } from "./test-kit";

const left = (s: Snapshot) => engine.today(s).safeToSpend.periodCents;
const rules = (s: Snapshot) => engine.today(s).nudges.map((n) => n.rule);
const person = (
	today: string,
	last: Partial<ToldBalance> & { day: string; cents: number },
	lines: TxRow[] = [],
	answers: Record<string, unknown> = {},
	home?: Snapshot["settings"]["home"],
): Snapshot => {
	const s = told(today, {
		since: last.day,
		lines,
		answers: { ...ANSWERS, ...answers },
	});
	const said = {
		at: `${last.day}T12:00:00.000Z`,
		toLeaveCents: null,
		...last,
	};
	return {
		...s,
		settings: { ...s.settings, balances: [said], ...(home && { home }) },
	};
};
const PAY = line("2026-11-27", 215_000, "INCOME", "Pay");
const written = { ...PAY, writtenAt: "2026-11-27T18:00:00.000Z" };

describe("a pay on the day of the balance", () => {
	const says = (payIn: boolean | undefined, lines: TxRow[] = []) =>
		person(
			"2026-11-27",
			{
				day: "2026-11-27",
				cents: 240_000,
				toLeaveCents: 90_000,
				...(payIn !== undefined && { payIn }),
			},
			lines,
		);

	test("in it: written the same day, it is not added again", () => {
		assert.equal(left(says(true)), left(says(true, [written])));
	});

	test("not in it: it is added when it is written", () => {
		// 2 400 less 900, the plan of the month not begun; then 2 150 more, less 550 of it
		assert.equal(left(says(false)), 150_000);
		assert.equal(left(says(false, [written])), 310_000 - 78_000);
	});

	test("nobody said: as if in it, the lower figure, and it is asked", () => {
		for (const lines of [[], [written]]) {
			assert.equal(left(says(undefined, lines)), left(says(true, lines)));
			assert.ok(rules(says(undefined, lines)).includes("P4"));
			assert.ok(!rules(says(true, lines)).includes("P4"));
		}
	});

	test("the sheet asks up to three days after, and no more once a line says it", () => {
		const day = (today: string, lines: TxRow[] = []) =>
			engine.today(person(today, { day: "2026-11-20", cents: 50_000 }, lines))
				.balance?.payDay;
		assert.equal(day("2026-11-26"), null);
		assert.equal(day("2026-11-27"), "2026-11-27");
		assert.equal(day("2026-11-30"), "2026-11-27");
		assert.equal(day("2026-12-01"), null);
		assert.equal(day("2026-11-28", [PAY]), null);
	});

	test("0 to leave before a pay still to come: after it, the rent they told is owed", () => {
		const s = (today: string, lines: TxRow[]) =>
			person(
				today,
				{ day: "2026-11-27", cents: 10_000, toLeaveCents: 0, payIn: false },
				lines,
				{},
			);
		// 100 and 2 150, less a home of 780 and what the plan sets aside
		assert.equal(left(s("2026-11-28", [written])), 225_000 - 78_000 - 55_000);
	});
});

describe("the day of the next pay", () => {
	const twice = [
		line("2027-01-15", 215_000, "INCOME", "Newco"),
		line("2027-02-15", 215_000, "INCOME", "Newco"),
	];
	const next = (lines: TxRow[]) =>
		engine.today(
			person("2027-02-16", { day: "2026-12-10", cents: 100_000 }, lines),
		).pay.next;

	test("two pays on the 15th, told for the 27th: the next one is the 15th", () => {
		assert.equal(next(twice), "2027-03-15");
		assert.equal(next(twice.slice(1)), "2027-02-26");
	});

	test("half of it came: the rest covers nothing until it is there", () => {
		const s = person(
			"2026-12-26",
			{ day: "2026-12-03", cents: 150_000, toLeaveCents: 0 },
			[
				line("2026-12-02", -78_000, "HOUSING", "Landlord"),
				line("2026-12-24", 110_000, "INCOME", "Pay"),
			],
		);
		// 2 600, less the home of the 2nd and what the plan sets aside
		assert.equal(left(s), 260_000 - 78_000 - 55_000);
	});

	test("told for a Saturday, a rent before it is not covered by it", () => {
		// 27 February 2027 is a Saturday: looked for on the 26th, it can come on the 27th
		const s = (rent: number) =>
			person(
				"2027-02-22",
				{ day: "2027-02-22", cents: 100_000, toLeaveCents: 0 },
				[],
				{},
				{ day: rent },
			);
		assert.equal(left(s(28)), 100_000);
		assert.equal(left(s(26)), 22_000);
	});
});

describe("what leaves before the next pay", () => {
	const weekly = (today: string, cents: number) =>
		person(
			today,
			{ day: today, cents, toLeaveCents: 0 },
			[],
			{
				monthlyPay: undefined,
				payEvery: "week",
				eachPay: 450,
				lastPay: "2026-11-27",
				housing: 1_000,
			},
			{ day: 6 },
		);

	test("a rent larger than the pay before it: what the pay does not cover is kept", () => {
		// Tuesday 1 December: 450 on Friday, 1 000 on Sunday
		assert.equal(left(weekly("2026-12-01", 80_000)), 25_000);
		// 400 and 450 do not make 1 000: it is known already
		assert.equal(left(weekly("2026-12-01", 40_000)), -15_000);
	});
});

describe("a rent of another name", () => {
	const at = (category: TxRow["category"], sorted: boolean) =>
		person(
			"2026-12-03",
			{ day: "2026-12-01", cents: 150_000, toLeaveCents: 78_000 },
			[
				{
					...line("2026-12-02", -78_500, category, "Transfer R. Osei"),
					userCategorized: sorted,
					confidence: sorted ? 1 : 0.2,
				},
			],
		);

	test("the same amount within 2 % is taken as the rent, and asked", () => {
		const s = at("OTHER", false);
		assert.equal(left(s), 71_500);
		assert.ok(rules(s).includes("P5"));
		assert.match(
			engine.today(s).nudges.find((n) => n.rule === "P5")?.title ?? "",
			/Is this your rent\?/,
		);
	});

	test("sorted already: it is what they said, and the rent is still owed", () => {
		assert.equal(left(at("OTHER", true)), -6_500);
		assert.ok(!rules(at("OTHER", true)).includes("P5"));
	});
});

describe("what must still leave, as it stands", () => {
	const sheet = (today: string, lines: TxRow[] = []) =>
		engine.today(
			person(
				today,
				{ day: "2026-12-03", cents: 150_000, toLeaveCents: 90_000 },
				lines,
			),
		).balance;

	test("what they said, less what left, with where it comes from", () => {
		assert.equal(sheet("2026-12-05")?.toLeaveCents, 90_000);
		assert.match(
			sheet("2026-12-05")?.toLeaveFrom ?? "",
			/900\s€ said on .*3 Dec, nothing written since/,
		);
		const paid = sheet("2026-12-05", [
			line("2026-12-04", -78_000, "HOUSING", "Landlord"),
		]);
		assert.equal(paid?.toLeaveCents, 12_000);
		assert.match(paid?.toLeaveFrom ?? "", /780\s€ written since/);
	});

	test("after the next pay it is the home they told, no longer what they said", () => {
		const s = sheet("2026-12-26", [
			line("2026-12-24", 215_000, "INCOME", "Pay"),
		]);
		assert.equal(s?.toLeaveCents, 78_000);
	});
});

describe("until when it lasts", () => {
	const HAS_NO_PAY = {
		monthlyPay: undefined,
		payEvery: "none",
		liveOn: 1_200,
	};
	const said = { day: "2026-12-30", cents: 500_000, toLeaveCents: 0 };
	const lasts = (today: string, lines: TxRow[] = [], s = said) =>
		engine.today(person(today, s, lines, HAS_NO_PAY)).lastsUntil;

	test("nobody writes, nothing changes: the date does not move", () => {
		const first = lasts("2026-12-30");
		assert.ok(
			first && first > "2027-04-15" && first < "2027-06-15",
			first ?? "",
		);
		for (let i = 1; i < 90; i++)
			assert.equal(lasts(addDays("2026-12-30", i)), first, `day ${i}`);
	});

	test("an account below zero says so, and never a figure a day", () => {
		const t = engine.today(
			person("2026-12-30", { ...said, cents: -4_000 }, [], HAS_NO_PAY),
		);
		assert.ok(t.safeToSpend.periodCents < 0);
		assert.equal(
			t.stars.find((x) => x.id === "lasts_until")?.display,
			"Below zero",
		);
		assert.match(
			t.nudges.find((n) => n.rule === "R3")?.message ?? "",
			/below zero/,
		);
	});
});
