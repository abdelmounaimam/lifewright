// A copy that belongs to somebody and has no bank: nothing invented, what they told and wrote, and nothing
// lost when the demo leaves or a bank arrives. The invented nurse of engine/written.test.ts.

import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, test } from "node:test";

import { connectTools } from "@lifewright/app/testing";

import { WRITTEN_ACCOUNT } from "#/bank/written";
import {
	finAccounts,
	finManualEntries,
	finSyncRuns,
	finTransactions,
} from "#/db/schema";
import type { ImportInput } from "#/finance/contract";
import { engine, writtenTwice } from "#/finance/engine";
import { server } from "#/server/app.server";

import { answersChanged } from "./answers.server";
import { createFinanceService } from "./core.server";
import { hasDemoData } from "./demo.server";
import { completeBankConnection } from "./go-live.server";
import type { Me } from "./me";
import { tick } from "./scheduler.server";
import { count, FakeEnableBanking, line, person } from "./test-kit";

const TODAY = "2026-11-28";
const now = () => new Date(`${TODAY}T10:00:00Z`);
const MAYA = {
	monthlyPay: 2_150,
	payDay: 27,
	housing: 780,
	balance: 1_400,
	mealVouchers: 0,
	interestFree: false,
	zakat: false,
};
const FRENCH = { currency: "EUR", locale: "fr-FR", country: "FR" };

const serviceOf = (me: Me) =>
	createFinanceService(me, { engine, now, cacheMs: 0 });
/** Her app, opened that day, with what she said must still leave the account. */
async function maya(
	owner: string,
	answers: Record<string, unknown> = MAYA,
	leaves: number | null = 30_000,
) {
	const me = await person(owner, answers, FRENCH);
	if (leaves !== null && answers === MAYA) {
		await serviceOf(me).today();
		await serviceOf(me).sayBalance({ toLeaveCents: leaves });
	}
	return me;
}
const expense = {
	kind: "expense" as const,
	day: TODAY,
	amountCents: 3_500,
	label: "Boulangerie Petit",
	envelope: "groceries" as const,
	note: null,
};

let was: string | undefined;
beforeEach(() => {
	was = process.env.BANK_PROVIDER;
	delete process.env.BANK_PROVIDER;
});
afterEach(() => {
	process.env.BANK_PROVIDER = was;
});
after(server.closeDb);

describe("the first day of somebody without a bank", () => {
	test("no invented line, account nor sync; what is left comes from their answers", async () => {
		const me = await maya("first");
		const svc = serviceOf(me);
		const t = await svc.today();
		assert.equal(t.source, "written");
		assert.equal(t.isDemo, false);
		// 1 400 there, 300 to leave. Paid the day before: until they say otherwise the pay is in it, and the plan
		// of the month starts, 330 to set aside and 220 in the pots
		assert.equal(t.safeToSpend.periodCents, 55_000);
		assert.equal(t.balance?.payDay, "2026-11-27");
		assert.equal(t.balance?.payInDoubt, true);
		assert.equal(await count(finTransactions, me.owner), 0);
		assert.equal(await count(finAccounts, me.owner), 0);
		assert.equal(await count(finSyncRuns, me.owner), 0);
		const a = await svc.canIAfford({ amountCents: 1_500 });
		assert.match(a.basis ?? "", /only what you told and wrote/);
		await assert.rejects(svc.syncNow(), /No bank is connected here/);
	});

	test("the background pass invents nothing either", async () => {
		const me = await maya("pass");
		const report = await tick({
			engine,
			owners: () => [me.owner],
			as: async () => me,
			notify: async () => 0,
			now,
		} as unknown as Parameters<typeof tick>[0]);
		assert.deepEqual(report, { pass: [] });
		assert.equal(await count(finSyncRuns, me.owner), 0);
	});

	test("the balance is not told: no figure, and no verdict, until it is", async () => {
		const { balance: _there, ...rest } = MAYA;
		const svc = serviceOf(await maya("nobalance", rest));
		const t = await svc.today();
		assert.equal(t.needsBalance, true);
		assert.deepEqual(t.safeToSpend.breakdown, []);
		assert.deepEqual([t.stars, t.nudges], [[], []]);
		await assert.rejects(
			svc.canIAfford({ amountCents: 1_500 }),
			/on your account is not known/,
		);
		await svc.sayBalance({ cents: 50_000, toLeaveCents: 20_000 });
		assert.equal((await svc.today()).safeToSpend.periodCents, 0);
		// the pay is a day late: the home it had to pay is kept until it is there
		await svc.sayBalance({ payIn: false });
		assert.equal((await svc.today()).safeToSpend.periodCents, 0);
		await svc.recordManual({
			...expense,
			kind: "income",
			label: "Pay",
			amountCents: 215_000,
		});
		// 500 and 2 150, less 200, a home of 780, and 550 the plan sets aside
		assert.equal((await svc.today()).safeToSpend.periodCents, 112_000);
	});

	test("a pay nobody told: what is there still counts", async () => {
		const { monthlyPay: _pay, ...rest } = MAYA;
		const t = await serviceOf(await maya("nopay", rest)).today();
		// 1 400 there, less the home of 780 they told
		assert.equal(t.safeToSpend.periodCents, 62_000);
		assert.ok(t.nudges.some((n) => n.rule === "S1"));
	});
});

