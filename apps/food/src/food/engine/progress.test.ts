import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { Entry, Settings } from "../contract";
import { dayEntries, makeQuickAdd, weighIns } from "./fixture";
import { dayRange } from "./meal";
import {
	type ProgressInput,
	progressView,
	rateWords,
	slope,
	spanWords,
	TARGET_CHECK,
	type TargetCheckWithInputs,
	TREND,
	targetCheckInputs,
	weeklyRate,
	weightRangeLine,
	weightTrend,
} from "./progress";
import { close, FORMAT, plain, TARGETS, VERSIONS } from "./test-kit";

const TO = "2026-11-21";
const FROM = addDays(TO, -6);
const LOSE: Settings["pace"] = { goal: "lose", percentPerWeek: 0.5 };

/** Two quick adds on a day (lunch and dinner) for `kcal` and `protein` in total. */
const quickDay = (day: string, kcal: number, protein: number): Entry[] => [
	makeQuickAdd(day, "lunch", kcal / 2, 0, { protein: protein / 2 }),
	makeQuickAdd(day, "dinner", kcal / 2, 1, { protein: protein / 2 }),
];

/** Complete days from `from` to `to` at `kcal` and `protein`. */
const fullDays = (from: string, to: string, kcal = 2100, protein = 110) =>
	dayRange(from, to).flatMap((d) => quickDay(d, kcal, protein));

/** One weigh-in a day from `from`, starting at `start` and changing by `perDay`. */
const steady = (from: string, n: number, start: number, perDay: number) =>
	weighIns(
		from,
		Array.from({ length: n }, (_, i) => start + perDay * i),
	);

const view = (o: Partial<ProgressInput>) =>
	progressView({
		format: FORMAT,
		from: FROM,
		to: TO,
		entries: [],
		weights: [],
		targetVersions: VERSIONS,
		pace: LOSE,
		...o,
	});

describe("progressView: food", () => {
	it("one point per calendar day, averages over complete days only", () => {
		const entries = [
			...quickDay(FROM, 1950, 100),
			...quickDay(addDays(FROM, 1), 2050, 110),
			// day 2: nothing
			[makeQuickAdd(addDays(FROM, 3), "lunch", 1700, 0, { protein: 80 })], // one meal: partial
			...quickDay(addDays(FROM, 4), 1850, 105),
			...quickDay(addDays(FROM, 5), 2150, 115),
			...quickDay(TO, 1800, 110),
			...quickDay(addDays(TO, 1), 9999, 999), // after the range
		].flat();
		const v = view({ entries });
		assert.deepEqual(v.range, { from: FROM, to: TO, days: 7 });
		assert.equal(v.points.length, 7);
		assert.deepEqual(
			v.points.map((p) => p.status),
			[
				"complete",
				"complete",
				"empty",
				"partial",
				"complete",
				"complete",
				"complete",
			],
		);
		assert.deepEqual(
			v.points.map((p) => p.targetKcal),
			Array(7).fill(2100),
		);
		assert.equal(v.points[2]?.kcal, 0);
		assert.equal(v.points[3]?.kcal, 1700);
		assert.equal(v.completeDays, 5);
		assert.ok(close(v.average.kcal, (1950 + 2050 + 1850 + 2150 + 1800) / 5));
		assert.ok(close(v.average.protein, 108));
		assert.equal(v.average.carbs, 0);
		assert.deepEqual(v.targets, TARGETS);
		assert.deepEqual(v.signals, []);
		assert.equal(
			plain(v.summary),
			"This week: 1,960 kcal and 108 g protein a day on 5 logged days. No weigh-in yet.",
		);
	});

	it("fewer than 4 complete days: no averages", () => {
		const entries = [
			...quickDay(FROM, 1950, 100),
			...quickDay(TO, 1950, 100),
			...dayEntries(addDays(FROM, 2)),
		];
		const v = view({ entries });
		assert.equal(v.completeDays, 3);
		assert.deepEqual(v.average, {
			kcal: null,
			protein: null,
			carbs: null,
			fat: null,
		});
		assert.equal(
			plain(v.summary),
			"This week: 3 of 7 days logged. Not enough logged days for a weekly average. No weigh-in yet.",
		);
		const month = view({ from: addDays(TO, -27), entries });
		assert.match(
			plain(month.summary),
			/^Last 4 weeks: 3 of 28 days logged\. Not enough logged days for an average\./,
		);
	});

	it("nothing logged", () => {
		const v = view({});
		assert.equal(v.completeDays, 0);
		assert.deepEqual(v.weight, {
			latestKg: null,
			trendKg: null,
			changeKg: null,
			ratePerWeek: null,
			weighIns: 0,
		});
		assert.equal(v.proteinPerKg, null);
		assert.equal(
			v.summary,
			"This week: 0 of 7 days logged. Not enough logged days for a weekly average. No weigh-in yet.",
		);
	});

	it("each day reads against the target of its time, marked days are complete", () => {
		const versions = [
			{ from: "2026-01-01", targets: TARGETS },
			{ from: addDays(FROM, 3), targets: { ...TARGETS, kcal: 2700 } },
		];
		const entries = dayRange(FROM, TO).flatMap((d) => quickDay(d, 1200, 90));
		const v = view({ entries, targetVersions: versions, marked: [TO] });
		assert.deepEqual(
			v.points.map((p) => p.targetKcal),
			[2100, 2100, 2100, 2700, 2700, 2700, 2700],
		);
		// 1,200 >= 1,050 but < 1,350
		assert.deepEqual(
			v.points.map((p) => p.status),
			[
				"complete",
				"complete",
				"complete",
				"partial",
				"partial",
				"partial",
				"complete",
			],
		);
		assert.equal(v.targets.kcal, 2700);
		assert.equal(v.completeDays, 4);
	});
});

