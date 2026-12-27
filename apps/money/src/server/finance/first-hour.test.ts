// The first hour of somebody who knows what is on their account and not the day of their pay, through the real
// service and the tools their assistant has. An invented nurse of Lyon, on 30 December.

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { connectToolList } from "@lifewright/app/testing";

import { shownFor } from "#/finance/contract";
import { engine } from "#/finance/engine";
import { sp } from "#/finance/engine/test-kit";
import { server } from "#/server/app.server";
import { toolsWith } from "#/server/mcp/tools";
import { kitOf } from "#/server/mcp/tools/present";

import { createFinanceService } from "./core.server";
import { styleOf } from "./me";
import { person } from "./test-kit";

delete process.env.BANK_PROVIDER;
after(server.closeDb);

const NADIA = {
	payEvery: "month",
	monthlyPay: 2_050,
	payDay: null,
	balance: 1_812,
	payInIt: true,
	housing: 640,
	homeDay: 5,
	loanMonthly: 190,
};
const FRENCH = { currency: "EUR", locale: "fr-FR", country: "FR" };

async function nadia(owner: string, answers: object = {}) {
	const me = await person(owner, { ...NADIA, ...answers }, FRENCH);
	const on = (day: string) => {
		const word = () =>
			svc.recordManual({
				kind: "expense",
				day,
				amountCents: 500,
				label: "Boulangerie",
				envelope: "groceries",
				note: null,
			});
		const svc = createFinanceService(me, {
			engine,
			now: () => new Date(`${day}T17:00:00Z`),
			cacheMs: 0,
		});
		const left = async () => (await svc.today()).safeToSpend.periodCents;
		const ask = async (tool: string, args = {}) => {
			const c = await connectToolList(
				toolsWith(
					kitOf({
						svc,
						shown: { ...shownFor(await svc.settings()), written: true },
						app: "Headroom",
						today: day,
						style: styleOf(me),
						source: "written",
					}),
				),
			);
			const r = await c.call(tool, args);
			await c.close();
			assert.equal(r.error, false, r.out[0]);
			return { text: sp(r.out[0] ?? ""), json: JSON.parse(r.out[1] ?? "{}") };
		};
		const nudge = async (rule: string) =>
			(await svc.today()).nudges.find((n) => n.rule === rule);
		return { svc, left, ask, nudge, word };
	};
	await on("2026-12-30").svc.today();
	return on;
}
/** A line of a file, that nobody sorted. */
const loan = (day: string, label = "PRLV SEPA DIAC 0042") => ({
	day,
	amountCents: -19_000,
	label,
});