describe("what is written is a line like the others", () => {
	test("seen in Activity, the month and what is left; corrected, then removed", async () => {
		const svc = serviceOf(await maya("write"));
		const before = (await svc.today()).safeToSpend.periodCents;
		const e = await svc.recordManual(expense);
		assert.equal(e.kind, "expense");
		const [seen] = (await svc.transactions({})).items;
		assert.equal(seen?.id, e.id);
		assert.equal(seen?.amountCents, -3_500);
		assert.equal(seen?.accountId, WRITTEN_ACCOUNT);
		assert.equal(seen?.envelope, "groceries");
		assert.equal((await svc.month()).flow.outCents, 3_500);
		assert.equal((await svc.today()).safeToSpend.periodCents, before - 3_500);
		assert.equal((await svc.today()).written.count, 1);

		const fixed = await svc.editLine({
			txId: e.id,
			amountCents: 5_300,
			day: "2026-11-27",
		});
		assert.equal(fixed.amountCents, -5_300);
		assert.equal(fixed.bookingDate, "2026-11-27");
		assert.equal(fixed.envelope, "groceries", "their choice stays");
		assert.equal((await svc.month()).flow.outCents, 5_300);

		await svc.deleteManual(e.id);
		assert.equal((await svc.transactions({})).totalCount, 0);
		assert.equal((await svc.today()).safeToSpend.periodCents, before);
	});

	test("an income is one, whatever its words, and does not start a month", async () => {
		const svc = serviceOf(await maya("income"));
		const start = (await svc.today()).monthStart;
		await svc.recordManual({
			kind: "income",
			day: TODAY,
			amountCents: 15_000,
			label: "Netflix share from a friend",
			envelope: null,
			note: null,
		});
		const [seen] = (await svc.transactions({})).items;
		assert.equal(seen?.category, "INCOME");
		assert.equal((await svc.today()).monthStart, start);
	});

	test("is this your pay: one word settles it for every line of that sender", async () => {
		const me = await maya("ispay");
		const svc = serviceOf(me);
		await svc.importLines({
			lines: ["2026-11-10", "2026-11-28"].map((day) => ({
				day,
				amountCents: 60_000,
				label: "Virement M. Duval",
			})),
			dryRun: false,
			addSimilar: false,
		});
		const of = async () => {
			const t = await svc.today();
			return {
				left: t.safeToSpend.periodCents,
				asks: t.nudges.filter((n) => n.rule === "P1"),
			};
		};
		// a file with a line of the day of the balance: it is in it already
		const first = await of();
		assert.equal(first.asks.length, 1);
		const action = first.asks[0]?.actions[0]?.mutation;
		assert.ok(action?.type === "is_pay" && action.isPay);

		// what is there does not depend on the answer
		assert.equal(first.left, 55_000);
		await svc.sayPay({ txId: action.txId, isPay: false });
		const no = await of();
		assert.equal(no.left, first.left);
		assert.deepEqual(no.asks, []);

		await svc.sayPay({ txId: action.txId, isPay: true });
		const yes = await of();
		assert.equal(yes.left, first.left);
		assert.deepEqual(yes.asks, []);
	});

	test("what was written before, in its own table, becomes lines without a loss", async () => {
		const me = await maya("older");
		await me.db.insert(finManualEntries).values([
			{ owner: me.owner, id: "man_1", ...expense, note: "with Lea" },
			{
				owner: me.owner,
				id: "man_2",
				kind: "asset",
				day: TODAY,
				amountCents: 50_000,
				label: "Cash at home",
			},
		]);
		const svc = serviceOf(me);
		const { manual } = await svc.snapshot();
		assert.deepEqual(
			manual.map((m) => m.id),
			["man_2"],
		);
		const { items } = await svc.transactions({});
		assert.equal(items.length, 1);
		assert.equal(items[0]?.note, "with Lea");
		assert.equal(items[0]?.envelope, "groceries");
		await svc.snapshot();
		assert.equal((await svc.transactions({})).totalCount, 1);
	});
});

