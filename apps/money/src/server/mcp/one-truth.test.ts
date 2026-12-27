// One month, one truth: what Today, Month, "Can I afford it?" and the tools say of the same money never
// contradicts. Each pair below is a sentence somebody read next to its opposite, or could have.
//
//   1. "In rhythm", "On pace"             and Month's total over its plan, in red
//   2. "In rhythm", "On pace"             and a month that is short
//   3. "Yes, it fits in <envelope>"       and that envelope ending below zero
//   4. "Yes"                              and safe to spend below zero once paid, not said
//   5. "Nothing goes over the plan"       and a month that is short, not said
//   6. "Spent this month" on Today        and the total of Month (without a bank)
//   7. what is left on Today              and what the tools say is left
//   8. the day the month ends on Today    and on Month
//   9. a figure of last month's review    and "this month"

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Snapshot, TxRow } from "#/finance/contract";
import { ENVELOPES } from "#/finance/contract";
import { engine } from "#/finance/engine";
import { addMonths } from "#/finance/engine/dates";
import { mockSnapshot } from "#/finance/engine/fixture";
import { ANSWERS, DATES, line, sp, told } from "#/finance/engine/test-kit";

import { connect } from "./test-kit";
import { createFakeService } from "./tools/fake-service";

async function coherent(s: Snapshot, at: string) {
	const today = engine.today(s);
	const month = engine.month(s);
	const sts = today.safeToSpend;
	const planned = month.envelopes.reduce((t, e) => t + e.planCents, 0);
	const spent = month.envelopes.reduce((t, e) => t + e.spentCents, 0);
	const over = Math.max(0, spent - planned);
	const short = Boolean(sts.short);
	const c = await connect(createFakeService({ snapshot: s, engine }));
	const say = async (tool: string, args = {}) => {
		const r = await c.call(tool, args);
		assert.ok(!r.error, `${at} ${tool}: ${r.out[0]}`);
		return {
			text: sp(r.out[0] as string),
			json: JSON.parse(r.out[1] as string),
		};
	};

	assert.equal(sts.overPlanCents, over, `${at}: the same total`);
	const calm = over === 0 && sts.periodCents >= 0;
	if (!calm) {
		assert.notEqual(sts.status, "good", `${at}: 1, 2`);
		assert.ok(
			!engine.nudges(s).some((n) => n.rule === "R1"),
			`${at}: a nudge says on pace`,
		);
	}
	const overview = await say("get_overview");
	assert.equal(
		/On pace/.test(overview.text),
		calm && sts.status === "good",
		at,
	);
	if (over && sts.periodCents >= 0)
		assert.match(overview.text, /over its plan/, `${at}: 1`);
	assert.equal(
		Math.round(
			(overview.json.safe_to_spend.until_month_ends ??
				overview.json.safe_to_spend.in_all) * 100,
		),
		sts.periodCents,
		`${at}: 7`,
	);

	const m = await say("get_month");
	assert.equal(month.short, short, `${at}: 5`);
	if (short)
		assert.match(m.text, /The month is short all the same/, `${at}: 5`);
	if (!month.byPay) {
		// "the month ends on Thu Dec 31", "until the month ends, today included, on Thu Dec 31"
		const ends = /the month ends,? ?(?:today included,)? on ([^,(:)]+)/;
		assert.match(m.text, ends, at);
		// without a bank the end of the month brings no money: only the Month screen speaks of it
		if (today.source === "written")
			assert.match(overview.text, /a day until (payday on|about) /, `${at}: 8`);
		else
			assert.equal(
				ends.exec(m.text)?.[1]?.trim(),
				ends.exec(overview.text)?.[1]?.trim(),
				`${at}: 8`,
			);
	}
	const last = engine.review(s, addMonths(month.month, -1));
	assert.doesNotMatch(last.verdict.sentence, /this month/, `${at}: 9`);
	if (today.source === "written") {
		const star = today.stars.find((x) => x.id === "spent_written");
		assert.equal(star?.valueCents, spent, `${at}: 6`);
	}

	for (const { id } of ENVELOPES.filter((e) => e.kind !== "watch")) {
		const e = month.envelopes.find((x) => x.envelope === id);
		if (!e) continue;
		const holds = e.kind === "provision" ? e.availableCents : e.planCents;
		const room = Math.max(0, holds - e.spentCents);
		for (const cents of [1_000, room, room + 100, 60_000]) {
			if (cents <= 0) continue;
			const a = engine.canIAfford(s, { amountCents: cents, envelope: id });
			const why = `${at}, ${cents / 100} of ${id}: ${a.verdict}`;
			const after = (kind: string) =>
				a.effects.find((x) => x.kind === kind)?.afterCents ?? 0;
			if (a.verdict !== "yes" && a.verdict !== "yes_from_envelope") continue;
			if (a.waitUntil) continue;
			const words = (
				await say("can_i_afford", { amount: cents / 100, envelope: id })
			).text;
			if (/fits in/.test(words)) assert.ok(after("envelope") >= 0, `${why}: 3`);
			if (a.verdict === "yes" && after("envelope") < 0) {
				assert.equal(a.overEnvelopeCents, -after("envelope"), `${why}: 3`);
				assert.match(words, /over its plan/, `${why}: 3`);
			}
			if (after("safe_to_spend") < 0)
				assert.ok(a.shortfall && /short/.test(words), `${why}: 4`);
		}
	}
	await c.close();
	return { over, short, sts };
}

