// What somebody says after the setup, on what the app already holds.

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import { finPlanVersions, finSettings } from "#/db/schema";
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

/** A person whose app is open since `first`, and what they say then. `leaves`: what they said must still leave
 * the account, in the sheet. */
async function living(owner: string, first: Said = FIRST, leaves?: number) {
	const me = await person(owner, first);
	const svc = (who: Me) => createFinanceService(who, { engine, cacheMs: 0 });
	await svc(me).today();
	if (leaves !== undefined)
		await svc(me).sayBalance({ toLeaveCents: leaves * 100 });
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
		assert.deepEqual(told, {
			payCents: 260_000,
			homeCents: 90_000,
			livingCents: 0,
			irregular: false,
			planned: true,
		});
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
		assert.equal((await svc.today()).told.planned, false);
		const t = await (
			await says({ monthlyPay: 2_150, payDay: 27, balance: 700 })
		).today();
		assert.equal(t.told.payCents, 215_000);
		assert.equal(t.needsBalance, false);
		assert.equal(t.safeToSpend.breakdown[0]?.amountCents, 70_000);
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
		assert.equal(t.told.planned, true);
		// a pay is not what is on the account: that is still asked
		assert.equal(t.needsBalance, true);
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

/** What is planned to spend of a month, and what goes aside. */
const shape = async (svc: ReturnType<typeof createFinanceService>) => {
	const p = await planOf(svc);
	return [
		p.expectedNetCents,
		lineOf(p, "housing"),
		lineOf(p, "groceries"),
		lineOf(p, "going_out"),
		lineOf(p, "personal"),
		p.savingsTargetCents,
	].map((c) => (c ?? 0) / 100);
};
/** An app opened with these answers, and what they correct one after the other. */
async function corrects(owner: string, first: Said, ...news: Said[]) {
	const me = await person(owner, first);
	const svc = (who: Me) => createFinanceService(who, { engine, cacheMs: 0 });
	await svc(me).today();
	let answers = first;
	for (const n of news) {
		const was = Object.fromEntries(
			Object.keys(n).map((k) => [k, answers[k] ?? null]),
		);
		answers = { ...answers, ...n };
		await answersChanged({ ...me, answers }, was);
	}
	return svc({ ...me, answers });
}

describe("an answer corrected twice", () => {
	const { loanTo: _n, loanLeft: _l, loanMonthly: _m, ...BASE } = FIRST;
	const NO_LOAN = { ...BASE, balance: 1_500 };
	// 2 150: bills 130, transport 90, groceries 320, eating out 170, personal 110, family 110, unexpected 90,
	// giving 20 and the home 780: 330 is left to set aside
	const PLAN = [2_150, 780, 320, 170, 110, 330];

	test("a typo of the pay leaves nothing behind it", async () => {
		const svc = await corrects(
			"typo",
			NO_LOAN,
			{ monthlyPay: 21_500 },
			{ monthlyPay: 2_150 },
		);
		assert.deepEqual(await shape(svc), PLAN);
		const fresh = await corrects("typo-fresh", NO_LOAN);
		assert.equal(
			(await svc.today()).safeToSpend.periodCents,
			(await fresh.today()).safeToSpend.periodCents,
		);
	});

	test("the same some days before the pay of a month already begun", async (t) => {
		// paid on the 15th: on 10 December the month that runs is November's, from 13 November
		t.mock.timers.enable({
			apis: ["Date"],
			now: new Date("2026-12-10T10:00:00Z"),
		});
		const mid = { ...NO_LOAN, payDay: 15 };
		const fresh = await corrects("mid-fresh", mid);
		const left = (await fresh.today()).safeToSpend.periodCents;
		// the home of 780 is still to leave
		assert.equal(left, 72_000);
		const made = (await fresh.snapshot()).plans;
		assert.deepEqual(
			made.map((p) => p.effectiveMonth),
			["2026-11"],
		);
		const svc = await corrects(
			"mid",
			mid,
			{ monthlyPay: 21_500 },
			{ monthlyPay: 2_150 },
		);
		assert.deepEqual(await shape(svc), PLAN);
		assert.equal((await svc.today()).safeToSpend.periodCents, left);
	});

	test("a new rent, then a new pay: the plan of both", async () => {
		const svc = await corrects(
			"both",
			NO_LOAN,
			{ housing: 900 },
			{ monthlyPay: 2_600 },
		);
		// 160, 100, 390, 210, 130, 130, 100, 30 and the home 900: 450 is left
		assert.deepEqual(await shape(svc), [2_600, 900, 390, 210, 130, 450]);
	});

	test("a plan of their own between the two stays theirs", async () => {
		const me = await person("own", NO_LOAN);
		const svc = createFinanceService(me, { engine, cacheMs: 0 });
		const s = await svc.snapshot();
		await svc.updatePlan({
			fromMonth: engine.monthOf(s, s.today).month,
			lines: [{ envelope: "groceries", amountCents: 41_000 }],
			reason: "What you told your assistant",
		});
		const after = { ...me, answers: { ...NO_LOAN, monthlyPay: 2_600 } };
		await answersChanged(after, { monthlyPay: 2_150 });
		assert.deepEqual(
			await shape(createFinanceService(after, { engine, cacheMs: 0 })),
			[2_600, 780, 410, 170, 110, 330],
		);
	});
});

describe("what is on the account, said again", () => {
	const HAS = {
		monthlyPay: 2_150,
		// two weeks from the day the test runs: no pay may be in the balance already
		payDay: ((new Date().getUTCDate() + 14) % 28) + 1,
		balance: 900,
	};
	const left = async (svc: ReturnType<typeof createFinanceService>) =>
		(await svc.today()).safeToSpend.periodCents;

	test("a balance goes over the one before, and says nothing of the plan", async () => {
		const { svc, says } = await living("again", HAS, 200);
		assert.equal(await left(svc), 70_000);
		const plans = (await svc.plans()).length;
		// what must still leave stays what they said of it
		const later = await says({ balance: 1_200 });
		assert.equal(await left(later), 100_000);
		assert.equal(await left(await says({ balance: -50 })), -25_000);
		assert.equal((await later.plans()).length, plans);
		// the same day, the second one corrects the first: nothing is "not written down"
		assert.equal((await later.settings()).balances?.length, 1);
		assert.equal((await later.month()).notWrittenCents, undefined);
	});

	test("the pay is in it after all, and the day of the rent: told of the last balance", async () => {
		const { svc, says } = await living("in-it", {
			monthlyPay: 2_150,
			payDay: null,
			payInIt: false,
			balance: 900,
			housing: 700,
		});
		assert.equal((await svc.settings()).balances?.[0]?.payIn, false);
		await says({ payInIt: true });
		const s = await svc.settings();
		assert.deepEqual(
			s.balances?.map((b) => [b.cents, b.payIn]),
			[[90_000, true]],
		);
		await says({ homeDay: 5 });
		assert.equal((await svc.settings()).home?.day, 5);
	});

	test("a loan told by its payment, then to whom: one loan, followed by its name", async () => {
		const { svc, says } = await living("whose", { ...HAS, loanMonthly: 190 });
		assert.equal((await svc.settings()).loan.monthlyCents, 19_000);
		await says({ loanTo: "Crédit auto" });
		const { loan } = await svc.settings();
		assert.deepEqual(
			[loan.name, loan.matchers, loan.monthlyCents],
			["Crédit auto", ["Crédit auto"], 19_000],
		);
		// said there is none any more
		await says({ loanTo: null, loanMonthly: 0 });
		assert.equal((await svc.settings()).loan.monthlyCents, undefined);
	});

	test("the plan of a person who has a pay no more is what they live on", async () => {
		const { says } = await living("stops", { ...HAS, housing: 700 });
		const svc = await says({ payEvery: "none", liveOn: 1_200 });
		const plan = await planOf(svc);
		assert.equal(plan.expectedNetCents, 0);
		assert.equal(plan.savingsTargetCents, 0);
		assert.equal(
			plan.lines.reduce((t, l) => t + l.amountCents, 0),
			120_000,
		);
		const t = await svc.today();
		assert.equal(t.pay.next, null);
		assert.ok(t.lastsUntil);
		assert.ok(!t.nudges.some((n) => n.rule === "P0"));
	});

	test("a told pay of 0 is no pay: none is expected, and they live on what the plan had", async () => {
		const { says } = await living("lost", { ...HAS, housing: 700 });
		const before = await planOf(await says({ housing: 700 }));
		const svc = await says({ monthlyPay: 0 });
		const plan = await planOf(svc);
		const spending = (p: typeof plan) =>
			p.lines.reduce((t, l) => t + l.amountCents, 0);
		assert.equal(plan.expectedNetCents, 0);
		assert.equal(spending(plan), spending(before));
		const t = await svc.today();
		assert.equal(t.pay.next, null);
		assert.ok(t.lastsUntil);
		// and a job again
		const again = await says({ monthlyPay: 2_000 });
		assert.equal((await planOf(again)).expectedNetCents, 200_000);
		assert.ok((await again.today()).pay.next);
	});

	test("a plan of before the balance was asked opens, and asks for it", async () => {
		const me = await person("before", HAS);
		const svc = createFinanceService(me, { engine, cacheMs: 0 });
		await svc.today();
		const { balances: _none, ...old } = await svc.settings();
		await me.db
			.update(finSettings)
			.set({ value: old })
			.where(eq(finSettings.owner, me.owner));
		const t = await svc.today();
		assert.equal(t.needsBalance, true);
		assert.deepEqual(t.stars, []);
		await svc.month();
		await svc.goals();
		await svc.review();
		await svc.sayBalance({ cents: 90_000, toLeaveCents: 20_000 });
		assert.equal(await left(svc), 70_000);
	});

	test("a new pay day waits for no pay of the days before", async () => {
		const { says } = await living("moves", HAS);
		const svc = await says({ payDay: 5 });
		const { today } = await svc.snapshot();
		assert.equal((await svc.settings()).payday.settledDay, today);
		assert.ok(!(await svc.today()).nudges.some((n) => n.rule === "P0"));
	});
});

describe("how the pay comes", () => {
	const HOME = { housing: 650 };

	test("every two weeks: the month is worth two pays, and the days are read from the last one", async () => {
		const svc = await corrects("fortnight", {
			...HOME,
			payEvery: "two_weeks",
			eachPay: 646.15,
			lastPay: "2026-12-24",
		});
		const { payday } = await svc.settings();
		assert.deepEqual(payday.rhythm, {
			every: "two_weeks",
			from: "2026-12-24",
			days: null,
			eachCents: 64_615,
		});
		// 60 % of one pay
		assert.equal(payday.minSalaryCents, 39_000);
		const t = await svc.today();
		assert.equal(t.told.payCents, 129_230);
		assert.match(t.monthStart, /-01$/);
		assert.equal(t.pay.opensMonth, false);
	});

	test("nobody said the day: the month starts on the 1st, and no pay day is said", async () => {
		const t = await (
			await corrects("noday", { ...HOME, monthlyPay: 1_400 })
		).today();
		assert.equal(t.pay.opensMonth, false);
		assert.equal(t.pay.next, null);
	});

	test("said later, the plan they have goes on with it", async () => {
		const svc = await corrects(
			"later",
			{ ...HOME, monthlyPay: 2_150, payDay: 27 },
			{ payEvery: "twice", payDay: 15, secondPayDay: 31, eachPay: 900 },
		);
		const { payday } = await svc.settings();
		assert.deepEqual(payday.rhythm?.days, [15, 31]);
		assert.equal((await planOf(svc)).expectedNetCents, 180_000);
		// and back to once a month
		await svc.updateSettings({ payday: { rule: 27, rhythm: null } });
		const s = await svc.settings();
		assert.equal(s.payday.rhythm, null);
		assert.equal(s.payday.minSalaryCents, 108_000);
	});

	test("a plan made before the question was asked stays on its pay day", async () => {
		const me = await person("older", { ...HOME, monthlyPay: 2_150 });
		const svc = createFinanceService(me, { engine, cacheMs: 0 });
		await svc.today();
		const { rhythm: _none, ...payday } = (await svc.settings()).payday;
		await me.db
			.update(finSettings)
			.set({ value: { ...(await svc.settings()), payday } })
			.where(eq(finSettings.owner, me.owner));
		const now = { ...me, answers: { ...me.answers, housing: 800 } };
		await answersChanged(now, { housing: 650 });
		const later = createFinanceService(now, { engine, cacheMs: 0 });
		assert.equal((await later.settings()).payday.rhythm ?? null, null);
		assert.equal((await later.today()).pay.opensMonth, true);
	});
});
