// Goals, the emergency fund and the loan: one projection for the goal row, D3 and can I afford
// it, the fund's levels, and one payoff date.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Snapshot } from "../contract";
import { ctxOf } from "./context";
import { alexPlans } from "./fixture";
import { engine } from "./index";
import { balanceOn, emergencyOutlook, emergencyPath } from "./projection";
import { firstLevelGoal, safeToSpend } from "./safe-to-spend";
import { shortfallPlan } from "./shortfall";
import { at, behind, DATES, days, highFirstLevel, sp } from "./test-kit";

/** "£1,013" or "£51.70" in a message to cents. */
const cents = (s: string) => Math.round(Number(s.replace(/[£,]/g, "")) * 100);
/** What D3 asks to add on top of the planned transfers, in cents. */
const toAdd = (message: string) =>
	cents(
		/add (£[\d,.]+) on top of the planned transfers/.exec(message)?.[1] ?? "",
	);
const firstLevelOf = (s: Snapshot) =>
	engine.goals(s).goals.find((x) => x.goal.id === "goal-emergency");

describe("one projection for the goal row, D3 and can I afford it", () => {
	// "needed" and D3's amount are what the plan's own transfers leave missing
	it("17 Nov: the bonus brings it to £2,320, D3 and the goal row agree", () => {
		const s = highFirstLevel("2026-11-17");
		const needed = firstLevelOf(s)?.neededPerMonthCents ?? 0;
		const d3 = engine.nudges(s).find((n) => n.rule === "D3");
		assert.ok(d3);
		assert.match(d3.message, /Yearly bonus .* brings it to £2,320/);
		assert.ok(Math.abs(toAdd(d3.message) - needed) < 100, d3.message);
	});
	it("30 Nov: D3 counts the savings transfer still to make, as the goal row does", () => {
		const s = highFirstLevel("2026-11-30");
		const d3 = engine.nudges(s).find((n) => n.rule === "D3");
		assert.ok(d3);
		assert.match(d3.message, /£485 savings transfer still to make/);
	});
	it("2 Jan 2027: the day passed short of the target, a new date to pick, never good", () => {
		const s = highFirstLevel("2027-01-02");
		const g = firstLevelOf(s);
		assert.ok(g?.status === "watch" || g?.status === "alert");
		assert.equal(g?.neededPerMonthCents, null);
		const d3 = engine.nudges(s).find((n) => n.rule === "D3");
		assert.match(
			d3?.message ?? "",
			/Fri 1 Jan passed: pick a new date \(estimate Fri 26 Feb\)/,
		);
	});
	it("a first level on course says nothing and needs nothing more", () => {
		const s = at("2026-11-17");
		assert.equal(firstLevelOf(s)?.neededPerMonthCents, 0);
		assert.equal(firstLevelOf(s)?.status, "good");
		assert.ok(!engine.nudges(s).some((n) => n.rule === "D3"));
	});
});

describe("the first level gap counts the plan's own transfers", () => {
	for (const [d, max] of [
		["2026-11-17", 20_000],
		["2026-11-30", 40_000],
	] as const)
		it(`${d}: D3 and the goal row say what the path leaves missing on 1 Jan`, () => {
			const s = highFirstLevel(d);
			const g = firstLevelOf(s);
			assert.ok(g);
			const onTarget = balanceOn(ctxOf(s), "2027-01-01");
			const gap = g.goal.targetCents - onTarget;
			assert.ok(gap > 0 && gap < max, String(gap));
			// one month left: needed per month is the whole gap
			assert.equal(g.neededPerMonthCents, gap);
			// on course for a month late, so a watch, not an alert
			assert.equal(g.status, "watch");
			const d3 = engine.nudges(s).find((n) => n.rule === "D3");
			assert.ok(d3);
			assert.equal(d3.status, "watch");
			assert.match(d3.message, /To finish by Fri 1 Jan 2027, add /);
			assert.ok(Math.abs(toAdd(d3.message) - gap) < 100, d3.message);
		});
	it("goal row and D3: the first level need is on top of the plan's transfers", () => {
		const s = highFirstLevel("2026-11-20");
		assert.match(
			firstLevelOf(s)?.neededText ?? "",
			/a month on top of the plan's transfers$/,
		);
		const d3 = engine.nudges(s).find((n) => n.rule === "D3");
		assert.match(
			d3?.message ?? "",
			/To finish by Fri 1 Jan 2027, add £[\d,.]+ on top of the planned transfers\./,
		);
	});
});

