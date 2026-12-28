// Without a bank, what the assistant hears of the balance: asked for when it is not known, said again when it is old,
// and what no line says is told as such. People are invented.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Snapshot } from "#/finance/contract";
import { engine } from "#/finance/engine";
import { ANSWERS, line, sp, told } from "#/finance/engine/test-kit";

import { connect } from "./test-kit";
import { createFakeService } from "./tools/fake-service";

async function ask(s: Snapshot, tool: string, args = {}) {
	const c = await connect(createFakeService({ snapshot: s, engine }));
	const r = await c.call(tool, args);
	await c.close();
	return {
		error: r.error,
		text: sp(r.out[0] as string),
		json: JSON.parse(r.out[1] ?? "{}"),
	};
}

const { balance: _, ...NO_BALANCE } = ANSWERS;

test("no balance: the overview asks for it and gives no figure", async () => {
	const s = told("2026-12-12", { answers: NO_BALANCE });
	const { text, json } = await ask(s, "get_overview");
	assert.match(text, /say_balance/);
	assert.doesNotMatch(text, /Safe to spend|a day until|\d €/);
	assert.equal(json.needs_balance, true);
	assert.equal(json.safe_to_spend ?? null, null);
});

test("a week without a word: an estimate, and the balance is asked for", async () => {
	const lines = [line("2026-11-28", -4_000, "GROCERIES")];
	const s = told("2026-12-12", { since: "2026-11-27", lines });
	const { text, json } = await ask(s, "get_overview");
	assert.match(text, /estimate/);
	assert.match(text, /say_balance/);
	assert.equal(json.estimate, true);
	assert.equal(json.last_word, "2026-11-28");
});

test("what no line says: the month tells it, as a figure", async () => {
	const s = told("2026-12-12", { since: "2026-11-27" });
	const [first] = s.settings.balances ?? [];
	assert.ok(first);
	s.settings.balances = [
		first,
		{ cents: 120_000, day: s.today, at: s.now, toLeaveCents: 90_000 },
	];
	const { text, json } = await ask(s, "get_month");
	assert.match(text, /300 € of the money spent is in no line/);
	assert.equal(json.flow.not_written_down, 300);
	assert.equal(json.flow.spent, 300);
});

test("no pay to come: until when it lasts, and over the plan they choose", async () => {
	const s = told("2026-12-01", {
		answers: { payEvery: "none", liveOn: 1_000, housing: 500, balance: 6_000 },
	});
	const { text, json } = await ask(s, "get_overview");
	assert.match(text, /No pay is expected: what is there lasts until about/);
	assert.match(json.lasts_until, /^2027-0[56]/);
	const over = await ask(s, "can_i_afford", { amount: 900 });
	assert.equal(over.json.verdict, "choice");
	assert.match(over.text, /would last until .+ instead of .+They choose/);
});

test("say_balance is there without a bank only", async () => {
	const names = async (s: Snapshot) => {
		const c = await connect(createFakeService({ snapshot: s, engine }));
		const { tools } = await c.client.listTools();
		await c.close();
		return tools.map((t) => t.name);
	};
	const s = told("2026-12-12");
	assert.ok((await names(s)).includes("say_balance"));
	const bank: Snapshot = { ...s, provider: "enablebanking" };
	assert.ok(!(await names(bank)).includes("say_balance"));
});

test("a balance needs nothing else: the answer says which charges are counted", async () => {
	// 780 for a home and 190 for a loan, no line of them
	const s = told("2026-12-12", {
		answers: { ...ANSWERS, stillToLeave: undefined, loanMonthly: 190 },
	});
	const said = await ask(s, "say_balance", { balance: 1_500 });
	assert.equal(said.error, false);
	assert.match(
		said.text,
		/still to leave it before the next pay: 970 €\. From what you told and wrote: your home and your loan\./,
	);
	assert.equal(said.json.still_to_leave, 970);
	for (const still_to_leave of [0, 300, null])
		assert.equal(
			(await ask(s, "say_balance", { balance: 800, still_to_leave })).error,
			false,
		);
	const day = await ask(s, "say_balance", { home_day: 3 });
	assert.equal(day.error, false);
});

test("a pay day: the overview says to ask if the pay is in the balance, and that nobody said", async () => {
	const s = told("2026-11-27");
	const { text, json } = await ask(s, "get_overview");
	assert.match(text, /taken as in it, the lower figure\. Ask them/);
	assert.equal(json.ask_if_pay_in_it, "2026-11-27");
	assert.equal(json.still_to_leave, 900);
	const nudge = json.nudges.find(
		(n: { answer_with?: object }) => n.answer_with !== undefined,
	);
	assert.match(JSON.stringify(nudge?.answer_with), /pay_in_it/);
	const later = await ask(told("2026-12-12"), "get_overview");
	assert.equal(later.json.ask_if_pay_in_it, null);
});

test("an account below zero is said so, never as 0 a day", async () => {
	const s = told("2026-12-12", { answers: { ...ANSWERS, balance: -40 } });
	const { text } = await ask(s, "get_overview");
	assert.match(text, /The account is 40 € below zero: 940 € short/);
	assert.doesNotMatch(text, /a day until/);
});
