// What somebody says after the setup, on what the app already holds.

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import { finPlanVersions } from "#/db/schema";
import { engine } from "#/finance/engine";
import { server } from "#/server/app.server";

import { answersChanged } from "./answers.server";
import { createFinanceService } from "./core.server";
import type { Me } from "./me";
import { person } from "./test-kit";

delete process.env.BANK_PROVIDER;
after(server.closeDb);

const FIRST = {
	monthlyPay: 2_150,
	payDay: 27,
	housing: 780,
	loanTo: "Sam",
	loanLeft: 1_200,
	loanMonthly: 100,
};
type Said = Record<string, unknown>;

/** A person whose app is open since `first`, and what they say then. */
async function living(owner: string, first: Said = FIRST) {
	const me = await person(owner, first);
	const svc = (who: Me) => createFinanceService(who, { engine, cacheMs: 0 });
	await svc(me).today();
	return {
		svc: svc(me),
		says: async (news: Said) => {
			const now = { ...me, answers: { ...first, ...news } };
			const was = Object.fromEntries(
				Object.keys(news).map((k) => [k, first[k] ?? null]),
			);
			await answersChanged(now, was);
			return svc(now);
		},
	};
}
const planOf = async (svc: ReturnType<typeof createFinanceService>) => {
	const s = await svc.snapshot();
	return engine.planFor(s, engine.monthOf(s, s.today).month);
};
const lineOf = (p: Awaited<ReturnType<typeof planOf>>, id: string) =>
	p.lines.find((l) => l.envelope === id)?.amountCents;

describe("a new answer goes over what the app had", () => {
	test("a plan nobody touched is made again from it", async () => {
		const { says } = await living("rise");
		const svc = await says({ monthlyPay: 2_600, housing: 900 });
		const plan = await planOf(svc);
		assert.equal(plan.expectedNetCents, 260_000);
		assert.equal(lineOf(plan, "housing"), 90_000);
		assert.equal(lineOf(plan, "groceries"), 39_000);
		const { told } = await svc.today();
		assert.deepEqual(told, { payCents: 260_000, homeCents: 90_000 });
	});

	test("a plan they made keeps all they did not speak of", async () => {
		const { svc, says } = await living("mover");
		const s = await svc.snapshot();
		await svc.updatePlan({
			fromMonth: engine.monthOf(s, s.today).month,
			lines: [{ envelope: "groceries", amountCents: 41_000 }],
			savingsTargetCents: 5_000,
			reason: "Mine",
		});
		await svc.updateSettings({ bufferCents: 12_300 });
		const before = await planOf(svc);
		const later = await says({ housing: 950 });
		const plan = await planOf(later);
		assert.equal(lineOf(plan, "housing"), 95_000);
		assert.equal(lineOf(plan, "groceries"), 41_000);
		assert.equal(plan.savingsTargetCents, 5_000);
		assert.equal(plan.expectedNetCents, before.expectedNetCents);
		assert.equal((await later.settings()).bufferCents, 12_300);
	});

	test("the pay day, the vouchers and the rules follow, each alone", async () => {
		const { svc, says } = await living("rules");
		await svc.updateSettings({ rules: { zakat: true } });
		const s = await (await says({ payDay: 5, interestFree: true })).settings();
		assert.equal(s.payday.rule, 5);
		assert.deepEqual(s.rules, { interestFree: true, zakat: true });
		assert.equal(s.mealVouchersMonthlyCents, 0);
	});

	test("the first pay they say fills an app that had none", async () => {
		const { svc, says } = await living("silent", {});
		assert.equal((await svc.today()).needsPay, true);
		const t = await (await says({ monthlyPay: 2_150, payDay: 27 })).today();
		assert.equal(t.needsPay, false);
		assert.equal(t.told.payCents, 215_000);
		assert.ok(t.safeToSpend.breakdown.length > 0);
	});

	test("a first pay said in the app makes the plan too, on the day they chose", async () => {
		const { svc } = await living("late", {});
		const s = await svc.snapshot();
		await svc.updateSettings({ payday: { rule: 27 } });
		const plan = await svc.updatePlan({
			fromMonth: engine.monthOf(s, s.today).month,
			expectedNetCents: 215_000,
			lines: [{ envelope: "housing", amountCents: 78_000 }],
			reason: "First pay",
		});
		assert.equal(lineOf(plan, "groceries"), 32_000);
		assert.equal(lineOf(plan, "housing"), 78_000);
		const t = await svc.today();
		assert.equal(t.needsPay, false);
		assert.equal((await svc.settings()).payday.minSalaryCents, 129_000);
		assert.ok((await svc.goals()).goals.length > 0);
		// the next change is a change like any other
		await svc.updatePlan({
			fromMonth: engine.monthOf(await svc.snapshot(), s.today).month,
			expectedNetCents: 220_000,
			reason: "A rise",
		});
		assert.equal(lineOf(await planOf(svc), "groceries"), 32_000);
	});

	test("'I do not know' takes nothing away", async () => {
		const { says } = await living("unsure");
		const plan = await planOf(
			await says({ monthlyPay: null, housing: null, payDay: null }),
		);
		assert.equal(plan.expectedNetCents, 215_000);
		assert.equal(lineOf(plan, "housing"), 78_000);
	});
});

describe("the loan", () => {
	test("one that is over leaves the plan, the settings and the goals", async () => {
		const { says } = await living("free");
		const svc = await says({ loanTo: null, loanLeft: null, loanMonthly: null });
		const s = await svc.settings();
		assert.deepEqual(
			[s.loan.name, s.loan.initialCents, s.loan.plan],
			["", 0, []],
		);
		assert.equal((await planOf(svc)).debtTargetCents, 0);
		assert.ok(
			!(await svc.snapshot()).goals.some(
				(g) => g.kind === "debt" && !g.archived,
			),
		);
		const rows = await server
			.as("free")
			.then((me) =>
				me.db
					.select()
					.from(finPlanVersions)
					.where(eq(finPlanVersions.owner, "free")),
			);
		assert.ok(!rows.some((r) => /Loan repaid/.test(r.reason)));
	});

	test("a new one is counted from today", async () => {
		const { loanTo: _n, loanLeft: _l, loanMonthly: _m, ...none } = FIRST;
		const { says } = await living("borrower", none);
		const svc = await says({ loanTo: "Ines", loanLeft: 500, loanMonthly: 50 });
		const s = await svc.settings();
		assert.equal(s.loan.name, "Ines");
		assert.equal(s.loan.plan.length, 10);
		assert.equal((await planOf(svc)).debtTargetCents, 5_000);
		assert.equal((await svc.goals()).debt?.leftCents, 50_000);
		assert.ok((await svc.snapshot()).goals.some((g) => g.name === "Ines"));
	});

	test("another amount a month spreads what is left, not what was owed at first", async () => {
		const { svc, says } = await living("faster");
		const { today } = await svc.snapshot();
		await svc.recordManual({
			kind: "debt_repayment",
			day: today,
			amountCents: 20_000,
			label: "To Sam",
			envelope: null,
			note: null,
		});
		const s = await (await says({ loanMonthly: 250 })).settings();
		assert.equal(s.loan.initialCents, 120_000);
		assert.deepEqual(
			s.loan.plan.map((p) => p.amountCents),
			[25_000, 25_000, 25_000, 25_000],
		);
	});
});
