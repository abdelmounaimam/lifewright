// Weigh-ins, averages and the target check through the tools, on the real service.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { FoodService } from "#/food/contract";

import { as, close, open, TODAY } from "./real-kit.ts";
import { NOON, sp } from "./test-kit.ts";

const NOW = new Date(NOON);

before(open);
after(close);

/** 14 weigh-ins over the last 4 weeks (every other day), losing 0.1 kg a day. */
async function everyOtherDay(svc: FoodService) {
	for (let i = 0; i < 28; i += 2)
		await svc.logWeight({ day: addDays(TODAY, -i), kg: 66 - (28 - i) * 0.1 });
}

test("get_day and get_summary: 21 days logged make the target check ready, its verdict said first", async () => {
	const c = await as("real-summary", { fresh: true });
	try {
		// 1,900 kcal a day in two meals, weight down 0.1 kg a day: losing 0.7 kg a week, goal 0.4
		for (let i = 20; i >= 1; i--) {
			const day = new Date(NOW.getTime() - i * 86_400_000)
				.toISOString()
				.slice(0, 10);
			for (const meal of ["lunch", "dinner"] as const)
				await c.svc.quickAdd({
					day,
					meal,
					name: "Repas",
					kcal: 950,
					protein: 55,
					carbs: 120,
					fat: 40,
					estimated: false,
				});
			if (i % 2 === 0) await c.svc.logWeight({ day, kg: 64.2 + i * 0.1 });
		}
		const w = await c.call("log_weight", { kg: 64.2 });
		assert.equal(c.json(w).status, "logged", w.out[0]);
		assert.match(
			sp(w.out[0]),
			/^Logged 64.2 kg for today\. Trend 6\d\.\d kg, down 0\.\d kg a week\.$/,
		);
		const s = await c.call("get_summary", { days: 28 });
		assert.equal(s.error, false, s.out[0]);
		const said = sp(s.out[0]);
		assert.match(
			said,
			/^Last 28 days to Fri 20 Nov: 1,900 kcal and 110 g protein a day on 20 complete days\./,
		);
		assert.match(
			said,
			/Losing faster than planned \(0.7 kg a week, goal 0.3\)\. Eating about [\d,]+ kcal would match your goal: an estimate, only the app changes targets\. Maintenance about [\d,]+ kcal, plus or minus \d+ kcal\./,
		);
		const tc = c.json(s).target_check;
		assert.equal(tc.ready, true);
		assert.ok(tc.plus_or_minus_kcal >= 150);
		const day = await c.call("get_day", { date: "2026-11-20" });
		assert.match(sp(day.out[0]), /^Yesterday: 1,900 of 2,100 kcal/);
	} finally {
		await c.close();
	}
});

test("14 weigh-ins over 4 weeks, said for 7 and 90 days", async () => {
	const c = await as("weight");
	try {
		await everyOtherDay(c.svc);
		const week = await c.call("get_summary", { days: 7 });
		assert.equal(week.error, false, week.out[0]);
		const w = sp(week.out[0] ?? "");
		assert.match(w, /Trend 64\.0 kg, down 0.7 kg a week\./);
		assert.doesNotMatch(w, /Add a few more weigh-ins/);

		const quarter = await c.call("get_summary", { days: 90 });
		const q = sp(quarter.out[0] ?? "");
		assert.match(
			q,
			/^Last 90 days to Fri 20 Nov: .*\. Down 2.6 kg over 4 weeks, down 0.7 kg a week lately\. Trend 64\.0 kg\./,
		);
		const year = await c.call("get_summary", { days: 365 });
		assert.match(sp(year.out[0] ?? ""), /Down 2.6 kg over 4 weeks, .* lately/);
	} finally {
		await c.close();
	}
});

test("the verdict says the intake and complete days it rests on", async () => {
	const c = await as("m7");
	try {
		for (let i = 0; i < 24; i++) {
			const day = addDays(TODAY, -i);
			for (const meal of ["breakfast", "lunch", "dinner"] as const)
				await c.svc.quickAdd({
					day,
					meal,
					name: "Repas",
					kcal: 650,
					protein: 60,
				});
			if (i % 2 === 0) await c.svc.logWeight({ day, kg: 65 - (24 - i) * 0.1 });
		}
		const r = await c.call("get_summary", { days: 7 });
		const s = sp(r.out[0] ?? "");
		assert.equal(c.json(r).target_check.ready, true, s);
		assert.match(
			s,
			/Maintenance about [\d,]+ kcal, plus or minus \d+ kcal\. Based on 1,950 kcal a day over 21 complete days of the last 21\./,
		);
		// the window ends yesterday (today unfinished) and the 7 day view loads all of it
		assert.equal(c.json(r).target_check.inputs.complete_days, 21);
		assert.equal(c.json(r).target_check.inputs.intake_kcal, 1950);
	} finally {
		await c.close();
	}
});

