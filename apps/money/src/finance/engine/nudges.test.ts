// Nudges: pace (R2, R3, R4), envelopes (C1, C2), savings (E6) and wins (W2, W3), their links and the bank
// text they quote.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MOCK_ACCOUNT_IDS } from "#/bank/mock";

import type { TxRow } from "../contract";
import { noDonorReason } from "./budget";
import { ctxOf } from "./context";
import { alexPlans, mockSnapshot } from "./fixture";
import { engine } from "./index";
import { moveContext } from "./safe-to-spend";
import { shortfallPlan } from "./shortfall";
import { at, DATES, days, sp } from "./test-kit";
import { textsFor } from "./text";

const say = textsFor({ locale: "en-GB", currency: "GBP" });

function tx(base: TxRow, patch: Partial<TxRow>): TxRow {
	return {
		...base,
		id: `test-${Math.random().toString(36).slice(2)}`,
		...patch,
	};
}

describe("R3 offers the family pot first, and the savings option says what it delays", () => {
	it("15 Sep", () => {
		const r3 = engine.nudges(at("2026-09-15")).find((n) => n.rule === "R3");
		assert.ok(r3);
		const pot = r3.message.indexOf("from the Family, travel & gifts envelope");
		const savings = r3.message.indexOf("less to savings");
		assert.ok(pot > 0 && savings > pot, r3.message);
		assert.match(
			r3.message,
			/less to savings this month \([^)]*\), which delays the emergency fund/,
		);
		const plan = shortfallPlan(ctxOf(at("2026-09-15")));
		assert.equal(plan.named[0]?.id, "family_travel");
		assert.deepEqual(plan.expected, { family_travel: plan.missing });
	});
});

describe("R2 far below pace does not promise a quick catch up", () => {
	it("6 Sep, £7 a day against £18: the gap in pounds, no 'grocery run'", () => {
		const r2 = engine.nudges(at("2026-09-06")).find((n) => n.rule === "R2");
		assert.ok(r2);
		assert.ok(!/grocery run|calm week/.test(r2.message), r2.message);
		assert.match(
			r2.message,
			/That is £\d+ less than the plan leaves for the \d+ days to payday: quiet days will not bring it back/,
		);
	});
});

describe("R4 on a big spend", () => {
	it("R4 covers from Unexpected with a budget move, not a HEALTH category", () => {
		const base = at("2027-03-10");
		const main = base.transactions.find(
			(t) => t.accountId === MOCK_ACCOUNT_IDS.main,
		) as TxRow;
		const laptop = tx(main, {
			amountCents: -18_900,
			category: "SHOPPING",
			envelope: "personal",
			description: "CORNER ELECTRONICS",
			counterparty: null,
			merchant: "Corner Electronics",
			mcc: "5732",
			internalTransfer: false,
			exceptional: false,
			bookingDate: "2027-03-09",
		});
		const s = { ...base, transactions: [laptop, ...base.transactions] };
		const r4 = engine.nudges(s).find((n) => n.rule === "R4");
		assert.ok(r4);
		assert.deepEqual(r4.untrusted, ["Corner Electronics"]);
		assert.ok(!r4.actions.some((a) => a.mutation?.type === "categorize"));
		// never more than Unexpected has left (the server refuses a larger move). The
		// purchase took Personal over and Unexpected already covers that overrun, so R4 points to the
		// envelope's cover instead of offering the same money a second time
		const unexpected = engine
			.month(s)
			.envelopes.find((e) => e.envelope === "unexpected");
		const room = Math.max(0, unexpected?.leftCents ?? 0);
		assert.ok(room > 0);
		assert.ok(!r4.actions.some((a) => a.mutation?.type === "move_budget"));
		assert.match(r4.message, /Unexpected can cover .* this purchase included/);
		assert.ok(r4.actions.some((a) => a.href?.startsWith("/month")));
	});
});