describe("the first level projection assumes what R3 proposes first", () => {
	it("20 Nov 2026: R3 names only the family pot, so no savings cut: D3, Goals and afford count the full transfer", () => {
		const s = highFirstLevel("2026-11-20");
		const ns = engine.nudges(s);
		const r3 = ns.find((n) => n.rule === "R3");
		assert.match(
			sp(r3?.message ?? ""),
			/What closes it: take £260 from the Family, travel & gifts envelope/,
		);
		const c = ctxOf(s);
		const savings = safeToSpend(c).parts.savings;
		assert.ok(savings > 0);
		const goal = firstLevelGoal(c);
		assert.ok(goal);
		const firstLevel = engine.goals(s).goals.find((g) => g.goal.id === goal.id);
		assert.ok(firstLevel);
		const o = emergencyOutlook(c, goal, firstLevel.currentCents);
		assert.equal(o.savingsShortCents, 0);
		assert.equal(o.savingsLeftCents, savings);
		// Goals: the full transfer counted
		assert.equal(
			sp(firstLevel.neededText ?? ""),
			"£190 a month on top of the plan's transfers",
		);
		const d3 = ns.find((n) => n.rule === "D3");
		assert.ok(d3);
		assert.match(d3.message, /^First level/);
		assert.match(
			sp(d3.message),
			/With the £20 savings transfer still to make this month/,
		);
		assert.match(sp(d3.message), /add £190 on top of the planned transfers/);
		// afford: the fund after this month's transfer starts from the same transfer
		const a = engine.canIAfford(s, {
			amountCents: 15_000,
			envelope: "family_travel",
		});
		const row = a.effects.find((x) => x.kind === "emergency");
		assert.equal(row?.label, "Emergency fund after this month's transfer");
		assert.equal(
			row?.beforeCents,
			c.balances.emergency(s.today) + o.savingsLeftCents,
		);
	});

	it("Aug 2026 to Nov 2027: the savings cut is the one R3 asks first", () => {
		let short = 0;
		for (const d of days("2026-08-01", "2027-11-29", 2)) {
			const s = at(d);
			const c = ctxOf(s);
			const sts = safeToSpend(c);
			const path = emergencyPath(c);
			const asked =
				sts.safe.periodCents < 0 && !sts.salaryPending
					? Math.min(sts.parts.savings, shortfallPlan(c).expected.savings ?? 0)
					: 0;
			if (asked > 0 || sts.safe.periodCents < 0) short++;
			assert.equal(path.savingsShortCents, asked, d);
		}
		assert.ok(short > 10);
	});

	it("16 Oct 2026, no family pot: R3 offers two ways, the savings transfer first, D3 states the cut as a condition", () => {
		const plans = alexPlans().map((p) => ({
			...p,
			lines: p.lines.map((l) =>
				l.envelope === "family_travel" ? { ...l, amountCents: 0 } : l,
			),
		}));
		const base = highFirstLevel("2026-10-16", 450_000, { plans });
		const s = {
			...base,
			accounts: base.accounts.map((a) =>
				a.role === "main"
					? { ...a, balanceCents: 40_000, availableCents: 40_000 }
					: a,
			),
		};
		const ns = engine.nudges(s);
		assert.match(
			ns.find((n) => n.rule === "R3")?.message ?? "",
			/less to savings/,
		);
		const d3 = ns.find((n) => n.rule === "D3");
		assert.match(
			sp(d3?.message ?? ""),
			/adds only £[\d.]+ if you take the £[\d.]+ gap from savings/,
		);
	});
});

describe("emergency fund levels", () => {
	it("keeps the second level inactive until the first is reached", () => {
		const g = engine.goals(at("2027-01-02")).goals;
		const second = g.find((x) => x.goal.id === "goal-safety-fund");
		assert.equal(second?.active, false);
		assert.equal(second?.status, "neutral");
		const july = engine.goals(at("2027-07-03")).goals;
		assert.equal(
			july.find((x) => x.goal.id === "goal-safety-fund")?.active,
			true,
		);
	});
	it("counts the bonus on its way in the monthly amount needed", () => {
		const s = highFirstLevel("2026-11-17");
		const m = firstLevelOf(s);
		const without = firstLevelOf(
			highFirstLevel("2026-11-17", 350_000, {
				expected: s.expected.filter((e) => e.id !== "exp-bonus"),
			}),
		);
		assert.equal(
			(without?.neededPerMonthCents ?? 0) - (m?.neededPerMonthCents ?? 0),
			90_000,
		);
	});
	for (const d of DATES)
		it(`D3 wording matches its status, no absurd date on payday (${d})`, () => {
			for (const n of engine
				.nudges(highFirstLevel(d))
				.filter((x) => x.rule === "D3")) {
				assert.equal(
					/Nothing urgent/.test(n.message),
					n.status === "watch",
					n.message,
				);
				assert.ok(!/20[3-9]\d/.test(n.message), n.message);
			}
		});
});

describe("goal dates", () => {
	it("a goal not started yet counts its months from its start date", () => {
		const goals = engine.goals(at("2026-11-20")).goals;
		const course = goals.find((x) => x.goal.id === "goal-course");
		// £630 from February to September 2027: 8 months
		assert.equal(course?.neededPerMonthCents, 7_875);
		assert.match(sp(course?.neededText ?? ""), /a month from February 2027/);
	});
	it("a purchase goal past its date is neutral, with nothing needed", () => {
		const g = engine
			.goals(at("2026-12-07"))
			.goals.find((x) => x.goal.id === "goal-coat");
		assert.equal(g?.status, "neutral");
		assert.equal(g?.neededPerMonthCents, null);
	});
});