describe("protein per kg and signals", () => {
	it("protein per kg of trend weight over the last 7 days", () => {
		const v = view({
			entries: fullDays(FROM, TO, 2050, 105),
			weights: steady(addDays(TO, -30), 31, 64, 0),
		});
		assert.ok(close(v.proteinPerKg, 105 / 64));
		assert.deepEqual(v.signals, []);
	});

	it("low protein and low average are flagged, neutral and amber", () => {
		const v = view({
			entries: fullDays(FROM, TO, 1100, 70),
			weights: steady(addDays(TO, -30), 31, 64, 0),
		});
		assert.ok(close(v.proteinPerKg, 70 / 64));
		assert.deepEqual(
			v.signals.map((s) => [s.id, plain(s.message)]),
			[
				["low_average", "Low average, check for missing entries"],
				["low_protein", "Protein under 1.6 g/kg this week"],
			],
		);
	});

	it("no protein per kg without a weigh-in or with fewer than 4 complete days", () => {
		assert.equal(view({ entries: fullDays(FROM, TO) }).proteinPerKg, null);
		const few = view({
			entries: fullDays(addDays(TO, -2), TO),
			weights: weighIns(TO, [64]),
		});
		assert.equal(few.proteinPerKg, null);
		assert.deepEqual(few.signals, []);
	});
});

describe("weight trend", () => {
	it("starts at the mean of the first 3 weigh-ins, α_eff = 1 − 0.9^Δ over gaps", () => {
		const t = weightTrend(
			weighIns("2026-11-01", [66, 67.5, 64.5, null, null, 63]),
			"2026-11-08",
		);
		assert.equal(t.get("2026-11-01"), 66);
		assert.ok(close(t.get("2026-11-02") ?? 0, 66.15));
		assert.ok(close(t.get("2026-11-03") ?? 0, 65.985));
		assert.ok(close(t.get("2026-11-05") ?? 0, 65.985)); // carried
		assert.ok(
			close(t.get("2026-11-06") ?? 0, 65.985 + (1 - 0.9 ** 3) * (63 - 65.985)),
		);
		assert.ok(close(t.get("2026-11-08") ?? 0, t.get("2026-11-06") ?? -1));
		assert.equal(t.has("2026-10-31"), false);
		assert.equal(t.size, 8);
	});

	it("a gap of n days moves the trend as n daily steps toward the new weight would", () => {
		const daily = weightTrend(
			weighIns("2026-11-01", [66, 66, 66, 63, 63, 63, 63]),
			"2026-11-07",
		);
		const gap = weightTrend(
			weighIns("2026-11-01", [66, 66, 66, null, null, null, 63]),
			"2026-11-07",
		);
		assert.ok(close(daily.get("2026-11-07") ?? 0, gap.get("2026-11-07") ?? -1));
	});

	it("a single weigh-in: the latest weight, no trend, no change, no rate, ask for more", () => {
		const v = view({ weights: weighIns(addDays(FROM, 2), [63.8]) });
		assert.deepEqual(v.weight, {
			latestKg: 63.8,
			trendKg: null,
			changeKg: null,
			ratePerWeek: null,
			weighIns: 1,
		});
		assert.deepEqual(
			v.points.map((p) => p.trendKg),
			Array(7).fill(null),
		);
		assert.deepEqual(
			v.points.map((p) => p.weightKg),
			[null, null, 63.8, null, null, null, null],
		);
		assert.equal(
			v.summary,
			"This week: 0 of 7 days logged. Not enough logged days for a weekly average. Add a few more weigh-ins to see a trend.",
		);
	});

	it("weigh-ins before the range seed the trend, not the change; later ones are ignored", () => {
		const weights = [
			...weighIns(addDays(FROM, -10), [67, 67, 67, 67, 67]),
			...weighIns(addDays(TO, -1), [65]),
			...weighIns(addDays(TO, 1), [40]),
		];
		const v = view({ weights });
		// 11 days after the last weigh-in at 67: α_eff = 1 − 0.9^11
		const expected = 67 + (1 - 0.9 ** 11) * (65 - 67);
		assert.ok(close(v.weight.trendKg, expected));
		// the change is a fit of the range's own weigh-ins: one is not enough
		assert.equal(v.weight.changeKg, null);
		assert.equal(v.weight.latestKg, 65);
		assert.equal(v.weight.weighIns, 1);
		assert.equal(v.points[0]?.trendKg, 67);
		// 6 weigh-ins, all in the last 21 days: a rate, fitted up to the last weigh-in
		assert.ok((v.weight.ratePerWeek ?? 0) < 0);
		// the raw fit: 67 kg for 5 days, then 65 kg 15 days after the first
		assert.match(plain(v.summary), /Trend 65.6 kg, down 1\.\d kg a week\.$/);
	});

	it("a steady loss gives a negative weekly rate", () => {
		const from = addDays(TO, -27);
		const kgs = Array.from({ length: 28 }, (_, i) =>
			i % 3 === 1 ? null : 65 - 0.1 * i,
		);
		const v = view({ from, weights: weighIns(from, kgs) });
		const rate = v.weight.ratePerWeek;
		assert.ok(rate !== null && rate < -0.4 && rate > -0.8, String(rate));
		assert.ok((v.weight.changeKg ?? 0) < 0);
		assert.match(plain(v.summary), /Trend \d+\.\d kg, down 0\.\d kg a week\.$/);
	});

	it("the rate needs 5 weigh-ins and a week of trend", () => {
		const four = weighIns(FROM, [65, null, 64.8, 64.4, null, null, 64]);
		assert.equal(view({ weights: four }).weight.ratePerWeek, null);
		const five = weighIns(FROM, [65, 64.9, 64.8, 64.4, null, null, 64]);
		assert.ok((view({ weights: five }).weight.ratePerWeek ?? 0) < 0);
		const short = weighIns(FROM, [null, 65, 64.8, 64.6, 64.5, 64.3, null]);
		const shortView = view({ weights: short });
		assert.equal(shortView.weight.ratePerWeek, null);
		assert.match(plain(shortView.summary), /Trend 64\.\d kg\.$/); // a trend, no rate yet
		// old weigh-ins only: nothing in the last 21 days
		const old = steady("2026-09-01", 10, 65, -0.1);
		assert.equal(weeklyRate(old, TO), null);
		// 5 weigh-ins but only 2 in the window, or 3 within less than a week: no rate
		const twoIn = [
			...steady("2026-10-01", 3, 65, -0.1),
			...weighIns(addDays(TO, -10), [64]),
			...weighIns(TO, [63.4]),
		];
		assert.equal(weeklyRate(twoIn, TO), null);
		const tight = [
			...steady("2026-10-01", 3, 65, -0.1),
			...steady(addDays(TO, -5), 6, 64, -0.1),
		];
		assert.equal(weeklyRate(tight, TO), null);
	});

	it("stable when the rate is within 0.1 kg a week", () => {
		const v = view({
			weights: weighIns(FROM, [64, 64.2, 63.9, 64.1, 64, 64, 64]),
		});
		assert.match(plain(v.summary), /Trend 64.0 kg, stable\.$/);
	});

	it("TREND constants follow the study", () => {
		assert.deepEqual(TREND, {
			alpha: 0.1,
			initWeighIns: 3,
			rateDays: 21,
			minWeighIns: 5,
			minRateWeighIns: 3,
			minRateSpanDays: 7,
		});
	});
});