describe("C1 never asks to move money from another envelope when none has anything free", () => {
	it("24 Jan 2027: Personal waits for payday, Unexpected's free money already covers Eating out", () => {
		const c1 = engine
			.nudges(at("2027-01-24"))
			.filter((n) => n.rule === "C1")
			.map((n) => sp(n.message));
		const personal = c1.find((m) => m.startsWith("Park non urgent purchases"));
		assert.ok(personal);
		// not "nothing free" while the other C1 moves Unexpected's money to Eating out
		assert.match(
			personal,
			/until payday \(\d+ days\): Unexpected & health's £35\.27 goes to Eating out & fun first, the bigger overrun\./,
		);
		assert.ok(
			c1.some((m) => /move £35\.27 from Unexpected & health/.test(m)),
			c1.join("\n"),
		);
		assert.doesNotMatch(personal, /from another envelope/);
	});
	it("Dec 2026 to Feb 2027: no C1 says 'from another envelope', and a month not short never gets the short month's rule", () => {
		for (const d of days("2026-12-01", "2027-02-28", 2)) {
			const s = at(d);
			const short = moveContext(ctxOf(s)).short === true;
			for (const n of engine.nudges(s).filter((x) => x.rule === "C1")) {
				assert.doesNotMatch(
					n.message,
					/from another envelope/,
					`${d} ${n.message}`,
				);
				if (!short)
					assert.doesNotMatch(n.message, /month is short/, `${d} ${n.message}`);
			}
		}
	});
	it("noDonorReason: the short month's sentence only while short with a held pot that has money free", () => {
		const free = new Map([
			["unexpected", 5_000],
			["personal", 0],
		] as const);
		assert.equal(
			noDonorReason(say, "going_out", {}, { free: new Map(free) }),
			"Unexpected & health and Personal & shopping have nothing free this month",
		);
		assert.match(
			noDonorReason(say, "going_out", { short: true }, { free: new Map(free) }),
			/while the month is short/,
		);
		assert.equal(
			noDonorReason(say, "going_out", { short: true }, { free: new Map() }),
			"Unexpected & health and Personal & shopping have nothing free this month",
		);
	});
	it("C1 on an envelope over with no donor says until payday, not a weekday", () => {
		const c1 = engine
			.nudges(at("2026-11-20"))
			.find((n) => n.key === "C1:personal:2026-11");
		assert.ok(c1);
		assert.match(
			c1.message,
			/^Park non urgent purchases until payday \(\d+ days\): the month is short\.$/,
		);
	});
});

describe("envelope nudges link to the envelope's transactions", () => {
	it("C1 and C2 open /transactions?envelope=<id>&from=&to=", () => {
		let seen = 0;
		for (let i = 0; i < 40; i++) {
			const d = new Date(Date.parse("2026-11-10T10:00:00Z") + i * 86_400_000);
			for (const n of engine
				.nudges(mockSnapshot(d))
				.filter((x) => x.rule === "C1" || x.rule === "C2")) {
				const env = n.key.split(":")[1];
				// with the budget month (payday to payday), not the calendar month
				const m = engine.month(mockSnapshot(d));
				assert.ok(
					n.actions.some(
						(a) =>
							a.href ===
							`/transactions?envelope=${env}&from=${m.start}&to=${m.end}`,
					),
					n.key,
				);
				seen++;
			}
		}
		assert.ok(seen > 0);
	});
});

describe("E6 names only envelopes heading under their plan, never Eating out", () => {
	it("Aug 2026 to Nov 2027: every envelope named has projected room, none is Eating out or groceries", () => {
		let seen = 0;
		for (const d of days("2026-08-01", "2027-11-29", 3)) {
			const s = at(d);
			const e6 = engine.nudges(s).find((n) => n.rule === "E6");
			if (!e6) continue;
			seen++;
			const source = e6.message.split(" short. ")[1] ?? "";
			assert.doesNotMatch(source, /Eating out|Groceries/, `${d} ${source}`);
			for (const e of engine.month(s).envelopes)
				if (source.includes(e.label))
					assert.ok(
						e.projectedCents < e.planCents,
						`${d} ${e.envelope} ${e.projectedCents}/${e.planCents}`,
					);
		}
		assert.ok(seen > 0);
	});
	it("with no giver, the levers are next month's plan and the savings transfer kept", () => {
		// nothing under plan: every donor line at zero
		const plans = alexPlans().map((p) => ({
			...p,
			lines: p.lines.map((l) =>
				["unexpected", "personal", "family_travel"].includes(l.envelope)
					? { ...l, amountCents: 0 }
					: l,
			),
		}));
		const e6 = engine
			.nudges(at("2026-09-10", { plans }))
			.find((n) => n.rule === "E6");
		assert.ok(e6);
		// never the room of the pots (already counted as kept): the levers only
		assert.doesNotMatch(e6.message, /can provide|under its plan\)/);
		assert.match(
			e6.message,
			/next month's plan starts again: keep the savings transfer as planned/,
		);
	});
});

