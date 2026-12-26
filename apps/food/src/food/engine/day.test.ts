import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MEALS } from "../contract";
import { countsInAverages, dayStatus } from "./day";
import { dayView as view, type DayInput } from "./day";
import { dayEntries, makeEntry, makeQuickAdd, weighIns } from "./fixture";
import { close, FORMAT, JOURNAL, plain, TARGETS } from "./test-kit";

const dayView = (o: Omit<DayInput, "format">) => view({ format: FORMAT, ...o });

const DAY = "2026-11-21";
const YESTERDAY = "2026-11-20";

describe("protein unknown", () => {
	it("counts quick adds without protein and says it in the summary", () => {
		const burger = {
			...makeQuickAdd(DAY, "lunch", 760, 0),
			proteinUnknown: true,
		};
		const entries = [
			burger,
			makeQuickAdd(DAY, "dinner", 540, 1, { protein: 32 }),
		];
		const v = dayView({ day: DAY, today: DAY, entries, targets: TARGETS });
		assert.equal(v.proteinUnknownCount, 1);
		assert.equal(
			plain(v.summary),
			"1,300 kcal eaten, 800 left. Protein 32 g of 120. 1 item without protein.",
		);
		const two = dayView({
			day: DAY,
			today: DAY,
			entries: [
				burger,
				{ ...makeQuickAdd(DAY, "snack", 200, 2), proteinUnknown: true },
			],
			targets: TARGETS,
		});
		assert.equal(two.proteinUnknownCount, 2);
		assert.match(plain(two.summary), / 2 items without protein\.$/);
	});
	it("none: 0 and no extra sentence", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [makeQuickAdd(DAY, "lunch", 900, 0, { protein: 30 })],
			targets: TARGETS,
		});
		assert.equal(v.proteinUnknownCount, 0);
		assert.doesNotMatch(v.summary, /without protein/);
	});
});