describe("target check", () => {
	const START = addDays(TO, -20);
	const flat = steady(START, 21, 64, 0);

	it("not ready with fewer than 14 days", () => {
		const v = view({
			entries: fullDays(addDays(TO, -9), TO),
			weights: steady(addDays(TO, -9), 10, 64, 0),
		});
		const { inputs, ...check } = v.targetCheck as TargetCheckWithInputs;
		assert.deepEqual(check, {
			ready: false,
			uncertaintyKcal: 150,
			message: "Need 14 days of history (10 so far).",
			maintenanceKcal: null,
			suggestedKcal: null,
			tone: "muted",
		});
		// what it rests on, even when not ready: 10 days of data, not 21
		assert.equal(inputs.windowDays, 10);
		assert.equal(inputs.completeDays, 10);
		assert.equal(inputs.ratePerWeek, 0);
	});

	it("not ready below 70% complete days, 8 weigh-ins, or 2 weigh-ins a week", () => {
		const sparseLogs = dayRange(START, TO)
			.filter((_, i) => i % 3 !== 0)
			.flatMap((d) => quickDay(d, 2100, 110)); // 14 of 21 = 67 %
		assert.equal(
			view({ entries: sparseLogs, weights: flat }).targetCheck.ready,
			false,
		);
		const weekly = weighIns(
			START,
			Array.from({ length: 21 }, (_, i) => (i % 7 === 0 ? 64 : null)),
		);
		assert.equal(
			view({ entries: fullDays(START, TO), weights: weekly }).targetCheck.ready,
			false,
		);
		// 9 weigh-ins but none in the last week
		const early = weighIns(
			START,
			Array.from({ length: 21 }, (_, i) => (i < 9 ? 64 : null)),
		);
		assert.equal(
			view({ entries: fullDays(START, TO), weights: early }).targetCheck.ready,
			false,
		);
	});

	it("not ready says the first unmet condition, with its numbers", () => {
		const msg = (o: Partial<ProgressInput>) => {
			const c = view(o).targetCheck;
			assert.equal(c.ready, false);
			assert.equal(c.tone, "muted");
			return plain(c.message);
		};
		// no data at all
		assert.equal(msg({}), "Need 14 days of history (0 so far).");
		// 9 days of history
		assert.equal(
			msg({
				entries: fullDays(addDays(TO, -8), TO),
				weights: steady(addDays(TO, -8), 9, 64, 0),
			}),
			"Need 14 days of history (9 so far).",
		);
		// 14 of 21 days complete (67 %) with 17 weigh-ins: the completeness, not "14 days"
		const sparseLogs = dayRange(START, TO)
			.filter((_, i) => i % 3 !== 0)
			.flatMap((d) => quickDay(d, 2100, 110));
		const seventeen = weighIns(
			START,
			Array.from({ length: 21 }, (_, i) => (i % 5 === 4 ? null : 64)),
		);
		assert.equal(seventeen.length, 17);
		const sparse = view({ entries: sparseLogs, weights: seventeen });
		assert.equal(
			plain(sparse.targetCheck.message),
			"14 of 21 days complete, 15 needed. Mark a light day complete or keep logging.",
		);
		// the inputs stay filled when not ready
		const inputs = (sparse.targetCheck as TargetCheckWithInputs).inputs;
		assert.equal(inputs.completeDays, 14);
		assert.equal(inputs.windowDays, 21);
		// 15 of 21 is enough (70 % of 21 = 14.7)
		const fifteen = dayRange(START, TO)
			.filter((_, i) => i % 3 !== 0 || i === 0)
			.flatMap((d) => quickDay(d, 2100, 110));
		assert.equal(
			view({ entries: fifteen, weights: flat }).targetCheck.ready,
			true,
		);
		// 5 weigh-ins
		assert.equal(
			msg({
				entries: fullDays(START, TO),
				weights: weighIns(
					START,
					Array.from({ length: 21 }, (_, i) => (i % 4 === 0 ? 64 : null)),
				),
			}),
			"Need 8 weigh-ins in the last 21 days (6 so far).",
		);
		// every day but the middle week (8 to 14 Nov), which has one: 15 weigh-ins
		const gap = weighIns(
			START,
			Array.from({ length: 21 }, (_, i) =>
				i >= 7 && i < 14 && i !== 10 ? null : 64,
			),
		);
		assert.equal(
			msg({ entries: fullDays(START, TO), weights: gap }),
			"Need 2 weigh-ins in each week (the week of 8 Nov has 1).",
		);
		// none in the last week: the most recent week first
		assert.equal(
			msg({
				entries: fullDays(START, TO),
				weights: weighIns(
					START,
					Array.from({ length: 21 }, (_, i) => (i < 9 ? 64 : null)),
				),
			}),
			"Need 2 weigh-ins in each week (the week of 15 Nov has 0).",
		);
	});

	it("a 7 day view reads the last 21 days; flat weight while losing: slower than planned", () => {
		const v = view({ entries: fullDays(START, TO, 2100), weights: flat });
		const c = v.targetCheck;
		assert.equal(c.ready, true);
		assert.equal(c.maintenanceKcal, 2100);
		// goal: −0.5 % of 64 kg = −0.32 kg a week = −352 kcal a day -> 1,748 -> 1,750
		assert.equal(c.suggestedKcal, 1750);
		assert.equal(
			plain(c.message),
			"Losing slower than planned. Eating ~1,750 kcal would match your goal",
		);
		assert.equal(c.tone, "neutral");
	});

	it("maintenance follows the weight change: 7,700 kcal per kg, from the raw weigh-ins", () => {
		const weights = steady(START, 21, 65, -0.05);
		const v = view({ entries: fullDays(START, TO, 2100), weights });
		// 2,100 + 7,700 × 0.05 = 2,485 -> 2,500 (the lagging average would say less)
		assert.equal(v.targetCheck.maintenanceKcal, 2500);
	});

	it("3 weeks of steady 0.4 kg a week from the first weigh-in: on pace, true maintenance", () => {
		// 21 daily weigh-ins 66.0 to 64.9 kg (−0.056 kg a day = −0.392 kg a week), 20 complete days at 2,100
		const weights = steady(START, 21, 66, -0.056);
		const entries = fullDays(START, addDays(TO, -1), 2100);
		const v = view({ entries, weights, today: TO });
		assert.ok(
			close(v.weight.ratePerWeek, -0.392),
			String(v.weight.ratePerWeek),
		);
		assert.match(plain(v.summary), /down 0\.4 kg a week\.$/);
		const c = v.targetCheck;
		assert.equal(c.ready, true);
		// 2,100 + 7,700 × 0.056 = 2,531.2 -> 2,550
		assert.equal(c.maintenanceKcal, 2550);
		assert.equal(c.message, "On pace for your goal");
		assert.equal(c.tone, "positive");
		assert.equal(c.suggestedKcal, null);
	});

	it("steady loss with ±0.4 kg of noise: the rate stays within 0.1 kg a week of the truth", () => {
		// deterministic noise in [−0.4, 0.4]
		let seed = 7;
		const noise = () => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return (seed / 2147483648) * 0.8 - 0.4;
		};
		const series = () =>
			weighIns(
				START,
				Array.from({ length: 21 }, (_, i) => 66 - 0.056 * i + noise()),
			);
		for (let run = 0; run < 10; run++) {
			const v = view({ entries: fullDays(START, TO, 2100), weights: series() });
			const rate = v.weight.ratePerWeek ?? 0;
			assert.ok(Math.abs(rate + 0.392) <= 0.1, `run ${run}: ${rate}`);
			assert.equal(v.targetCheck.message, "On pace for your goal");
		}
		// over many series: the fit's standard error is ~0.06 kg a week, so ~90 % land within 0.1
		const errors = Array.from({ length: 200 }, () =>
			Math.abs((weeklyRate(series(), TO) ?? 0) + 0.392),
		);
		const within = errors.filter((e) => e <= 0.1).length / errors.length;
		const mean = errors.reduce((a, e) => a + e, 0) / errors.length;
		assert.ok(within >= 0.85, String(within));
		assert.ok(mean < 0.06, String(mean));
	});

	it("clean weigh-ins keep their verdict, with the smallest band", () => {
		// 12 weigh-ins in 21 days, ±0.1 kg of noise
		const days = [0, 1, 3, 5, 7, 8, 10, 12, 14, 16, 18, 20];
		const jitter = [
			0.1, -0.1, 0.05, -0.05, 0.1, -0.1, 0, 0.05, -0.1, 0.1, -0.05, 0,
		];
		const series = (perDay: number) =>
			days.map((d, i) => ({
				day: addDays(START, d),
				kg: 65 + perDay * d + (jitter[i] ?? 0),
			}));
		const onPace = view({
			entries: fullDays(START, TO),
			weights: series(-0.056),
		});
		assert.equal(onPace.targetCheck.message, "On pace for your goal");
		assert.equal(onPace.targetCheck.uncertaintyKcal, 150);
		const faster = view({
			entries: fullDays(START, TO),
			weights: series(-0.15),
		});
		assert.match(
			plain(faster.targetCheck.message),
			/^Losing faster than planned\./,
		);
		assert.notEqual(faster.targetCheck.suggestedKcal, null);
		assert.equal(faster.targetCheck.uncertaintyKcal, 150);
	});

	it("noisy weigh-ins: too early to tell, with a wide band", () => {
		// 12 weigh-ins in 21 days, true slope −0.56 kg a week, ~0.5 kg of day to day noise and one
		// 1.5 kg water spike: the fit says −0.33 kg a week (on pace), its 95 % band runs from
		// about −0.71 to 0.05, past both edges of the on pace zone (−0.32 ± 0.15)
		const days = [0, 1, 3, 5, 7, 8, 10, 12, 14, 16, 18, 20];
		const noise = [
			-0.4, -0.6, 0.5, -0.3, 0.4, -0.6, 0.3, -0.5, 0.5, 1.5, -0.2, 0,
		];
		const weights = days.map((d, i) => ({
			day: addDays(START, d),
			kg: 65 - 0.08 * d + (noise[i] ?? 0),
		}));
		const v = view({ entries: fullDays(START, TO), weights });
		const c = v.targetCheck;
		assert.ok(
			close(v.weight.ratePerWeek, -0.33, 0.01),
			String(v.weight.ratePerWeek),
		);
		assert.equal(c.ready, true);
		assert.equal(c.message, "Too early to tell. Keep weighing in.");
		assert.equal(c.tone, "muted");
		assert.equal(c.suggestedKcal, null);
		// 1.96 × SE × 7,700 rounded up to 50 (the band is never understated)
		assert.equal(c.uncertaintyKcal, 450);
		assert.notEqual(c.maintenanceKcal, null);
	});

	it("flat weight: stable, in the summary and for a maintain goal", () => {
		const v = view({
			entries: fullDays(START, TO),
			weights: flat,
			pace: { goal: "maintain", percentPerWeek: 0 },
		});
		assert.ok(close(v.weight.ratePerWeek, 0));
		assert.match(plain(v.summary), /Trend 64.0 kg, stable\.$/);
		assert.equal(v.targetCheck.message, "Weight stable");
		assert.equal(v.targetCheck.maintenanceKcal, 2100);
	});

	it("on pace, faster, and gaining while losing", () => {
		const longFrom = addDays(TO, -79);
		const onPace = view({
			entries: fullDays(START, TO, 1950),
			weights: steady(longFrom, 80, 69, -0.05),
		});
		assert.equal(onPace.targetCheck.message, "On pace for your goal");
		assert.equal(onPace.targetCheck.tone, "positive");
		assert.equal(onPace.targetCheck.suggestedKcal, null);
		assert.notEqual(onPace.targetCheck.maintenanceKcal, null);

		const faster = view({
			entries: fullDays(START, TO, 1600),
			weights: steady(longFrom, 80, 75, -0.12),
		});
		assert.match(
			plain(faster.targetCheck.message),
			/^Losing faster than planned\. Eating ~[\d,]+ kcal would match your goal$/,
		);
		assert.ok((faster.targetCheck.suggestedKcal ?? 0) > 1600);

		const up = view({
			entries: fullDays(START, TO, 2500),
			weights: steady(longFrom, 80, 62, 0.03),
		});
		assert.match(
			plain(up.targetCheck.message),
			/^Weight going up\. Eating ~[\d,]+ kcal would match your goal$/,
		);
	});

	it("maintain and gain goals", () => {
		const stable = view({
			entries: fullDays(START, TO),
			weights: flat,
			pace: { goal: "maintain", percentPerWeek: 0 },
		});
		assert.equal(stable.targetCheck.message, "Weight stable");
		assert.equal(stable.targetCheck.suggestedKcal, null);
		const gain = view({
			entries: fullDays(START, TO),
			weights: flat,
			pace: { goal: "gain", percentPerWeek: 0.25 },
		});
		// +0.25 % of 64 = 0.16 kg a week = +176 kcal a day -> 2,276 -> 2,300
		assert.equal(
			plain(gain.targetCheck.message),
			"Gaining slower than planned. Eating ~2,300 kcal would match your goal",
		);
		const down = view({
			entries: fullDays(START, TO),
			weights: steady(addDays(TO, -59), 60, 67, -0.05),
			pace: { goal: "maintain", percentPerWeek: 0 },
		});
		assert.match(
			plain(down.targetCheck.message),
			/^Weight going down\. Eating ~[\d,]+ kcal would keep it stable$/,
		);
	});
});

