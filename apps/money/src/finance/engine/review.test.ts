// The monthly review, the close and the history: one verdict per month, the suggested change, the
// lessons, and net worth against plan.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { closingNetWorth, history, historyVerdict } from "./close";
import { ctxOf } from "./context";
import { alexPlans } from "./fixture";
import { engine } from "./index";
import { monthNumbers } from "./month-view";
import { at, DATES, days, sp } from "./test-kit";

describe("one verdict for one month: review, close and history agree", () => {
	it("November 2027 kept enough but missed its transfers: close to plan in the review, the close, the history and the count", () => {
		const s = at("2027-12-10");
		const c = ctxOf(s);
		assert.equal(monthNumbers(c, c.cal.byKey("2027-11")).status, "good");
		assert.equal(engine.review(s, "2027-11").verdict.status, "watch");
		assert.equal(engine.closeMonth(s, "2027-11").verdict, "watch");
		const h = engine.history(s, 12);
		assert.equal(h.find((p) => p.month === "2027-11")?.verdict, "watch");
	});
	it("every past month: review, close and history agree, and the good count is the closes'", () => {
		for (const d of ["2026-11-20", "2027-03-10", "2027-12-10"]) {
			const s = at(d);
			const h = engine.history(s, 12);
			let good = 0;
			for (const p of h) {
				const close = engine.closeMonth(s, p.month).verdict;
				assert.equal(engine.review(s, p.month).verdict.status, close, p.month);
				assert.equal(p.verdict, historyVerdict(close), p.month);
				if (close === "good") good++;
			}
			assert.equal(engine.review(s).successCount.good, good, d);
		}
	});
});

describe("history says a month had no salary as a boolean", () => {
	it("noSalary matches the label, never compared by screens", () => {
		for (const d of ["2026-11-20", "2027-06-10"])
			for (const h of engine.history(at(d)))
				assert.equal(h.noSalary, h.label === "No salary", h.month);
	});
});

describe("net worth against plan compares the same points in time", () => {
	it("November closes with the bonus of its closing payday: on plan, not £900 behind", () => {
		const s = at("2027-01-10");
		const nov = history(ctxOf(s), 6).find((h) => h.month === "2026-11");
		assert.ok(nov && nov.plannedNetWorthCents !== null);
		const c = ctxOf(s);
		const m = c.cal.byKey("2026-11");
		// the day before payday plus the bonus of £900 that landed with the pay of 30 Nov
		assert.equal(nov.netWorthCents, c.balances.netWorth(m.end) + 90_000);
		// the planned side counts the bonus on the same basis: on plan within £50, never behind by the bonus
		assert.ok(
			Math.abs(nov.netWorthCents - nov.plannedNetWorthCents) < 5_000,
			`${nov.netWorthCents} against ${nov.plannedNetWorthCents}`,
		);
		// the close, the history and the star read the same figure
		assert.equal(
			engine.closeMonth(s, "2026-11").netWorthCents,
			nov.netWorthCents,
		);
		// and the review's journal line
		const line = sp(engine.review(s, "2026-11").progressLine);
		assert.ok(
			line.includes(`net worth ${sp(c.say.signedWhole(nov.netWorthCents))}.`),
			line,
		);
		assert.equal(closingNetWorth(c, m), nov.netWorthCents);
	});
});