describe("the first figure", () => {
	test("is the balance, less the home and the loan they told, and says so", async () => {
		const on = await nadia("nadia-first");
		const { ask, left } = on("2026-12-30");
		assert.equal(await left(), 98_200);
		const { text, json } = await ask("get_overview");
		assert.match(text, /until about Fri 29 Jan 2027 \(31 days/);
		assert.match(
			text,
			/From what you told and wrote: your home and your loan\./,
		);
		assert.equal(json.month_ends, undefined);
		assert.equal(json.lasts_to, "2027-01-29");
		assert.equal(json.next_payday, null);
		assert.deepEqual(
			json.next_7_days.map((u: { date: string; amount: number }) => [
				u.date,
				u.amount,
			]),
			[["2027-01-05", 640]],
		);
	});

	test("nothing told of the home nor of a loan: the balance, whole", async () => {
		const on = await nadia("nadia-bare", {
			housing: 0,
			homeDay: null,
			loanMonthly: 0,
		});
		assert.equal(await on("2026-12-30").left(), 181_200);
	});
});

describe("the pay of the day they say what is there", () => {
	test("written after, it counts by their answer alone, and is asked about while it is not known", async () => {
		for (const [payIn, more] of [
			[true, 0],
			[false, 205_000],
		] as const) {
			const on = await nadia(`nadia-in-${payIn}`, { payInIt: null });
			const { svc, ask, left, nudge } = on("2026-12-30");
			const before = await left();
			assert.equal(await nudge("P4"), undefined);
			const { text } = await ask("record_manual", {
				kind: "income",
				amount: 2_050,
				label: "Paie",
			});
			assert.match(text, /ask if this money was in it, then say_balance/);
			assert.ok(await nudge("P4"));
			// until they say, the lower figure
			assert.equal(await left(), before);
			await svc.sayBalance({ payIn });
			assert.equal((await svc.today()).balance?.thereCents, 181_200 + more);
			assert.equal(await nudge("P4"), undefined);
		}
	});
});

describe("the payment of the loan, written", () => {
	test("a line of that amount under a name nobody knows is asked once, and never taken off twice", async () => {
		const on = await nadia("nadia-loan");
		const { svc, ask, left, nudge } = on("2027-01-10");
		await svc.recordManual({
			kind: "expense",
			day: "2027-01-05",
			amountCents: 64_000,
			label: "Loyer",
			envelope: "housing",
			note: null,
		});
		const before = await left();
		await svc.importLines({ lines: [loan("2027-01-10")] });
		assert.equal(await left(), before, "it was already kept");
		const { json } = await ask("get_overview");
		const q = json.nudges.find((n: { rule: string }) => n.rule === "P7");
		assert.equal(q.answer_with.tool, "categorize");
		await ask("categorize", {
			transaction_id: q.answer_with.transaction_id,
			repays_loan: true,
		});
		assert.equal(await nudge("P7"), undefined);
		assert.equal(await left(), before);

		// the next one is known by who was paid, another amount too
		const later = on("2027-02-11");
		await later.svc.importLines({
			lines: [{ ...loan("2027-02-10"), amountCents: -18_550 }],
		});
		const [line] = (await later.svc.transactions({ q: "DIAC" })).items;
		assert.equal(line?.isDebtRepayment, true);
		assert.equal(await later.nudge("P7"), undefined);
	});

	test("written as money to a parent, it is asked too", async () => {
		const on = await nadia("nadia-parent");
		const { ask, left, word, nudge } = on("2027-01-10");
		await word();
		const before = await left();
		await ask("record_manual", {
			kind: "expense",
			amount: 190,
			label: "Transfer to Dad",
			envelope: "family_travel",
		});
		assert.ok(await nudge("P7"));
		assert.equal(await left(), before);
	});

	test("said by hand, with no name for it yet", async () => {
		const on = await nadia("nadia-says");
		const { ask, left, word } = on("2027-01-10");
		await word();
		const before = await left();
		const { text } = await ask("record_manual", {
			kind: "debt_repayment",
			amount: 190,
			label: "Loan",
		});
		assert.doesNotMatch(text, /fully repaid|outside the bank/);
		assert.equal(await left(), before);
	});
});

test("did it leave: the answer the assistant is given is the one the app understands", async () => {
	for (const left of [true, false]) {
		const on = await nadia(`nadia-left-${left}`);
		const day = on("2027-01-10");
		await day.word();
		const before = await day.left();
		const { json } = await day.ask("get_overview");
		const q = json.nudges.find((n: { rule: string }) => n.rule === "P6");
		assert.match(q.title, /Did your rent of Tue 5 Jan leave\?/);
		const { tool, ...args } = left
			? q.answer_with.if_it_left
			: q.answer_with.if_not;
		await day.ask(
			tool,
			left ? { ...args, date: "2027-01-05", amount: 640 } : args,
		);
		assert.equal(await day.nudge("P6"), undefined);
		assert.equal(await day.left(), before + (left ? 0 : 64_000));
	}
});

test("nothing more leaves, they say: the rent of the 5th is kept, until they say that it has left", async () => {
	const on = await nadia("nadia-nothing-more");
	const day = on("2026-12-30");
	const { text, json } = await day.ask("say_balance", {
		balance: 1_812,
		still_to_leave: 0,
	});
	assert.match(text, /Your home of Tue 5 Jan 2027 is kept: 640 €\./);
	assert.match(text, /already_left/);
	assert.equal(json.in_all, 1_172);
	const [kept] = json.kept;
	assert.equal((await day.ask("get_overview")).json.kept[0].charge, "home");
	const gone = await day.ask("say_balance", {
		already_left: { charge: kept.charge, day: kept.day },
	});
	assert.equal(gone.json.in_all, 1_812);
	assert.equal(gone.json.kept, undefined);
	// the balance of the next day knows it still
	const next = on("2026-12-31");
	const { json: then } = await next.ask("say_balance", { balance: 1_800 });
	assert.equal(then.in_all, 1_800);
});