describe("today counts only once complete", () => {
	// four complete past days, and today with breakfast and lunch only (1,150 kcal >= 50 % of target)
	const past = fullDays(addDays(TO, -4), addDays(TO, -1), 2000, 105);
	const afternoon = quickDay(TO, 1150, 60);

	it("today's point shows, but stays out of the averages until marked by hand", () => {
		const v = view({
			entries: [...past, ...afternoon],
			weights: steady(addDays(TO, -30), 31, 64, 0),
			today: TO,
		});
		const last = v.points[v.points.length - 1];
		assert.equal(last?.day, TO);
		assert.equal(last?.kcal, 1150);
		assert.equal(v.completeDays, 4);
		assert.equal(v.average.kcal, 2000);
		assert.equal(v.average.protein, 105);
		assert.ok(close(v.proteinPerKg, 105 / 64));
		assert.match(
			plain(v.summary),
			/^This week: 2,000 kcal .* on 4 logged days\./,
		);

		const marked = view({
			entries: [...past, ...afternoon],
			weights: steady(addDays(TO, -30), 31, 64, 0),
			today: TO,
			marked: [TO],
		});
		assert.equal(marked.completeDays, 5);
		assert.equal(marked.average.kcal, (4 * 2000 + 1150) / 5);
	});

	it("a past `to` (or no today given) counts as before", () => {
		const v = view({ entries: [...past, ...afternoon], today: addDays(TO, 1) });
		assert.equal(v.completeDays, 5);
		assert.equal(view({ entries: [...past, ...afternoon] }).completeDays, 5);
	});

	it("the check's intake ignores today until it is marked", () => {
		const START = addDays(TO, -20);
		const entries = [
			...fullDays(START, addDays(TO, -1), 2100),
			...quickDay(TO, 1150, 60),
		];
		const flat = steady(START, 21, 64, 0);
		const v = view({ entries, weights: flat, today: TO });
		assert.equal(v.targetCheck.ready, true);
		assert.equal(v.targetCheck.maintenanceKcal, 2100);
		const marked = view({ entries, weights: flat, today: TO, marked: [TO] });
		// (20 × 2,100 + 1,150) / 21 = 2,054.8 -> 2,050
		assert.equal(marked.targetCheck.maintenanceKcal, 2050);
	});
});