describe("a file of the bank", () => {
	const FILE: ImportInput["lines"] = [
		{ day: "2026-11-25", amountCents: -4_210, label: "CB CARREFOUR 24/11" },
		{ day: "2026-11-26", amountCents: -350, label: "CB BOULANGERIE" },
		{ day: "2026-11-26", amountCents: -350, label: "CB BOULANGERIE" },
		{ day: "2026-11-27", amountCents: 215_000, label: "VIR HOPITAL LYON" },
	];

	test("the dry run writes nothing and counts; the same file twice adds nothing", async () => {
		const me = await maya("file");
		const svc = serviceOf(me);
		const dry = await svc.importLines({ lines: FILE, dryRun: true });
		assert.equal(await count(finTransactions, me.owner), 0);
		assert.deepEqual(
			[dry.newCount, dry.knownCount, dry.outCents, dry.inCents],
			[4, 0, 4_910, 215_000],
		);
		assert.equal((await svc.importLines({ lines: FILE })).newCount, 4);
		assert.equal((await svc.today()).monthStart, "2026-11-27");
		const again = await svc.importLines({ lines: FILE });
		assert.deepEqual([again.newCount, again.knownCount], [0, 4]);
		// the next export starts before the last one ended, and the assistant read a name otherwise
		const next = await svc.importLines({
			lines: [
				...FILE.slice(1),
				{ day: "2026-11-25", amountCents: -4_210, label: "Carrefour" },
				{ day: "2026-11-28", amountCents: -900, label: "CB PHARMACIE" },
			],
		});
		assert.deepEqual(
			[next.newCount, next.knownCount, next.similar.length],
			[1, 3, 1],
		);
		assert.equal(await count(finTransactions, me.owner), 5);
	});

	test("an expense that was written by hand first is not added a second time, unless asked", async () => {
		const svc = serviceOf(await maya("both"));
		await svc.recordManual({ ...expense, day: "2026-11-27" });
		const lines = [
			{ day: "2026-11-28", amountCents: -3_500, label: "CB PETIT LYON 3" },
		];
		const r = await svc.importLines({ lines });
		assert.deepEqual([r.newCount, r.similar.length], [0, 1]);
		assert.equal(r.similar[0]?.like.day, "2026-11-27");
		const asked = await svc.importLines({ lines, addSimilar: true });
		assert.equal(asked.newCount, 1);
	});

	test("months of it say how often they are paid, told or not", async () => {
		const pays = ["2026-10-15", "2026-10-29", "2026-11-12", "2026-11-26"];
		const lines = pays.map((day) => ({
			day,
			amountCents: 64_615,
			label: "Corner Roastery payroll",
		}));
		for (const [owner, answers, told] of [
			["paid-untold", { housing: 650 }, 129_230],
			["paid-told", { housing: 650, monthlyPay: 1_400 }, 140_000],
		] as const) {
			const svc = serviceOf(await maya(owner, answers));
			assert.equal((await svc.today()).pay.next, null);
			await svc.importLines({ lines, dryRun: false, addSimilar: false });
			const t = await svc.today();
			assert.deepEqual(t.pay, {
				opensMonth: false,
				next: "2026-12-10",
				toPay: true,
			});
			assert.equal(t.told.payCents, told);
			assert.equal(t.monthStart, "2026-11-01");
		}
	});

	test("the amount told, the day not known: a file with two pays says it", async () => {
		// the 26th is a holiday, the 27th a Sunday: the pay of December came on the 24th
		for (const [day, days, next] of [
			[15, ["2026-10-15", "2026-11-13"], "2026-12-15"],
			[27, ["2026-10-27", "2026-11-27"], "2026-12-24"],
		] as const) {
			const svc = serviceOf(
				await maya(`on-${day}`, {
					payEvery: "month",
					monthlyPay: 2_150,
					payDay: null,
					payInIt: true,
					balance: 1_400,
					housing: 780,
				}),
			);
			assert.equal((await svc.today()).pay.next, null);
			await svc.importLines({
				lines: days.map((d) => ({
					day: d,
					amountCents: 215_000,
					label: "VIR HOPITAL LYON",
				})),
			});
			const t = await svc.today();
			assert.deepEqual([t.pay.opensMonth, t.pay.next], [true, next]);
			assert.equal(t.told.payCents, 215_000);
		}
	});

	test("months of it say the pay of who did not tell it; a day to come is refused", async () => {
		const { monthlyPay: _pay, ...rest } = MAYA;
		const svc = serviceOf(await maya("filepay", rest));
		await svc.importLines({
			lines: ["2026-09-25", "2026-10-27", "2026-11-27"].map((day) => ({
				day,
				amountCents: 215_000,
				label: "VIR HOPITAL LYON",
			})),
		});
		assert.equal((await svc.today()).told.planned, true);
		assert.equal((await svc.plans()).at(-1)?.expectedNetCents, 215_000);
		await assert.rejects(
			svc.importLines({
				lines: [{ day: "2026-12-11", amountCents: -100, label: "x" }],
			}),
			/still to come/,
		);
	});
});