describe("dayView", () => {
	it("an empty day: four empty meals in their order, zero totals, the full target left", () => {
		const v = dayView({ day: DAY, today: DAY, entries: [], targets: TARGETS });
		assert.deepEqual(
			v.meals.map((m) => [m.meal, m.label, m.entries.length, m.totals.kcal]),
			[
				["breakfast", "Breakfast", 0, 0],
				["lunch", "Lunch", 0, 0],
				["snack", "Snack", 0, 0],
				["dinner", "Dinner", 0, 0],
			],
		);
		assert.deepEqual(
			v.meals.map((m) => m.meal),
			MEALS.map((m) => m.id),
		);
		assert.equal(v.entryCount, 0);
		assert.equal(v.isToday, true);
		assert.equal(v.status, "empty");
		assert.equal(v.trackOnly, false);
		assert.equal(v.markedComplete, false);
		assert.deepEqual(v.copyableFromYesterday, []);
		assert.deepEqual(v.left, { kcal: 2100, protein: 120 });
		assert.deepEqual(v.progress, {
			kcal: 0,
			protein: 0,
			carbs: null,
			fat: null,
		});
		assert.equal(v.weight, null);
		assert.equal(v.summary, "Nothing logged yet.");
		const past = dayView({
			day: YESTERDAY,
			today: DAY,
			entries: [],
			targets: TARGETS,
		});
		assert.equal(past.summary, "Nothing logged.");
	});

	it("their usual day: meals in order, entries by time, totals add up", () => {
		const entries = dayEntries(DAY).reverse();
		const v = dayView({
			day: DAY,
			today: "2026-11-22",
			entries,
			targets: TARGETS,
		});
		assert.equal(v.isToday, false);
		assert.equal(v.entryCount, 8);
		assert.deepEqual(
			v.meals.map((m) => m.entries.map((e) => e.name)),
			[
				["Skyr, plain", "Rolled oats", "Apple, raw"],
				["Salmon, raw", "Rapeseed oil"],
				[],
				["Green lentils", "Light coconut milk", "Feta"],
			],
		);
		const sum = v.meals.reduce((a, m) => a + m.totals.kcal, 0);
		assert.ok(close(v.totals.kcal, sum));
		// breakfast 128 + 149.6 + 81 = 358.6; lunch 260 + 126 = 386; dinner 272 + 108 + 110.4 = 490.4
		assert.ok(close(v.meals[0]?.totals.kcal ?? 0, 358.6));
		assert.ok(close(v.totals.kcal, 1235));
		assert.ok(close(v.left.kcal, 2100 - 1235));
		assert.ok(close(v.progress.kcal, 1235 / 2100));
		// the salmon has no fiber value: the day's fiber is the sum of the known ones
		assert.ok(close(v.meals[1]?.totals.fiber ?? -1, 0));
		assert.notEqual(v.totals.fiber, null);
		// three meals and 1,235 kcal >= 1,050 (half the target)
		assert.equal(v.status, "complete");
		assert.equal(
			plain(v.summary),
			`1,235 kcal eaten, 865 left. Protein ${Math.round(v.totals.protein)} g of 120.`,
		);
	});

	it("only the asked day's entries count", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [...dayEntries(DAY), ...dayEntries(YESTERDAY)],
			targets: TARGETS,
		});
		assert.equal(v.entryCount, 8);
	});

	it("journal mode (no targets): no left, no progress, a shorter sentence", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [makeQuickAdd(DAY, "lunch", 1640, 0, { protein: 97 })],
			targets: JOURNAL,
		});
		assert.deepEqual(v.left, { kcal: null, protein: null });
		assert.deepEqual(v.progress, {
			kcal: null,
			protein: null,
			carbs: null,
			fat: null,
		});
		assert.equal(plain(v.summary), "1,640 kcal eaten. Protein 97 g.");
		// a quick add has no extras
		assert.equal(v.totals.fiber, null);
	});

	it("track only: targets kept, but no left, no progress, no target in the sentence", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [
				makeQuickAdd(DAY, "lunch", 800, 0, { protein: 45 }),
				makeQuickAdd(DAY, "dinner", 840, 1, { protein: 52 }),
			],
			targets: TARGETS,
			trackOnly: true,
		});
		assert.equal(v.trackOnly, true);
		assert.deepEqual(v.targets, TARGETS);
		assert.deepEqual(v.left, { kcal: null, protein: null });
		assert.deepEqual(v.progress, {
			kcal: null,
			protein: null,
			carbs: null,
			fat: null,
		});
		assert.equal(plain(v.summary), "1,640 kcal eaten. Protein 97 g.");
		// the status still reads against the target
		assert.equal(v.status, "complete");
	});

	it("over target: negative left, neutral sentence", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [
				makeQuickAdd(DAY, "lunch", 1150, 0, { protein: 58 }),
				makeQuickAdd(DAY, "dinner", 1090, 1, { protein: 65 }),
			],
			targets: TARGETS,
		});
		assert.equal(v.left.kcal, -140);
		assert.equal(v.left.protein, -3);
		assert.ok((v.progress.kcal ?? 0) > 1);
		assert.equal(
			plain(v.summary),
			"2,240 kcal eaten, 140 over target. Protein 123 g of 120.",
		);
	});

	it("the sentence adds up after rounding", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [makeQuickAdd(DAY, "lunch", 1639.6, 0, { protein: 96.6 })],
			targets: TARGETS,
		});
		assert.equal(
			plain(v.summary),
			"1,640 kcal eaten, 460 left. Protein 97 g of 120.",
		);
	});

	it("a kcal target without a protein target, and macro progress", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [
				makeQuickAdd(DAY, "lunch", 400, 0, { protein: 18, carbs: 50, fat: 14 }),
			],
			targets: { kcal: 1600, protein: null, carbs: 200, fat: 0 },
		});
		assert.equal(plain(v.summary), "400 kcal eaten, 1,200 left. Protein 18 g.");
		assert.deepEqual(v.progress, {
			kcal: 0.25,
			protein: null,
			carbs: 0.25,
			fat: null,
		});
	});

	it("servings and liquids", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [
				makeEntry(
					DAY,
					{
						food: "oatDrink",
						meal: "breakfast",
						quantity: 1,
						unit: "serving",
						servingId: "glass",
					},
					0,
				),
				makeEntry(
					DAY,
					{
						food: "feta",
						meal: "snack",
						quantity: 2,
						unit: "serving",
						servingId: "portion",
					},
					1,
				),
			],
			targets: TARGETS,
		});
		assert.equal(v.meals[0]?.entries[0]?.amount, 200);
		assert.equal(v.meals[2]?.entries[0]?.amount, 80);
		assert.ok(close(v.totals.kcal, 94 + 220.8));
	});

	it("copy from yesterday: meals logged yesterday and empty today", () => {
		const yesterday = dayEntries(YESTERDAY);
		const today = [
			makeEntry(DAY, {
				food: "skyr",
				meal: "breakfast",
				quantity: 170,
			}),
		];
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: today,
			yesterday,
			targets: TARGETS,
		});
		assert.deepEqual(v.copyableFromYesterday, ["lunch", "dinner"]);
		// entries of another day are not "yesterday"
		const w = dayView({
			day: DAY,
			today: DAY,
			entries: today,
			yesterday: dayEntries("2026-11-19"),
			targets: TARGETS,
		});
		assert.deepEqual(w.copyableFromYesterday, []);
	});

	it("weight of the day only", () => {
		const [w] = weighIns(DAY, [63.8]);
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [],
			targets: TARGETS,
			weight: w,
		});
		assert.equal(v.weight?.kg, 63.8);
		const other = dayView({
			day: YESTERDAY,
			today: DAY,
			entries: [],
			targets: TARGETS,
			weight: w,
		});
		assert.equal(other.weight, null);
	});

	it("marked complete by hand", () => {
		const v = dayView({
			day: DAY,
			today: DAY,
			entries: [],
			targets: TARGETS,
			markedComplete: true,
		});
		assert.equal(v.status, "complete");
		assert.equal(v.markedComplete, true);
	});
});