describe("trend needs 5 weigh-ins", () => {
	it("4 weigh-ins: latest weight only, no trend anywhere", () => {
		const v = view({ weights: steady(addDays(TO, -3), 4, 65, -0.1) });
		assert.equal(v.weight.latestKg, 64.7);
		assert.equal(v.weight.trendKg, null);
		assert.equal(v.weight.changeKg, null);
		assert.equal(v.weight.ratePerWeek, null);
		assert.ok(v.points.every((p) => p.trendKg === null));
		assert.match(v.summary, /Add a few more weigh-ins to see a trend\.$/);
	});

	it("5 weigh-ins: the trend shows", () => {
		const v = view({ weights: steady(addDays(TO, -4), 5, 65, -0.1) });
		assert.notEqual(v.weight.trendKg, null);
		assert.notEqual(v.points[v.points.length - 1]?.trendKg, null);
		assert.match(plain(v.summary), /Trend \d+\.\d kg/);
	});
});

describe("one target change per 14 days", () => {
	const START = addDays(TO, -20);
	const flat = steady(START, 21, 64, 0);
	const entries = fullDays(START, TO, 2100);
	const changedOn = (from: string) => [
		...VERSIONS,
		{ from, targets: { ...TARGETS, kcal: 1900 } },
	];

	it("a change in the last 14 days: maintenance, no suggestion", () => {
		const v = view({
			entries,
			weights: flat,
			targetVersions: changedOn(addDays(TO, -13)),
		});
		assert.equal(v.targetCheck.ready, true);
		assert.equal(v.targetCheck.maintenanceKcal, 2100);
		assert.equal(v.targetCheck.suggestedKcal, null);
		assert.equal(
			v.targetCheck.message,
			"Target changed recently. Check again after 14 days.",
		);
		assert.equal(v.targetCheck.tone, "neutral");
	});

	it("a change 14 days ago or more: a suggestion again", () => {
		const v = view({
			entries,
			weights: flat,
			targetVersions: changedOn(addDays(TO, -14)),
		});
		assert.equal(v.targetCheck.suggestedKcal, 1750);
	});

	it("the first version is not a change", () => {
		const v = view({
			entries,
			weights: flat,
			targetVersions: [{ from: addDays(TO, -3), targets: TARGETS }],
		});
		assert.equal(v.targetCheck.suggestedKcal, 1750);
	});
});