describe("E6 never offers money already counted as kept", () => {
	it("Aug 2026 to Nov 2027: no pot room offered, the envelopes named head over plan, the levers name no envelope", () => {
		let seen = 0;
		for (const d of days("2026-08-01", "2027-11-29", 3)) {
			const s = at(d);
			const e6 = engine.nudges(s).find((n) => n.rule === "E6");
			if (!e6) continue;
			seen++;
			const msg = sp(e6.message);
			assert.doesNotMatch(msg, /can provide|under its plan\)/, d);
			const [cause = "", levers = ""] = msg.split(" short. ");
			for (const e of engine.month(s).envelopes) {
				assert.ok(!levers.includes(e.label), `${d} levers name ${e.label}`);
				if (cause.includes(`${e.label} heading`))
					assert.ok(e.projectedCents > e.planCents, `${d} ${e.envelope}`);
			}
			assert.match(levers, /payday/);
		}
		assert.ok(seen > 0);
	});
	it("20 Dec 2026: the amount to spend less is the gap itself, or what can still be kept", () => {
		const s = at("2026-12-20");
		const e6 = engine.nudges(s).find((n) => n.rule === "E6");
		assert.ok(e6);
		const msg = sp(e6.message);
		assert.match(msg, /Personal & shopping heading £[\d,.]+ over its plan/);
		assert.match(
			msg,
			/(Spending £[\d,.]+ less|Spending nothing more) in those envelopes before payday/,
		);
	});
	it("with a plan setting aside under 10 %, the lever is the savings line", () => {
		const plans = alexPlans().map((p) => ({
			...p,
			lines: p.lines.map((l) =>
				l.envelope === "personal"
					? { ...l, amountCents: l.amountCents + 40_000 }
					: l,
			),
		}));
		const e6 = engine
			.nudges(at("2026-09-10", { plans }))
			.find((n) => n.rule === "E6");
		assert.ok(e6);
		assert.match(sp(e6.message), /raise the savings line in the plan/);
	});
});

describe("wins", () => {
	it("W2 gives the real share, the one on the star, and the mark it passed", () => {
		const s = at("2027-07-10");
		const w2 = engine.nudges(s).find((n) => n.rule === "W2");
		assert.ok(w2);
		const star = engine
			.today(s)
			.stars.find((x) => x.label.startsWith("Debt to"));
		assert.ok(star);
		const shown = /^(\d+)%/.exec(w2.message)?.[1];
		assert.equal(
			Number(shown),
			Math.round((star.value ?? 0) * 100),
			w2.message,
		);
		assert.match(w2.message, /£2,100 of £2,400, past the 75% mark/);
		assert.equal(w2.title, `${shown}% repaid`);
	});
	it("W3 says 'net worth positive for the first time' only the month it turns positive", () => {
		// the fixture's net worth is positive months before the debt clears
		for (const d of ["2027-07-31", "2027-08-31"]) {
			const w3 = engine.nudges(at(d)).find((n) => n.rule === "W3");
			assert.ok(w3, d);
			assert.ok(!/first time/.test(w3.message), w3.message);
		}
	});
});

describe("untrusted bank text is listed", () => {
	for (const d of DATES)
		it(`nudges, explanation and lesson list the merchants they quote (${d})`, () => {
			const s = at(d);
			for (const n of engine.nudges(s)) {
				assert.ok(Array.isArray(n.untrusted), n.key);
				for (const u of n.untrusted ?? [])
					assert.ok(`${n.title} ${n.message}`.includes(u), n.key);
				if (["R4", "C3", "F1", "F2"].includes(n.rule))
					assert.ok((n.untrusted ?? []).length > 0, n.key);
			}
			const m = engine.month(s);
			for (const u of m.explanationUntrusted ?? [])
				assert.ok(m.explanation.some((l) => l.includes(u)));
			if (m.explanation.some((l) => l.includes("mostly")))
				assert.ok((m.explanationUntrusted ?? []).length > 0);
			const r = engine.review(s);
			if (r.lesson?.includes("mostly"))
				assert.ok((r.lessonUntrusted ?? []).length > 0);
		});
});

