// Plan versions: the version in force, one-off moves told by their kind, the plan as planned without the
// month's moves, and plans that fit the salary.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PlanVersion } from "../contract";
import { ctxOf } from "./context";
import { alexPlans } from "./fixture";
import { engine, planFor, plannedLines } from "./index";
import { at } from "./test-kit";

describe("the plan version in force", () => {
	it("versions of the same month: the latest made wins, whatever the order they come in", () => {
		const p = (id: string, createdAt: string): PlanVersion => ({
			id,
			effectiveMonth: "2026-11",
			lines: [],
			savingsTargetCents: 0,
			debtTargetCents: 0,
			expectedNetCents: 0,
			reason: id,
			createdAt,
		});
		const early = p("early", "2026-11-01T10:00:00.000Z");
		const late = p("late", "2026-11-02T10:00:00.000Z");
		assert.equal(planFor([late, early], "2026-11").id, "late");
		assert.equal(planFor([early, late], "2026-12").id, "late");
		assert.equal(planFor([], "2026-11").id, "empty");
	});
});

describe("a one-off move is told by its kind, never by its reason", () => {
	const base = at("2026-11-17");
	const month = engine.monthOf(base, base.today).month;
	const inForce = ctxOf(base).plan(month);
	const version = (
		reason: string,
		kind: PlanVersion["kind"],
		delta: number,
	): PlanVersion => ({
		...inForce,
		id: `plan-${kind}`,
		effectiveMonth: month,
		lines: inForce.lines.map((l) =>
			l.envelope === "housing"
				? { ...l, amountCents: l.amountCents + delta }
				: l.envelope === "personal"
					? { ...l, amountCents: l.amountCents - delta }
					: l,
		),
		reason,
		kind,
		createdAt: "2026-11-17T09:00:00.000Z",
	});
	it("a plan change whose reason starts with 'Moved ' is not a move", () => {
		const s = at("2026-11-17", {
			plans: [
				...base.plans,
				version("Moved to a new flat, rent is higher", "plan", 5_000),
			],
		});
		for (const e of engine.month(s).envelopes)
			assert.equal(e.movedCents ?? 0, 0, e.envelope);
	});
	it("a version of kind move counts, whatever its reason says", () => {
		const s = at("2026-11-17", {
			plans: [...base.plans, version("anything", "move", 3_000)],
		});
		const envs = engine.month(s).envelopes;
		assert.equal(envs.find((e) => e.envelope === "housing")?.movedCents, 3_000);
		assert.equal(
			envs.find((e) => e.envelope === "personal")?.movedCents,
			-3_000,
		);
	});
});

describe("the plan as planned, without the month's one-off moves", () => {
	it("plannedLines takes the moves out of the version in force", () => {
		const s = at("2026-11-17");
		const base = engine.planFor(s, "2026-11");
		const move = {
			...base,
			id: "plan-move",
			effectiveMonth: "2026-11",
			kind: "move" as const,
			lines: base.lines.map((l) =>
				l.envelope === "unexpected"
					? { ...l, amountCents: l.amountCents - 3_000 }
					: l.envelope === "personal"
						? { ...l, amountCents: l.amountCents + 3_000 }
						: l,
			),
			createdAt: "2026-11-17T11:00:00.000Z",
		};
		const plans = [...s.plans, move];
		assert.deepEqual(plannedLines(plans, "2026-11"), base.lines);
	});
});

describe("plans fit the salary", () => {
	it("lines + savings + debt never exceed the expected net", () => {
		for (const p of alexPlans()) {
			const lines = p.lines.reduce((t, l) => t + l.amountCents, 0);
			assert.ok(
				lines + p.savingsTargetCents + p.debtTargetCents <= p.expectedNetCents,
				p.id,
			);
		}
	});
	it("exposes what is unallocated on the month view", () => {
		const m = engine.month(at("2027-02-20"));
		const lines = m.plan.lines.reduce((t, l) => t + l.amountCents, 0);
		assert.equal(
			m.unallocatedCents,
			m.plan.expectedNetCents -
				lines -
				m.plan.savingsTargetCents -
				m.plan.debtTargetCents,
		);
		assert.ok((m.unallocatedCents ?? -1) >= 0);
	});
});