describe("the balance, day after day", () => {
	const at = (me: Me, day: string) =>
		createFinanceService(me, {
			engine,
			now: () => new Date(`${day}T10:00:00Z`),
			cacheMs: 0,
		});

	test("a line of a file of that day is in it, one written by hand after it is not", async () => {
		const svc = serviceOf(await maya("sameday"));
		const file = await svc.importLines({
			lines: [
				{ day: TODAY, amountCents: -4_000, label: "CB CARREFOUR" },
				{ day: "2026-11-20", amountCents: -2_000, label: "CB PETIT" },
			],
		});
		assert.equal(file.askBalance, true);
		assert.equal((await svc.today()).safeToSpend.periodCents, 55_000);
		await svc.recordManual(expense);
		assert.equal((await svc.today()).safeToSpend.periodCents, 51_500);
	});

	test("the balance a file ends with is taken, with its day, unless a later one was said", async () => {
		const me = await maya("ends");
		const svc = at(me, "2026-12-03");
		const line = { day: "2026-12-02", amountCents: -4_000, label: "CB PETIT" };
		await at(me, TODAY).today();
		const dry = await svc.importLines({
			lines: [line],
			dryRun: true,
			balance: { cents: 90_000, day: "2026-12-02" },
		});
		assert.equal(dry.balance, null);
		const r = await svc.importLines({
			lines: [line],
			balance: { cents: 90_000, day: "2026-12-02" },
		});
		assert.equal(r.balance?.cents, 90_000);
		assert.equal(r.askBalance, false);
		// 300 to leave were said, nothing says they left; 550 is what the plan sets aside
		assert.equal((await svc.today()).safeToSpend.periodCents, 5_000);
		const old = await svc.importLines({
			lines: [{ ...line, day: "2026-11-10" }],
			balance: { cents: 5_000, day: "2026-11-10" },
		});
		assert.equal(old.balance, null);
		await assert.rejects(
			svc.sayBalance({ cents: 1, day: "2026-11-10" }),
			/later balance/,
		);
	});

	test("the pay is in it or not: one answer, kept with the balance and never lost by the next word", async () => {
		const me = await maya("payin", { ...MAYA, payDay: 28 });
		const svc = at(me, "2026-12-28");
		await svc.today();
		await svc.sayBalance({ toLeaveCents: 30_000 });
		const left = async () => (await svc.today()).safeToSpend.periodCents;
		const pay = await svc.recordManual({
			kind: "income",
			day: "2026-12-28",
			amountCents: 215_000,
			label: "Pay",
			envelope: null,
			note: null,
		});
		// in doubt it is in it: 1 400, less 300 and the 550 of the plan
		assert.equal(await left(), 55_000);
		assert.ok((await svc.today()).nudges.some((n) => n.rule === "P4"));
		const no = await svc.sayBalance({ payIn: false });
		assert.deepEqual([no.cents, no.toLeaveCents], [140_000, 30_000]);
		// the pay on top, less the 300 that had to leave before it, the home and the 550 of the plan
		assert.equal(await left(), 355_000 - 30_000 - 78_000 - 55_000);
		await svc.sayBalance({ payIn: true });
		assert.equal(await left(), 55_000);
		const said = (await svc.settings()).balances ?? [];
		assert.equal(said.length, 1);
		assert.equal(said[0]?.payIn, true);
		assert.ok(pay.id);
		// the day of the rent, on its own, changes nothing of the balance
		const day = await svc.sayBalance({ homeDay: 3 });
		assert.equal(day.cents, 140_000);
		assert.equal((await svc.settings()).home?.day, 3);
	});

	test("what two balances show and nobody wrote is said, never a line", async () => {
		const me = await maya("gap");
		await at(me, TODAY).recordManual({ ...expense, day: "2026-11-28" });
		const svc = at(me, "2026-12-08");
		// 1 365 were expected
		await svc.sayBalance({ cents: 120_000 });
		const m = await svc.month();
		assert.equal(m.notWrittenCents, 16_500);
		assert.equal(m.flow.outCents, 3_500 + 16_500);
		assert.equal((await svc.transactions({})).totalCount, 1);
	});

	test("the pay came, or it did not: one answer, one line at the most", async () => {
		for (const came of [true, false]) {
			const me = await maya(`came-${came}`);
			await at(me, TODAY).today();
			// paid on the 27th, a Sunday, and the 25th is a holiday: Thursday the 24th
			const svc = at(me, "2026-12-29");
			const ask = (await svc.today()).nudges.find((n) => n.rule === "P0");
			const said = ask?.actions[came ? 0 : 1]?.mutation;
			assert.ok(said?.type === "pay_came" && said.came === came);
			assert.deepEqual([said.day, said.amountCents], ["2026-12-24", 215_000]);
			if (came)
				await svc.recordManual({
					kind: "income",
					day: said.day,
					amountCents: said.amountCents,
					label: "Pay",
					envelope: null,
					note: null,
				});
			else await svc.updateSettings({ payday: { settledDay: "2026-12-29" } });
			const after = await svc.today();
			assert.ok(!after.nudges.some((n) => n.rule === "P0"));
			assert.equal(
				(await svc.settings()).payday.settledDay ?? null,
				came ? null : "2026-12-29",
			);
		}
	});

	test("money put aside is not spent, and cash leaves the account once", async () => {
		const svc = serviceOf(await maya("aside"));
		const left = async () => (await svc.today()).safeToSpend.periodCents;
		const write = (label: string, amountCents: number, more = {}) =>
			svc.recordManual({
				...expense,
				label,
				amountCents,
				envelope: null,
				...more,
			});
		const saved = await write("To my savings", 10_000);
		// 100 of the 330 to set aside went where they had to go
		assert.equal(await left(), 55_000);
		assert.equal((await svc.month()).flow.outCents, 0);
		assert.equal((await svc.month()).flow.setAsideCents, 10_000);
		await svc.removeLines({ ids: [saved.id] });

		await write("Cash", 20_000, { category: "CASH" });
		assert.equal(await left(), 35_000);
		const lunch = await write("Lunch", 3_000, {
			envelope: "going_out",
			fromCash: true,
		});
		assert.equal(await left(), 35_000);
		assert.equal((await svc.month()).flow.outCents, 20_000);
		// corrected, it is still paid with cash
		await svc.editLine({ txId: lunch.id, amountCents: 4_000 });
		assert.equal(await left(), 35_000);
	});

	test("what they live on makes a plan, in the app too", async () => {
		const svc = serviceOf(await maya("lives", { balance: 3_000 }));
		await svc.updateSettings({
			payday: { rule: "last_business_day", rhythm: { every: "none" } },
		});
		await svc.updatePlan({
			fromMonth: (await svc.today()).month,
			livingCents: 100_000,
			lines: [{ envelope: "housing", amountCents: 40_000 }],
			reason: "What a month costs",
		});
		const s = await svc.snapshot();
		const sum = async () => {
			const p = engine.planFor(
				await svc.snapshot(),
				engine.monthOf(s, TODAY).month,
			);
			return [
				p.lines.reduce((t, l) => t + l.amountCents, 0),
				p.expectedNetCents,
			];
		};
		assert.deepEqual(await sum(), [100_000, 0]);
		assert.ok((await svc.today()).lastsUntil);
		// said again, the whole of it is shared out again
		await svc.updatePlan({
			fromMonth: (await svc.today()).month,
			livingCents: 120_000,
			reason: "It costs more",
		});
		assert.deepEqual(await sum(), [120_000, 0]);
	});

	test("with a bank the bank says it", async () => {
		const me = await maya("bank-says");
		process.env.BANK_PROVIDER = "mock";
		await assert.rejects(
			serviceOf(me).sayBalance({ cents: 1_000 }),
			/Your bank is connected/,
		);
	});
});