describe("one payoff date for the loan", () => {
	for (const d of DATES)
		it(`debt view, goal row and star agree (${d})`, () => {
			const s = at(d);
			const g = engine.goals(s);
			const row = g.goals.find((x) => x.goal.kind === "debt");
			assert.ok(g.debt);
			const month = g.debt.projectedPayoffMonth;
			if (g.debt.leftCents > 0 && month) {
				assert.equal(
					row?.projectedDay,
					engine.monthOf(s, engine.month(s, month).start).end,
				);
				const star = engine.today(s).stars.find((x) => x.id === "debt_left");
				const name = new Date(`${month}-15`).toLocaleString("en", {
					month: "long",
				});
				assert.match(star?.detail ?? "", new RegExp(name));
			}
		});
	it("quotes the plan's end before it starts and while on plan", () => {
		for (const d of ["2026-11-17", "2027-02-20"]) {
			const debt = engine.goals(at(d)).debt;
			assert.equal(debt?.payoffBasis, "plan", d);
			assert.equal(debt?.projectedPayoffMonth, "2027-09", d);
		}
	});
	it("uses the pace of the last 3 months once behind", () => {
		const s = behind("2027-07-03");
		const debt = engine.goals(s).debt;
		assert.equal(debt?.payoffBasis, "pace");
		const row = engine.goals(s).goals.find((x) => x.goal.kind === "debt");
		const since = new Date(Date.parse(`${s.today}T00:00:00Z`) - 91 * 86_400_000)
			.toISOString()
			.slice(0, 10);
		const sum = (debt?.payments ?? [])
			.filter((p) => p.day > since && p.day <= s.today)
			.reduce((t, p) => t + p.amountCents, 0);
		assert.equal(row?.actualPerMonthCents, Math.round(sum / 3));
	});
	it("the loan goal on its schedule: needed_text is the plan's date, not a monthly amount", () => {
		const debt = engine
			.goals(at("2026-11-20"))
			.goals.find((g) => g.goal.kind === "debt");
		assert.ok(debt);
		if (debt.neededPerMonthCents !== null)
			assert.equal(sp(debt.neededText ?? ""), "on the plan: September 2027");
		assert.doesNotMatch(debt.neededText ?? "", /a month to reach it on time/);
	});
	it("the debt on plan has no monthly amount, only the plan's payoff month", () => {
		const debt = engine
			.goals(at("2026-11-20"))
			.goals.find((x) => x.goal.kind === "debt");
		assert.equal(debt?.neededPerMonthCents, null);
		assert.match(debt?.neededText ?? "", /^on the plan: September 2027$/);
	});
});

describe("the loan by its name", () => {
	it("the star and the sentences use the lender's name", () => {
		const s = at("2026-11-17");
		const star = engine.today(s).stars.find((x) => x.id === "debt_left");
		assert.equal(star?.label, "Debt to Sam");
		assert.match(star?.detail ?? "", /the schedule starts in February 2027/);
	});
	it("without a loan: no view, no star, no goal row, no nudge and no word about one", () => {
		const settings = at("2027-04-20").settings;
		const none = {
			...settings,
			loan: {
				...settings.loan,
				name: "",
				initialCents: 0,
				plan: [],
				matchers: [],
			},
		};
		for (const d of ["2026-11-17", "2027-04-20", "2027-07-31"]) {
			const base = at(d, { settings: none });
			const s = { ...base, goals: base.goals.filter((g) => g.kind !== "debt") };
			assert.equal(engine.goals(s).debt, null);
			const v = engine.today(s);
			assert.ok(!v.stars.some((x) => x.id === "debt_left"));
			const words = JSON.stringify([
				v.safeToSpend.breakdown,
				v.stars,
				// W1's "no longer turns into debt" speaks of any debt
				engine
					.nudges(s)
					.filter((n) => n.rule !== "W1")
					.map((n) => [n.title, n.message]),
				engine.review(s).verdict,
				engine.review(s).progressLine,
				engine.goals(s).zakat,
				engine.canIAfford(s, { amountCents: 40_000 }).reasons,
			]);
			assert.doesNotMatch(words, /\bdebt|\bloan|repay/i, `${d} ${words}`);
		}
	});
});

describe("words for a transfer that goes entirely to the gap", () => {
	it("20 Dec 2026: D3 never says 'adds only £0'", () => {
		const d3 = engine
			.nudges(highFirstLevel("2026-12-20"))
			.find((n) => n.rule === "D3");
		assert.ok(d3);
		assert.match(
			sp(d3.message),
			/The £85 savings transfer still to make this month goes entirely to closing the gap until payday/,
		);
		assert.doesNotMatch(d3.message, /adds only £0/);
	});
});