// told 2 150 on the 27th, home 780: 820 a month for the home, 130 of bills... 1 820 planned, 330 aside
const DAY = "2026-12-12";
const rent = line("2026-12-01", -78_000, "HOUSING");
const at = (lines: TxRow[]) =>
	told(DAY, { since: "2026-11-27", lines: [rent, ...lines] });
/** The same month seen by a bank, with this much on the account. */
const banked = (s: Snapshot, cents: number): Snapshot => ({
	...s,
	provider: "enablebanking",
	accounts: [
		{
			id: "main",
			provider: "enablebanking",
			name: "Main",
			iban: null,
			currency: s.style.currency,
			type: "current",
			role: "main",
			balanceCents: cents,
			availableCents: cents,
		},
	],
	transactions: [
		line("2026-11-27", 215_000, "INCOME", "Salary Harbour Ltd"),
		...s.transactions,
	].map((t, i) => ({ ...t, id: `eb-${i}`, accountId: "main" })),
});

describe("Today, Month, the verdict and the tools agree", () => {
	// 780 of rent, 1 150 of shopping: 1 930 of the 1 820 planned
	const OVER = [line("2026-12-08", -115_000, "SHOPPING")];
	const UNDER = [line("2026-12-08", -4_000, "GROCERIES")];

	test("a month over its plan", async () => {
		const written = await coherent(at(OVER), "over, no bank");
		assert.equal(written.over, 11_000);
		assert.equal(written.short, true);
		// money beyond the plan is there: the figure is above zero, and the month is over all the same
		const rich = [
			...OVER,
			line("2026-12-09", 200_000, "INCOME", "Sold my car"),
		];
		const extra = await coherent(at(rich), "over, more came in");
		assert.equal(extra.over, 11_000);
		assert.equal(extra.short, false);
		assert.equal(extra.sts.status, "watch");
		const bank = await coherent(banked(at(OVER), 400_000), "over, bank");
		assert.equal(bank.over, 11_000);
		assert.equal(bank.short, false);
		assert.equal(bank.sts.status, "watch");
	});

	test("a month under its plan", async () => {
		const written = await coherent(
			told(DAY, {
				since: "2026-11-27",
				answers: { ...ANSWERS, balance: 2_100 },
				lines: [rent, ...UNDER],
			}),
			"under, no bank",
		);
		assert.deepEqual([written.over, written.short], [0, false]);
		assert.equal(written.sts.status, "good");
		await coherent(banked(at(UNDER), 133_000), "under, bank");
		// under the plan and short: what was on the account does not cover what must leave it
		const less = await coherent(
			told(DAY, {
				since: "2026-11-27",
				answers: { ...ANSWERS, balance: 850 },
				lines: [rent, ...UNDER],
			}),
			"under and short",
		);
		assert.deepEqual([less.over, less.short], [0, true]);
	});

	test("a month nothing was written in", async () => {
		await coherent(told(DAY), "nothing written");
		await coherent(told("2026-11-28"), "the first day");
	});

	test("a pay every two weeks, or one whose day is not told", async () => {
		for (const more of [
			{ payDay: null },
			{ payEvery: "two_weeks", eachPay: 990, lastPay: "2026-12-03" },
		])
			for (const lines of [UNDER, OVER])
				await coherent(
					told(DAY, {
						since: "2026-11-01",
						answers: { ...ANSWERS, ...more },
						lines,
					}),
					JSON.stringify(more),
				);
	});

	test("the demo, on many days", async () => {
		for (const d of DATES)
			await coherent(mockSnapshot(new Date(`${d.slice(0, 10)}T10:00:00Z`)), d);
	});
});