describe("weight change over the range and the long range summary", () => {
	it("changeKg is the fit's slope × the weigh-ins' span, like the rate", () => {
		const from = addDays(TO, -27);
		const v = view({ from, weights: steady(from, 28, 68, -0.08) });
		assert.ok(close(v.weight.changeKg, -2.16), String(v.weight.changeKg));
		assert.ok(close(v.weight.ratePerWeek, -0.56));
		// the EMA trend still draws the line and the "Trend" figure, lagging behind the raw values
		assert.ok((v.weight.trendKg ?? 0) > 65.84 + 0.3);
	});

	it("1 year: up 2.8 kg over the year, stable lately", () => {
		const from = addDays(TO, -364);
		// +2.8 kg over the first 337 days (one weigh-in every 3 days), then flat for the last 28
		const kgs = Array.from({ length: 365 }, (_, i) =>
			i % 3 !== 0 && i < 337 ? null : i < 337 ? 61 + (2.8 * i) / 336 : 63.8,
		);
		const v = view({ from, weights: weighIns(from, kgs) });
		assert.ok(
			close(v.weight.ratePerWeek, 0, 0.05),
			String(v.weight.ratePerWeek),
		);
		assert.ok((v.weight.changeKg ?? 0) > 2.4, String(v.weight.changeKg));
		assert.match(
			plain(v.summary),
			/Trend 63\.\d kg\. Up 2\.\d kg over the year, stable lately\.$/,
		);
	});

	it("3 months: down over 3 months, the weekly rate lately; short ranges unchanged", () => {
		const from = addDays(TO, -89);
		const v = view({ from, weights: steady(from, 90, 68, -0.06) });
		assert.match(
			plain(v.summary),
			/\. Down 5\.\d kg over 3 months, down 0\.4 kg a week lately\.$/,
		);
		const month = view({
			from: addDays(TO, -27),
			weights: steady(from, 90, 68, -0.06),
		});
		assert.match(
			plain(month.summary),
			/Trend \d+\.\d kg, down 0\.4 kg a week\.$/,
		);
	});

	it("weigh-ins covering only part of a long range: the weeks they cover", () => {
		const from = addDays(TO, -364);
		const v = view({ from, weights: steady(addDays(TO, -41), 42, 66, -0.06) });
		assert.match(
			plain(v.summary),
			/\. Down 2\.\d kg over 6 weeks, down 0\.4 kg a week lately\.$/,
		);
	});
});