test("46.2 for yesterday after 64.2 today waits for confirm", async () => {
	const c = await as("typo");
	try {
		await c.svc.logWeight({ day: TODAY, kg: 64.2 });
		const r = await c.call("log_weight", {
			kg: 46.2,
			date: addDays(TODAY, -1),
		});
		assert.equal(c.json(r).status, "needs_confirmation", r.out[0]);
		assert.match(
			sp(r.out[0] ?? ""),
			/^46.2 kg is 18\.0 kg from your last weigh-in \(64.2 kg\)\. .*Nothing was saved\.$/,
		);
		const p = await c.svc.progress({ days: 7 });
		assert.equal(p.weight.weighIns, 1, "nothing saved");
	} finally {
		await c.close();
	}
});

test("'ma cible est bonne ?' not ready (the engine's reason), then ready (the verdict first)", async () => {
	const c = await as("target");
	try {
		const early = await c.call("get_summary", { focus: "target" });
		const first = sp(early.out[0] ?? "");
		assert.equal(c.json(early).target_check.ready, false);
		assert.match(first, /^Target check: Need /);
		// 1,900 kcal a day in two meals, weight down 0.1 kg a day over 21 days
		for (let i = 21; i >= 1; i--) {
			const day = addDays(TODAY, -i);
			for (const meal of ["lunch", "dinner"] as const)
				await c.svc.quickAdd({
					day,
					meal,
					name: "Repas",
					kcal: 950,
					protein: 55,
					carbs: 120,
					fat: 40,
					estimated: false,
				});
			if (i % 2 === 0) await c.svc.logWeight({ day, kg: 64.2 + i * 0.1 });
		}
		await c.svc.logWeight({ day: TODAY, kg: 64.2 });
		// today complete but not marked: said in a plain summary, not under focus "target"
		for (const meal of ["lunch", "dinner"] as const)
			await c.svc.quickAdd({
				day: TODAY,
				meal,
				name: "Repas",
				kcal: 950,
				protein: 55,
				carbs: 120,
				fat: 40,
				estimated: false,
			});
		const r = await c.call("get_summary", { focus: "target" });
		const said = sp(r.out[0] ?? "");
		assert.equal(c.json(r).target_check.ready, true, said);
		assert.doesNotMatch(said, /^Last /);
		assert.match(
			said,
			/^Losing faster than planned \(0.7 kg a week, goal 0.3\)\./,
		);
		assert.match(said, /Based on 1,900 kcal a day over \d+ complete days/);
		const n = said.split(/(?<=\.)\s+(?=[A-Z])/).length;
		assert.ok(n >= 2 && n <= 4, `${n} sentences: ${said}`);
		assert.doesNotMatch(said, /Today is not counted/);
		// 28 days without focus: the verdict before the trend
		const month = sp((await c.call("get_summary", { days: 28 })).out[0] ?? "");
		assert.ok(month.indexOf("Losing faster") < month.indexOf("Trend "), month);
	} finally {
		await c.close();
	}
});

test("get_day on yesterday: 'X of Y kcal', nothing left; today still says left", async () => {
	const c = await as("past");
	try {
		const yesterday = addDays(TODAY, -1);
		await c.call("log_food", {
			items: [{ query: "banane", quantity: 2 }],
			meal: "snack",
			date: yesterday,
		});
		const past = await c.call("get_day", { date: yesterday });
		const said = sp(past.out[0] ?? "");
		assert.match(said, /^Yesterday: \d+ of 2,100 kcal, \d+ of 120 g protein\./);
		assert.doesNotMatch(said, /left|over/);
		assert.equal(c.json(past).is_today, false);
		await c.log({ query: "banane", quantity: 1 });
		const today = sp((await c.call("get_day")).out[0] ?? "");
		assert.match(today, /^Today: .* left\./);
	} finally {
		await c.close();
	}
});

test("28 days: protein per kg said 'this week'", async () => {
	const c = await as("protein");
	try {
		for (let i = 20; i >= 1; i--) {
			const day = addDays(TODAY, -i);
			for (const meal of ["lunch", "dinner"] as const)
				await c.svc.quickAdd({
					day,
					meal,
					name: "Repas",
					kcal: 950,
					protein: 55,
					carbs: 120,
					fat: 40,
					estimated: false,
				});
			if (i % 2 === 0) await c.svc.logWeight({ day, kg: 64 + i * 0.05 });
		}
		const month = sp((await c.call("get_summary", { days: 28 })).out[0] ?? "");
		assert.match(month, /110 g protein a day/);
		assert.match(month, /Protein \d\.\d g\/kg this week\./, month);
		const week = sp((await c.call("get_summary", { days: 7 })).out[0] ?? "");
		assert.match(week, /Protein \d\.\d g\/kg\./, week);
		assert.doesNotMatch(week, /this week/);
	} finally {
		await c.close();
	}
});

test("get_summary not ready still gives the inputs", async () => {
	const c = await as("inputs");
	try {
		await c.log({ query: "lait", quantity: 200, unit: "ml" });
		const r = await c.call("get_summary", { days: 7 });
		const tc = c.json(r).target_check;
		assert.equal(tc.ready, false);
		assert.ok(tc.inputs, "inputs while not ready");
		assert.equal(typeof tc.inputs.complete_days, "number");
		assert.equal(typeof tc.inputs.window_days, "number");
	} finally {
		await c.close();
	}
});