describe("dayStatus", () => {
	const q = (meal: "breakfast" | "lunch" | "snack" | "dinner", kcal: number) =>
		makeQuickAdd(DAY, meal, kcal);
	it("two meals and half the kcal target", () => {
		assert.equal(
			dayStatus({
				entries: [q("lunch", 600), q("dinner", 450)],
				targetKcal: 2100,
			}),
			"complete",
		);
		assert.equal(
			dayStatus({
				entries: [q("lunch", 600), q("dinner", 449)],
				targetKcal: 2100,
			}),
			"partial",
		);
	});
	it("two lines in one meal is not enough", () => {
		assert.equal(
			dayStatus({
				entries: [q("lunch", 1500), q("lunch", 1000)],
				targetKcal: 2100,
			}),
			"partial",
		);
	});
	it("1,000 kcal without a kcal target", () => {
		assert.equal(
			dayStatus({
				entries: [q("lunch", 500), q("dinner", 500)],
				targetKcal: null,
			}),
			"complete",
		);
		assert.equal(
			dayStatus({
				entries: [q("lunch", 500), q("dinner", 499)],
				targetKcal: null,
			}),
			"partial",
		);
	});
	it("empty, partial, marked", () => {
		assert.equal(dayStatus({ entries: [], targetKcal: 2100 }), "empty");
		assert.equal(
			dayStatus({ entries: [q("lunch", 300)], targetKcal: 2100 }),
			"partial",
		);
		assert.equal(
			dayStatus({
				entries: [q("lunch", 300)],
				targetKcal: 2100,
				markedComplete: true,
			}),
			"complete",
		);
	});
});

describe("countsInAverages", () => {
	const full = [
		makeQuickAdd(DAY, "lunch", 900, 0, { protein: 60 }),
		makeQuickAdd(DAY, "dinner", 800, 1, { protein: 60 }),
	];
	const at = (day: string, today: string, markedComplete = false) =>
		dayView({
			day,
			today,
			entries: full.map((e) => ({ ...e, day })),
			targets: TARGETS,
			markedComplete,
		});

	it("a past complete day counts, a past partial day does not", () => {
		assert.equal(at(YESTERDAY, DAY).countsInAverages, true);
		const partial = dayView({
			day: YESTERDAY,
			today: DAY,
			entries: [makeQuickAdd(YESTERDAY, "lunch", 300, 0)],
			targets: TARGETS,
		});
		assert.equal(partial.status, "partial");
		assert.equal(partial.countsInAverages, false);
	});

	it("today counts only once marked by hand, even when the rule already says complete", () => {
		const today = at(DAY, DAY);
		assert.equal(today.status, "complete");
		assert.equal(today.countsInAverages, false);
		assert.equal(at(DAY, DAY, true).countsInAverages, true);
	});

	it("a future day never counts", () => {
		assert.equal(at("2026-11-22", DAY, true).countsInAverages, false);
	});

	it("the rule itself, and without a today every complete day counts", () => {
		const r = (day: string, today: string | undefined, marked = false) =>
			countsInAverages({
				day,
				today,
				status: "complete",
				markedComplete: marked,
			});
		assert.equal(r(YESTERDAY, DAY), true);
		assert.equal(r(DAY, DAY), false);
		assert.equal(r(DAY, DAY, true), true);
		assert.equal(r(DAY, undefined), true);
		assert.equal(
			countsInAverages({
				day: YESTERDAY,
				today: DAY,
				status: "partial",
				markedComplete: false,
			}),
			false,
		);
	});
});