describe("weightRangeLine, the long range phrase for the screen and the MCP", () => {
	it("the year, 3 months, the weeks covered; null for 28 days or less and without a change", () => {
		const year = addDays(TO, -364);
		const kgs = Array.from({ length: 365 }, (_, i) =>
			i % 3 !== 0 && i < 337 ? null : i < 337 ? 61 + (2.8 * i) / 336 : 63.8,
		);
		const v = view({ from: year, weights: weighIns(year, kgs) });
		assert.match(
			plain(weightRangeLine(FORMAT, v) ?? ""),
			/^Up 2\.\d kg over the year, stable lately$/,
		);
		// the summary says the same words
		assert.ok(
			plain(v.summary).endsWith(`${plain(weightRangeLine(FORMAT, v) ?? "")}.`),
		);
		const part = view({
			from: year,
			weights: steady(addDays(TO, -41), 42, 66, -0.06),
		});
		assert.match(
			plain(weightRangeLine(FORMAT, part) ?? ""),
			/^Down 2\.\d kg over 6 weeks, down 0\.4 kg a week lately$/,
		);
		const q = addDays(TO, -89);
		const flat90 = view({ from: q, weights: steady(q, 90, 64, 0) });
		assert.equal(
			weightRangeLine(FORMAT, flat90),
			"Stable over 3 months, stable lately",
		);
		// 28 days or less: the rate alone says it
		const month = addDays(TO, -27);
		assert.equal(
			weightRangeLine(
				FORMAT,
				view({ from: month, weights: steady(month, 28, 68, -0.08) }),
			),
			null,
		);
		assert.equal(
			weightRangeLine(FORMAT, view({ weights: steady(FROM, 7, 64, 0) })),
			null,
		);
		// fewer than 5 weigh-ins: no trend, no change, no line
		assert.equal(
			weightRangeLine(
				FORMAT,
				view({ from: year, weights: steady(addDays(TO, -40), 4, 64, 0) }),
			),
			null,
		);
	});
});

describe("range wording in the unit of the selector", () => {
	it("weeks from 14 days, months from 90, the year at 365", () => {
		assert.equal(spanWords(FORMAT, 10), "10 days");
		assert.equal(spanWords(FORMAT, 14), "2 weeks");
		assert.equal(spanWords(FORMAT, 84), "12 weeks");
		assert.equal(spanWords(FORMAT, 90), "3 months");
		assert.equal(spanWords(FORMAT, 183), "6 months");
		const from = addDays(TO, -83);
		const twelve = view({ from, weights: steady(from, 84, 66, -0.055) });
		assert.equal(twelve.range.days, 84);
		assert.match(
			plain(weightRangeLine(FORMAT, twelve) ?? ""),
			/^Down 4\.6 kg over 12 weeks, down 0\.4 kg a week lately$/,
		);
		const half = addDays(TO, -182);
		assert.match(
			plain(
				weightRangeLine(
					FORMAT,
					view({ from: half, weights: steady(half, 183, 64, 0) }),
				) ?? "",
			),
			/^Stable over 6 months, stable lately$/,
		);
		// weigh-ins under 80 % of a year, over 20 weeks: their own span, in months
		const year = addDays(TO, -364);
		const recent = addDays(TO, -139);
		assert.match(
			plain(
				weightRangeLine(
					FORMAT,
					view({ from: year, weights: steady(recent, 140, 64, 0) }),
				) ?? "",
			),
			/^Stable over 5 months, stable lately$/,
		);
	});

	it("rateWords: stable within 0.1 kg a week, else the direction and the rate", () => {
		assert.equal(rateWords(FORMAT, null), null);
		assert.equal(rateWords(FORMAT, 0.1), "stable");
		assert.equal(rateWords(FORMAT, -0.08), "stable");
		assert.equal(plain(rateWords(FORMAT, -0.42) ?? ""), "down 0.4 kg a week");
		assert.equal(plain(rateWords(FORMAT, 0.25) ?? ""), "up 0.3 kg a week");
	});
});

describe("targetCheckInputs, what the check rests on", () => {
	const START = addDays(TO, -20);
	it("ready: intake of the complete days, the window, the fit's rate and the goal's", () => {
		const v = view({
			entries: fullDays(START, TO, 2100),
			weights: steady(START, 21, 66, -0.08),
		});
		const i = targetCheckInputs(v);
		assert.ok(i);
		assert.equal(i.intakeKcal, 2100);
		assert.equal(i.completeDays, 21);
		assert.equal(i.windowDays, TARGET_CHECK.windowDays);
		assert.ok(close(i.ratePerWeek, -0.56), String(i.ratePerWeek));
		// lose 0.5 % a week of the trend weight (about 65 kg): about −0.33 kg
		assert.ok(
			(i.goalRatePerWeek ?? 0) < -0.3 && (i.goalRatePerWeek ?? 0) > -0.34,
			String(i.goalRatePerWeek),
		);
		// the 7 day view still carries them (the window is read past its range)
		assert.equal(v.range.days, 7);
		// maintaining: goal 0
		const keep = view({
			entries: fullDays(START, TO, 2100),
			weights: steady(START, 21, 64, 0),
			pace: { goal: "maintain", percentPerWeek: 0 },
		});
		assert.equal(targetCheckInputs(keep)?.goalRatePerWeek, 0);
	});

	it("a view without them (a test double, an older server): recomputed from 21 days of points", () => {
		const from = addDays(TO, -27);
		const v = view({
			from,
			entries: fullDays(START, TO, 1950),
			weights: steady(from, 28, 66, -0.05),
		});
		const { inputs: _drop, ...bare } = v.targetCheck as TargetCheckWithInputs;
		const i = targetCheckInputs({ ...v, targetCheck: bare });
		assert.ok(i);
		assert.equal(i.intakeKcal, 1950);
		assert.equal(i.completeDays, 21);
		assert.equal(i.windowDays, 21);
		assert.equal(i.ratePerWeek, v.weight.ratePerWeek);
		assert.equal(i.goalRatePerWeek, null);
		// 7 days of points cannot hold the window
		const week = view({
			entries: fullDays(START, TO),
			weights: steady(START, 21, 64, 0),
		});
		const { inputs: _w, ...bareWeek } =
			week.targetCheck as TargetCheckWithInputs;
		assert.equal(targetCheckInputs({ ...week, targetCheck: bareWeek }), null);
	});
});