describe("the review's suggested change, structured", () => {
	// a plan where Personal has room to give (its line raised, the savings line lowered to match). Never a
	// provision as the donor: a pot unused for a while is not cut for good
	const rich = alexPlans().map((p) => ({
		...p,
		lines: p.lines.map((l) =>
			l.envelope === "personal"
				? { ...l, amountCents: l.amountCents + 20_000 }
				: l,
		),
		savingsTargetCents: p.savingsTargetCents - 20_000,
	}));
	it("the donor branch: envelope, new amount, donor and its new amount, from next month", () => {
		const r = engine.review(at("2027-02-02", { plans: rich }));
		assert.equal(r.month, "2027-01");
		assert.equal(
			sp(r.suggestedDecision ?? ""),
			"Move £160 a month from Personal & shopping to Eating out & fun. Personal & shopping stayed under plan two months running.",
		);
		assert.deepEqual(r.suggestedChange, {
			fromMonth: "2027-02",
			envelope: "going_out",
			amountCents: 35_000,
			donor: "personal",
			donorAmountCents: 12_500,
		});
	});
	it("keep and no raise: advice only, no change", () => {
		const keep = engine.review(at("2026-12-02"));
		assert.match(keep.suggestedDecision ?? "", /Keep the plan at £190/);
		assert.equal(keep.suggestedChange, null);
		const over = engine.review(
			at("2026-12-02", {
				plans: alexPlans().map((p) => ({
					...p,
					savingsTargetCents: p.savingsTargetCents + 50_000,
				})),
			}),
		);
		assert.match(over.suggestedDecision ?? "", /no envelope goes up/);
		assert.equal(over.suggestedChange, null);
	});
});

describe("a raise names its donor, never while the plan is over-allocated", () => {
	for (const d of DATES)
		it(`a raise names its donor; kept and moved are told apart (${d})`, () => {
			const r = engine.review(at(d));
			if (r.suggestedDecision?.startsWith("Move "))
				assert.match(
					r.suggestedDecision,
					/^Move .+ from .+ to .+\. .+ stayed under plan/,
				);
			assert.match(r.verdict.sentence, /not spent|passed income/);
			assert.match(r.verdict.sentence, /Moved: .* to savings, .* to Sam/);
			assert.match(r.progressLine, /Moved: .* to savings, .* to Sam\./);
		});
	it("never suggests a raise while the plan is over-allocated", () => {
		const plans = alexPlans().map((p) => ({
			...p,
			savingsTargetCents: p.savingsTargetCents + 50_000,
		}));
		for (const d of DATES) {
			const r = engine.review(at(d, { plans }));
			assert.ok(!r.suggestedDecision?.startsWith("Move "), d);
		}
	});
});

describe("the review never cuts a provision for good, and says who stayed under plan", () => {
	it("no suggestion takes from Unexpected or the family pot", () => {
		for (const d of days("2026-09-05", "2027-11-05", 30)) {
			const r = engine.review(at(d));
			const change = r.suggestedChange;
			if (change?.donor)
				assert.ok(!["unexpected", "family_travel"].includes(change.donor), d);
			const text = sp(r.suggestedDecision ?? "");
			if (/^Personal & shopping ran over/.test(text))
				assert.doesNotMatch(text, /outing/, d);
		}
	});
});

describe("lessons", () => {
	it("the lesson gives one figure, the overrun against plan", () => {
		const r = engine.review(at("2027-01-05"), "2026-12");
		assert.match(
			r.lesson ?? "",
			/^Eating out & fun ran £211 over, mostly [^(\d]+\.$/,
		);
		assert.equal(r.verdict.status, "watch");
		assert.match(r.verdict.sentence, /^Close to plan/);
		assert.equal(
			engine.review(at("2027-10-20"), "2027-03").verdict.status,
			"good",
		);
	});
	it("a kept plan says it in one figure per sentence: the plan amount, not the average overrun", () => {
		for (const [d, month] of [
			["2027-01-05", "2026-12"],
			["2026-12-05", "2026-11"],
			["2026-10-05", "2026-09"],
		] as const) {
			const s = at(d);
			const text = sp(engine.review(s, month).suggestedDecision ?? "");
			const m =
				/^([A-Z][^."]*) ran over two months running\. Keep the plan at £([\d,]+) and [^\d]+\.$/.exec(
					text,
				);
			assert.ok(m, `${d} ${month}: ${text}`);
			const e = engine.month(s, month).envelopes.find((x) => x.label === m[1]);
			assert.ok(e);
			assert.equal(Number(m[2].replace(/,/g, "")) * 100, e.planCents, d);
		}
	});
});