test("a back dated weigh-in says today's trend, as get_summary does", async () => {
	const c = await as("weight");
	try {
		for (let i = 9; i >= 0; i--)
			if (i !== 3)
				await c.svc.logWeight({
					day: addDays(TODAY, -i),
					kg: 65.5 - (9 - i) * 0.15,
				});
		const r = await c.call("log_weight", {
			kg: 64.4,
			date: addDays(TODAY, -3),
		});
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		const s = c.json(await c.call("get_summary"));
		assert.equal(j.trend_kg, s.weight.trend_kg);
		assert.equal(j.rate_per_week_kg, s.weight.rate_per_week_kg);
		assert.match(sp(r.out[0] ?? ""), /^Logged 64.4 kg for Wed 18 Nov\. Trend /);
	} finally {
		await c.close();
	}
});

test("get_summary 7 days, logging every day, an unfinished today: 7 complete days", async () => {
	const c = await as("week");
	try {
		for (let i = 1; i <= 8; i++)
			for (const meal of ["lunch", "dinner"] as const)
				await c.svc.quickAdd({
					day: addDays(TODAY, -i),
					meal,
					kcal: 950,
					protein: 55,
					carbs: 120,
					fat: 40,
				});
		await c.svc.quickAdd({
			day: TODAY,
			meal: "breakfast",
			kcal: 600,
			protein: 40,
			carbs: 60,
			fat: 20,
		});
		await c.svc.quickAdd({
			day: TODAY,
			meal: "lunch",
			kcal: 900,
			protein: 60,
			carbs: 90,
			fat: 30,
		});
		const r = await c.call("get_summary");
		const j = c.json(r);
		assert.equal(j.complete_days, 7, r.out[0]);
		assert.match(
			sp(r.out[0] ?? ""),
			/^Last 7 days to Fri 20 Nov: 1,900 kcal and 110 g protein a day on 7 complete days\./,
		);
		assert.equal(j.average.carbs_fat_days, 7);
		// the bundle the Progress screen reads: "7 of 7 days logged"
		const week = (await c.svc.progressBundle()).week;
		assert.equal(week.completeDays, 7);
		assert.equal(week.range.days, 7);
	} finally {
		await c.close();
	}
});

test("get_summary with an unfinished today: its window ends yesterday, today in progress", async () => {
	const c = await as("summary");
	try {
		for (let i = 8; i >= 0; i--)
			for (const meal of ["lunch", "dinner"] as const)
				await c.svc.quickAdd({
					day: addDays(TODAY, -i),
					meal,
					name: "Repas",
					kcal: 950,
					protein: 55,
					carbs: null,
					fat: null,
					estimated: false,
				});
		const r = await c.call("get_summary");
		const j = c.json(r);
		assert.deepEqual(j.average_window, {
			from: addDays(TODAY, -7),
			to: addDays(TODAY, -1),
		});
		assert.match(sp(r.out[0] ?? ""), /^Last 7 days to Fri 20 Nov: 1,900 kcal/);
		const today = j.days.find((d: { date: string }) => d.date === TODAY);
		assert.equal(today.status, "in_progress");
		assert.equal(today.counts_in_averages, false);
		const d = c.json(await c.call("get_day"));
		assert.equal(d.status, "in_progress");
		// marked complete, today counts: the window is the range again
		await c.svc.markDay({ day: TODAY, complete: true });
		const marked = c.json(await c.call("get_summary"));
		assert.deepEqual(marked.average_window, {
			from: addDays(TODAY, -6),
			to: TODAY,
		});
		assert.equal(
			marked.days.find((x: { date: string }) => x.date === TODAY).status,
			"complete",
		);
	} finally {
		await c.close();
	}
});

test("the weigh-in it would replace; a quick add's carbs and fat", async () => {
	const c = await as("writes");
	try {
		for (let i = 6; i >= 0; i--)
			await c.svc.logWeight({ day: addDays(TODAY, -i), kg: 64.2 });
		const far = await c.call("log_weight", { kg: 46.2 });
		assert.equal(c.json(far).replaces_kg, 64.2);
		assert.match(sp(far.out[0] ?? ""), /would replace today's 64.2 kg/);

		const add = await c.log({ quick_add: { label: "Kebab", kcal: 900 } });
		const id = add.j.logged[0].id;
		const set = await c.call("edit_entry", {
			entry_id: id,
			carbs: 80,
			fat: 40,
		});
		assert.equal(c.json(set).after.carbs_g, 80, set.out[0]);
		assert.equal(c.json(set).after.carbs_fat_unknown, false);
		const back = await c.call("edit_entry", {
			entry_id: id,
			carbs: null,
			fat: null,
		});
		assert.equal(c.json(back).after.carbs_fat_unknown, true);
	} finally {
		await c.close();
	}
});