describe("slope", () => {
	it("least squares", () => {
		assert.ok(
			close(
				slope([
					[0, 1],
					[1, 3],
					[2, 5],
				]),
				2,
			),
		);
		assert.equal(slope([[0, 1]]), null);
		assert.equal(
			slope([
				[1, 1],
				[1, 2],
			]),
			null,
		);
	});
});

describe("the target check's window ends yesterday while today does not count", () => {
	const YESTERDAY = addDays(TO, -1);
	const START21 = addDays(YESTERDAY, -20);
	// 15 complete days among the 21 finished days before today, today empty
	const logs = dayRange(START21, YESTERDAY)
		.filter((_, i) => i % 7 >= 2 || i < 1)
		.slice(0, 15)
		.flatMap((d) => quickDay(d, 2100, 110));
	const weights = steady(START21, 22, 66, -0.056);

	it("15 of the last 21 finished days complete and an empty today: ready", () => {
		const c = view({ entries: logs, weights, today: TO }).targetCheck;
		assert.equal(c.ready, true, plain(c.message));
		assert.equal(c.inputs?.windowDays, 21);
		assert.equal(c.inputs?.completeDays, 15);
	});

	it("today marked complete joins the window, which then ends today", () => {
		const withToday = [...logs, ...quickDay(TO, 2100, 110)];
		const c = view({
			entries: withToday,
			weights,
			today: TO,
			marked: [TO],
		}).targetCheck;
		assert.equal(c.inputs?.windowDays, 21);
	});

	it("firstDataDay keeps a short read from shrinking the window", () => {
		// rows read only from 10 days ago, but they have logged for months
		const recent = fullDays(addDays(TO, -10), YESTERDAY);
		const recentWeights = steady(addDays(TO, -10), 11, 65, -0.056);
		const short = view({ entries: recent, weights: recentWeights, today: TO });
		const known = view({
			entries: recent,
			weights: recentWeights,
			today: TO,
			firstDataDay: "2026-06-01",
		});
		assert.equal(short.targetCheck.inputs?.windowDays, 10);
		assert.equal(known.targetCheck.inputs?.windowDays, 21);
	});
});

describe("one weekly rate for the card and the check", () => {
	it("the check's rate is the weight card's rate, today unfinished", () => {
		const START = addDays(TO, -27);
		const entries = fullDays(START, addDays(TO, -1));
		// a slow loss with a faster last week, weigh-ins every day including today
		const weights = weighIns(
			START,
			Array.from(
				{ length: 28 },
				(_, i) => 66 - i * 0.02 - (i > 20 ? (i - 20) * 0.08 : 0),
			),
		);
		const v = view({ from: START, entries, weights, today: TO });
		assert.equal(v.targetCheck.inputs?.ratePerWeek, v.weight.ratePerWeek);
	});
});

describe("the averages' window ends yesterday while today is unfinished (as the check)", () => {
	// they log every day: the 8 days before today complete, today breakfast and lunch only
	const every = fullDays(addDays(TO, -8), addDays(TO, -1), 2000, 105);
	const afternoon = quickDay(TO, 1150, 60);

	it("someone who logs every day reads 7 of 7 all day, today unfinished", () => {
		const v = view({ entries: [...every, ...afternoon], today: TO });
		// the charts still end today
		assert.equal(v.points.at(-1)?.day, TO);
		assert.deepEqual(v.range, { from: FROM, to: TO, days: 7 });
		// the 7 days ending yesterday all count
		assert.equal(v.completeDays, 7);
		assert.equal(v.average.kcal, 2000);
		assert.match(plain(v.summary), /on 7 logged days\./);
	});

	it("a missed day reads 6 of 7, as the Progress copy says it ('6 of 7 days logged')", () => {
		const missed = every.filter((e) => e.day !== addDays(TO, -3));
		const few = missed.filter((e) => e.day >= addDays(TO, -4));
		const v = view({ entries: [...missed, ...afternoon], today: TO });
		assert.equal(v.completeDays, 6);
		// too few for an average: the count of the 7 days that can count
		const w = view({ entries: [...few, ...afternoon], today: TO });
		assert.equal(w.completeDays, 3);
		assert.match(plain(w.summary), /^This week: 3 of 7 days logged\./);
	});

	it("today marked complete: the window ends today again", () => {
		const v = view({
			entries: [...every, ...afternoon],
			today: TO,
			marked: [TO],
		});
		assert.equal(v.completeDays, 7);
		assert.equal(v.average.kcal, (6 * 2000 + 1150) / 7);
	});

	it("protein per kg uses the same 7 days", () => {
		const v = view({
			entries: [...every, ...afternoon],
			weights: steady(addDays(TO, -30), 31, 64, 0),
			today: TO,
		});
		assert.ok(close(v.proteinPerKg, 105 / 64));
	});
});