describe("from the demo, and to a bank", () => {
	test("a copy that had the demo: its rows go, what they wrote stays", async () => {
		const me = await maya("had");
		process.env.BANK_PROVIDER = "mock";
		const demo = serviceOf(me);
		assert.equal((await demo.today()).isDemo, true);
		await demo.recordManual(expense);
		await demo.setGoal({
			kind: "purchase",
			name: "A bike",
			targetCents: 40_000,
		});
		assert.ok((await count(finTransactions, me.owner)) > 100);

		delete process.env.BANK_PROVIDER;
		const svc = serviceOf(me);
		const t = await svc.today();
		assert.equal(t.source, "written");
		assert.equal(await hasDemoData(me), false);
		const { items } = await svc.transactions({});
		assert.deepEqual(
			items.map((x) => x.description),
			["Boulangerie Petit"],
		);
		assert.ok((await svc.goals()).goals.some((g) => g.goal.name === "A bike"));
		assert.equal((await svc.settings()).writtenSince, TODAY);
	});

	test("the pay said right after the demo, before the app is opened again", async () => {
		const { monthlyPay: _, ...rest } = MAYA;
		for (const opened of [false, true]) {
			process.env.BANK_PROVIDER = "mock";
			const me = await maya(`left-${opened}`, { ...rest, housing: null });
			await serviceOf(me).today();
			delete process.env.BANK_PROVIDER;
			if (opened) await serviceOf(me).today();
			const said = {
				...me,
				answers: { ...MAYA, monthlyPay: 1_500, housing: 600 },
			};
			await answersChanged(said, { monthlyPay: null, housing: null });
			const s = await serviceOf(said).snapshot();
			const plan = engine.planFor(s, engine.monthOf(s, TODAY).month);
			assert.equal(plan.expectedNetCents, 150_000);
			// 15 % of 1 500 is 225, to the ten above
			assert.equal(
				plan.lines.find((l) => l.envelope === "groceries")?.amountCents,
				23_000,
			);
			// 1 500 - 600 - 90 - 60 - 230 - 120 - 80 - 80 - 60 - 20
			assert.equal(plan.savingsTargetCents, 16_000);
		}
	});

	test("keys of a bank without a connection yet: still nothing invented", async () => {
		const me = await maya("planned");
		process.env.BANK_PROVIDER = "enablebanking";
		assert.equal((await serviceOf(me).today()).source, "written");
	});

	test("a pay written in round figures and sent by the bank is one pay, and proposed as a pair", async () => {
		const me = await maya("round");
		const svc = serviceOf(me);
		await svc.recordManual({
			kind: "income",
			day: "2026-11-27",
			amountCents: 215_000,
			label: "Pay",
			envelope: null,
			note: null,
		});
		process.env.BANK_PROVIDER = "enablebanking";
		const provider = new FakeEnableBanking(me, {
			lines: [
				line({
					id: "p",
					bookingDate: "2026-11-27",
					amountCents: 214_317,
					description: "VIR HOPITAL SALAIRE",
					merchant: "Hopital Salaire",
					currency: "EUR",
				}),
			],
		});
		await completeBankConnection(
			me,
			{ code: "x", now, provider },
			{ engine, send: async () => 0 },
		);
		const s = await svc.snapshot();
		assert.deepEqual(
			writtenTwice(s).map((p) => p.written.description),
			["Pay"],
		);
		assert.equal((await svc.month()).flow.inCents, 214_317);
	});

	test("a bank arrives: the first sync is a first one, a payment written before is shown twice, not counted out", async () => {
		const me = await maya("arrives");
		const before = serviceOf(me);
		const e = await before.recordManual({ ...expense, day: "2026-11-27" });
		await before.recordManual({ ...expense, amountCents: 1_200 });
		process.env.BANK_PROVIDER = "enablebanking";
		const sent = (
			id: string,
			bookingDate: string,
			amountCents: number,
			description: string,
		) => line({ id, bookingDate, amountCents, description, currency: "EUR" });
		const provider = new FakeEnableBanking(me, {
			lines: [
				sent("b1", "2026-11-28", -3_500, "CB PETIT LYON"),
				sent("b2", "2026-11-20", -9_900, "CB AUTRE"),
			],
		});
		const r = await completeBankConnection(
			me,
			{ code: "x", now, provider },
			{ engine, send: async () => 0 },
		);
		assert.ok(r.ok && r.firstRun);
		const svc = serviceOf(me);
		const s = await svc.snapshot();
		assert.equal(s.provider, "enablebanking");
		const pairs = writtenTwice(s);
		assert.deepEqual(
			pairs.map((p) => p.written.id),
			[e.id],
		);
		assert.ok(engine.nudges(s).some((n) => n.rule === "B1"));
		await svc.removeLines({ ids: pairs.map((p) => p.written.id) });
		assert.deepEqual(writtenTwice(await svc.snapshot()), []);
		// the other one, which the bank does not have, stays
		assert.equal((await svc.transactions({ q: "Boulangerie" })).totalCount, 1);
		const bank = s.transactions.find((t) => t.accountId === "eb_main");
		await assert.rejects(
			svc.removeLines({ ids: [bank?.id ?? ""] }),
			/comes from the bank/,
		);
	});
});

test("every tool that gives a figure says that only what was written counts", async () => {
	const c = await connectTools(server, "alex");
	try {
		const early = await c.call("can_i_afford", { amount: 20 });
		assert.equal(early.error, true);
		await c.call("update_plan", {
			expected_net_pay: 2_000,
			reason: "The new job",
		});
		const said = await c.call("say_balance", {
			balance: 900,
			still_to_leave: 200,
		});
		assert.equal(said.error, false, said.out[0]);
		for (const [tool, args] of [
			["get_overview", {}],
			["can_i_afford", { amount: 20 }],
			["get_month", {}],
			["get_goals", {}],
			["get_trends", {}],
			["search_transactions", {}],
			["record_manual", { kind: "expense", amount: 4, label: "Coffee" }],
		] as const) {
			const r = await c.call(tool, args);
			assert.equal(r.error, false, `${tool}: ${r.out[0]}`);
			assert.match(r.out[0] ?? "", /only what they told and wrote/, tool);
			assert.doesNotMatch(r.out[0] ?? "", /demo/i, tool);
		}
	} finally {
		await c.close();
	}
});
