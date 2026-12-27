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
	mealVouchers: 0,
	interestFree: false,
	zakat: false,
};
const FRENCH = { currency: "EUR", locale: "fr-FR", country: "FR" };

const maya = (owner: string, answers: Record<string, unknown> = MAYA) =>
	person(owner, answers, FRENCH);
const serviceOf = (me: Me) =>
	createFinanceService(me, { engine, now, cacheMs: 0 });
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
		assert.ok(t.safeToSpend.perDayCents > 0);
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

	test("the pay is not told: no figure, and no verdict", async () => {
		const { monthlyPay: _pay, ...rest } = MAYA;
		const svc = serviceOf(await maya("nopay", rest));
		const t = await svc.today();
		assert.equal(t.needsPay, true);
		assert.deepEqual(t.safeToSpend.breakdown, []);
		await assert.rejects(
			svc.canIAfford({ amountCents: 1_500 }),
			/pay is not known/,
		);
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
		// the next export starts before the last one ended, and Claude read a name otherwise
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
		assert.equal((await svc.today()).needsPay, false);
		assert.equal((await svc.plans()).at(-1)?.expectedNetCents, 215_000);
		await assert.rejects(
			svc.importLines({
				lines: [{ day: "2026-12-11", amountCents: -100, label: "x" }],
			}),
			/still to come/,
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

	test("keys of a bank without a connection yet: still nothing invented", async () => {
		const me = await maya("planned");
		process.env.BANK_PROVIDER = "enablebanking";
		assert.equal((await serviceOf(me).today()).source, "written");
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
		await c.call("update_plan", {
			expected_net_pay: 2_000,
			reason: "The new job",
		});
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