describe("a nudge's Settings link opens the tab it speaks of", () => {
	it("expected one-offs and the bank link: Bank; the plan and the pay: Plan", () => {
		const seen = new Map<string, string>();
		const snaps = [
			...days("2026-08-01", "2027-12-31", 7).map((d) => at(d)),
			// a pay above the plan, and no pay known at all
			at("2027-02-05", {
				plans: alexPlans().map((p) => ({ ...p, expectedNetCents: 220_000 })),
			}),
			at("2027-02-05", { plans: [] }),
			// the bank link expired, then about to expire
			at("2026-11-20", {
				consent: {
					status: "expired",
					validUntil: "2026-11-10T00:00:00Z",
					aspsp: null,
				},
			}),
			at("2026-11-20", {
				consent: {
					status: "active",
					validUntil: "2026-11-28T00:00:00Z",
					aspsp: null,
				},
			}),
		];
		for (const s of snaps)
			for (const n of engine.nudges(s))
				for (const a of n.actions)
					if (a.href?.startsWith("/settings"))
						seen.set(`${n.rule} ${a.label}`, a.href);
		assert.ok(seen.size >= 3, JSON.stringify([...seen]));
		for (const [what, href] of seen)
			assert.equal(
				href,
				/^(R5|F5) /.test(what) ? "/settings#bank" : "/settings#plan",
				what,
			);
		assert.ok([...seen.keys()].some((k) => k.startsWith("F5 ")));
		assert.ok([...seen.keys()].some((k) => k.startsWith("R5 ")));
		assert.ok([...seen.values()].includes("/settings#plan"));
	});
});

describe("one donor, one story across the nudges", () => {
	it("20 Nov 2026 to 31 Oct 2027: no nudge says a donor has nothing free while another moves money from it", () => {
		const givers = [
			"Unexpected & health",
			"Personal & shopping",
			"Family, travel & gifts",
			"Giving",
		];
		for (const d of days("2026-11-20", "2027-10-31", 3)) {
			const ns = engine.nudges(at(d));
			const all = ns.map((x) => sp(x.message)).join(" || ");
			for (const x of ns) {
				const m = /(.*?) (?:has|have) nothing free this month/.exec(
					sp(x.message),
				);
				if (!m) continue;
				for (const g of givers)
					if (m[1]?.includes(g))
						assert.doesNotMatch(
							all,
							new RegExp(`move £[0-9,.]+ from ${g}`),
							`${d}: ${all}`,
						);
			}
		}
	});

	it("noDonorReason names the bigger overrun a giver's money went to", () => {
		const reason = noDonorReason(
			say,
			"personal",
			{},
			{
				free: new Map([["unexpected", 0]]),
				left: new Map([["unexpected", 5_172]]),
				rows: new Map([
					["going_out", { by: "unexpected", cents: 5_172, over: 9_000 }],
					["personal", { by: null, cents: 0, over: 6_000 }],
				]),
			},
		);
		assert.equal(
			sp(reason),
			"Unexpected & health's £51.72 goes to Eating out & fun first, the bigger overrun",
		);
	});
});

describe("the shortfall card: comes back when the gap moves, never pointed to once dismissed", () => {
	const dismissed = (key: string) => [
		{
			key,
			firstSeenAt: "2026-11-20T08:00:00.000Z",
			pushedAt: null,
			dismissedAt: "2026-11-20T09:00:00.000Z",
		},
	];
	it("R3's key carries the gap rounded to £50", () => {
		const r3 = engine.nudges(at("2026-11-20")).find((x) => x.rule === "R3");
		assert.equal(r3?.key, "R3:2026-11:25000");
	});
	it("dismissed at a gap of £250, it comes back at £300", () => {
		const log = dismissed("R3:2026-11:25000");
		assert.ok(
			!engine
				.nudges(at("2026-11-20", { nudgeLog: log }))
				.some((x) => x.rule === "R3"),
		);
		assert.ok(
			engine
				.nudges(at("2026-11-21", { nudgeLog: log }))
				.some((x) => x.rule === "R3"),
		);
	});
	it("the afford answer points to it while shown, never once dismissed; no text names it in prose", () => {
		const shown = at("2026-11-20");
		// a screen never sends anyone to another screen in prose (design rule): only the structured flag
		for (const x of engine.nudges(shown))
			assert.doesNotMatch(x.message, /shortfall card/);
		assert.equal(
			engine.canIAfford(shown, { amountCents: 2_000 }).shortfall?.card,
			true,
		);
		const gone = at("2026-11-20", { nudgeLog: dismissed("R3:2026-11:25000") });
		const ns = engine.nudges(gone);
		assert.ok(ns.some((x) => x.rule === "C1"));
		assert.ok(!ns.some((x) => x.rule === "R3"));
		for (const x of ns) assert.doesNotMatch(x.message, /shortfall card/);
		for (const e of engine.month(gone).envelopes)
			assert.doesNotMatch(e.note ?? "", /shortfall card/);
		const a = engine.canIAfford(gone, { amountCents: 2_000 });
		assert.equal(a.shortfall?.card, false);
		assert.ok(a.shortfall?.option, "the option is said inline instead");
	});
});
