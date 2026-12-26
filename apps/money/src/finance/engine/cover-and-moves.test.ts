// Covering an overspend and moving money between envelopes: one move rule (mayMove), the family pot
// never paying for an everyday envelope, cover notes and moves never promising more than a donor holds.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ENVELOPES, type EnvelopeId } from "../contract";
import {
	donorLeft,
	envelopeStatuses,
	FLEXIBLE,
	mayCover,
	noDonorReason,
} from "./budget";
import { ctxOf } from "./context";
import { mockSnapshot } from "./fixture";
import { engine, mayMove, moveContextOf, moveRefusal } from "./index";
import { at, DATES, days, sp } from "./test-kit";
import { textsFor } from "./text";

const say = textsFor({ locale: "en-GB", currency: "GBP" });

/** The amount named in a cover note ("can cover £51.72", "can cover the £67.84 over"), in cents. */
const promised = (note: string) => {
	const m = /can cover (?:the )?£([\d,]+(?:\.\d+)?)/i.exec(sp(note));
	return m ? Math.round(Number(m[1]?.replace(/,/g, "")) * 100) : 0;
};

describe("one move rule (mayMove)", () => {
	it("fixed and watch envelopes neither give nor take; eating out and groceries never give", () => {
		for (const e of ENVELOPES)
			if (e.kind === "fixed" || e.kind === "watch") {
				assert.equal(mayMove(e.id, "personal"), false, e.id);
				assert.equal(mayMove("unexpected", e.id), false, e.id);
			}
		assert.equal(mayMove("going_out", "personal"), false);
		assert.equal(mayMove("groceries", "going_out"), false);
		assert.equal(mayMove("personal", "going_out"), true);
		assert.equal(mayMove("unexpected", "going_out"), true);
	});
	it("the family pot never pays for an everyday envelope; short, no reserved pot pays for another", () => {
		for (const env of ["groceries", "going_out", "personal"] as const)
			assert.equal(mayMove("family_travel", env), false, env);
		assert.equal(mayMove("family_travel", "unexpected"), true);
		const short = { short: true };
		assert.equal(mayMove("unexpected", "personal", short), false);
		assert.equal(mayMove("family_travel", "unexpected", short), false);
		assert.equal(mayMove("giving", "personal", short), false);
		assert.equal(mayMove("personal", "going_out", short), true);
		assert.match(
			moveRefusal("unexpected", "personal", short) ?? "",
			/^The month is short: until payday, Unexpected & health's money goes to closing the gap, not to Personal & shopping\.$/,
		);
	});
	it("short is read from safe to spend, the current month only", () => {
		const s = at("2026-11-17");
		assert.equal(moveContextOf(s, "2026-11").short, true);
		assert.equal(moveContextOf(s, "2026-12").short, false);
		assert.equal(moveContextOf(at("2026-12-02"), "2026-12").short, false);
	});
	it("every move a nudge offers passes the rule (Aug 2026 to Nov 2027, every 5 days)", () => {
		for (const d of days("2026-08-01", "2027-11-29", 5)) {
			const s = at(d);
			const ctx = moveContextOf(s, engine.today(s).month);
			for (const n of engine.nudges(s))
				for (const a of n.actions)
					if (a.mutation?.type === "move_budget")
						assert.equal(
							moveRefusal(a.mutation.from, a.mutation.to, ctx),
							null,
							`${d} ${n.rule} ${a.mutation.from} → ${a.mutation.to}`,
						);
		}
	});
	it("while short, C1 offers no move from a reserved pot and says the overrun waits", () => {
		const s = at("2026-11-20");
		const c1 = engine.nudges(s).filter((n) => n.rule === "C1");
		assert.ok(c1.length > 0);
		for (const n of c1) {
			assert.ok(
				!n.actions.some(
					(a) =>
						a.mutation?.type === "move_budget" &&
						["unexpected", "family_travel", "giving"].includes(a.mutation.from),
				),
				n.message,
			);
		}
		assert.ok(
			c1.some((n) =>
				/until payday \(\d+ days?\): (the month is short|.* nothing free this month)\.$/.test(
					n.message,
				),
			),
		);
	});
});

describe("the family pot never pays for an everyday envelope", () => {
	it("one rule: never itself, never the family pot for groceries, eating out or personal", () => {
		for (const env of FLEXIBLE)
			assert.equal(mayCover("family_travel", env), false);
		assert.equal(mayCover("family_travel", "bills"), true);
		assert.equal(mayCover("unexpected", "personal"), true);
		assert.equal(mayCover("personal", "personal"), false);
	});
	it("£1,200 of shopping asked on 20 Nov for 1 Dec and asked on 1 Dec give the same answer", () => {
		const before = engine.canIAfford(at("2026-11-20"), {
			amountCents: 120_000,
			envelope: "personal",
			day: "2026-12-01",
		});
		const on = engine.canIAfford(at("2026-12-01"), {
			amountCents: 120_000,
			envelope: "personal",
		});
		assert.equal(on.verdict, before.verdict);
		assert.equal(on.waitUntil, before.waitUntil);
		for (const a of [before, on]) {
			assert.ok(
				!(a.takes ?? []).some((t) => t.envelope === "family_travel"),
				JSON.stringify(a.takes),
			);
			assert.ok(!a.effects.some((e) => e.label.startsWith("Family")));
		}
	});
	it("no day of the year has the family pot covering Personal or Eating out: note, button, C1", () => {
		for (const d of days("2026-08-01", "2027-07-31")) {
			const s = at(d);
			for (const e of engine.month(s).envelopes)
				if (FLEXIBLE.includes(e.envelope)) {
					assert.notEqual(e.coverFrom, "family_travel", `${d} ${e.envelope}`);
					assert.ok(
						!/Family, travel & gifts can cover/.test(e.note ?? ""),
						`${d} ${e.envelope}: ${e.note}`,
					);
				}
			for (const n of engine.nudges(s))
				for (const a of n.actions)
					if (a.mutation?.type === "move_budget")
						assert.ok(
							mayCover(a.mutation.from, a.mutation.to),
							`${d} ${n.rule}: ${a.label}`,
						);
		}
	});
	it("this month's donors of a yes from another envelope follow the same rule", () => {
		for (const d of ["2026-08-10", "2026-12-01", "2027-01-20", "2027-02-20"])
			for (const envelope of FLEXIBLE)
				for (const amountCents of [5_000, 15_000, 30_000]) {
					const a = engine.canIAfford(at(d), { amountCents, envelope });
					for (const t of a.takes ?? [])
						if (t.envelope !== "savings")
							assert.ok(
								mayCover(t.envelope, envelope),
								`${d} ${envelope} ${amountCents}: ${t.envelope}`,
							);
				}
	});
});

describe("a short month's cover advice never names a donor the move rule refuses", () => {
	it("20 Nov 2026 (short): Personal names no pot, says moves come back after payday, the view says short", () => {
		const s = at("2026-11-20");
		const v = engine.month(s);
		assert.equal(v.short, true);
		const personal = v.envelopes.find((e) => e.envelope === "personal");
		assert.ok(personal && personal.spentCents > personal.planCents);
		assert.equal(personal.coverFrom, null);
		assert.match(sp(personal.note ?? ""), /after payday/i);
		assert.doesNotMatch(sp(personal.note ?? ""), /Unexpected/);
	});
	it("Aug 2026 to Nov 2027: every coverFrom of the current month passes moveRefusal under its context", () => {
		let short = 0;
		for (const d of days("2026-08-01", "2027-11-29", 2)) {
			const s = at(d);
			const v = engine.month(s);
			const ctx = moveContextOf(s, v.month);
			assert.equal(v.short, ctx.short === true, d);
			if (ctx.short) short++;
			for (const e of v.envelopes)
				if (e.coverFrom)
					assert.equal(
						moveRefusal(e.coverFrom, e.envelope, ctx),
						null,
						`${d} ${e.envelope} <- ${e.coverFrom}`,
					);
		}
		assert.ok(short > 0);
	});
	it("a month that is not short keeps the cover a pot gives", () => {
		// 20 Nov without a move context (the plain statuses), and 2 Dec, a month that is not short
		const c = ctxOf(at("2026-11-20"));
		const personal = envelopeStatuses(c, c.current).find(
			(e) => e.envelope === "personal",
		);
		assert.equal(personal?.coverFrom, "unexpected");
		assert.equal(engine.month(at("2026-12-02")).short, false);
	});
});

describe("short month wording agrees with R3", () => {
	it("20 Nov 2026: the waiting overruns say other envelopes' money goes to the shortfall, never 'its own purpose'", () => {
		const s = at("2026-11-20");
		const notes = engine
			.month(s)
			.envelopes.map((e) => e.note ?? "")
			.filter((x) => /while the month is short/i.test(x));
		assert.ok(notes.length > 0);
		for (const x of notes)
			assert.match(
				x,
				/^While the month is short, money left in other envelopes goes to the shortfall\. Moves come back after payday\.$/,
			);
		for (const n of engine.nudges(s)) {
			assert.doesNotMatch(n.message, /own purpose|no pot (pays|covers)/);
		}
		assert.equal(
			moveRefusal("unexpected", "personal", { short: true }),
			"The month is short: until payday, Unexpected & health's money goes to closing the gap, not to Personal & shopping.",
		);
	});

	it("an empty donor is said as empty, the short rule only when a pot still has money free", () => {
		const empty = new Map<EnvelopeId, number>([
			["unexpected", 0],
			["personal", 0],
		]);
		assert.equal(
			noDonorReason(say, "groceries", { short: true }, { free: empty }),
			"Unexpected & health and Personal & shopping have nothing free this month",
		);
		const held = new Map<EnvelopeId, number>([
			["unexpected", 5_000],
			["personal", 0],
		]);
		assert.match(
			noDonorReason(say, "groceries", { short: true }, { free: held }),
			/^while the month is short, money left in other envelopes goes to the shortfall/,
		);
	});
});

describe("one donor is never promised more than it holds", () => {
	it("20 Jan 2027: Unexpected's notes add up to at most what it has left", () => {
		const v = engine.month(at("2027-01-20"));
		const left = (id: EnvelopeId) =>
			Math.max(0, v.envelopes.find((e) => e.envelope === id)?.leftCents ?? 0);
		const claims = new Map<EnvelopeId, number>();
		for (const e of v.envelopes)
			if (e.coverFrom && e.note)
				claims.set(
					e.coverFrom,
					(claims.get(e.coverFrom) ?? 0) + promised(e.note),
				);
		assert.ok(claims.size > 0);
		for (const [id, sum] of claims) assert.ok(sum <= left(id), `${id} ${sum}`);
	});
	it("Aug 2026 to Nov 2027: notes and nudge moves from one donor never add up above what it has left", () => {
		for (const d of days("2026-08-01", "2027-11-29", 2)) {
			const s = at(d);
			const v = engine.month(s);
			const left = (id: string) =>
				Math.max(0, v.envelopes.find((e) => e.envelope === id)?.leftCents ?? 0);
			const notes = new Map<string, number>();
			for (const e of v.envelopes)
				if (e.coverFrom && e.note)
					notes.set(
						e.coverFrom,
						(notes.get(e.coverFrom) ?? 0) + promised(e.note),
					);
			for (const [id, sum] of notes)
				assert.ok(sum <= left(id), `${d} notes ${id}`);
			const moves = new Map<string, number>();
			for (const n of engine.nudges(s))
				for (const a of n.actions)
					if (a.mutation?.type === "move_budget")
						moves.set(
							a.mutation.from,
							(moves.get(a.mutation.from) ?? 0) + a.mutation.amountCents,
						);
			for (const [id, sum] of moves)
				assert.ok(sum <= left(id), `${d} moves ${id}`);
		}
	});
	it("can I afford it never takes from a donor the money earmarked for an existing overrun", () => {
		for (const d of days("2026-08-01", "2027-11-29", 5)) {
			const s = at(d);
			const v = engine.month(s);
			// what each donor already covers in the Month view
			const earmarked = new Map<string, number>();
			for (const e of v.envelopes)
				if (e.coverFrom && e.note)
					earmarked.set(
						e.coverFrom,
						(earmarked.get(e.coverFrom) ?? 0) + promised(e.note),
					);
			for (const amount of [5_000, 15_000, 40_000]) {
				const a = engine.canIAfford(s, {
					amountCents: amount,
					envelope: "going_out",
				});
				if (a.verdict !== "yes_from_envelope") continue;
				for (const t of a.takes ?? []) {
					if (t.envelope === "savings") continue;
					const row = v.envelopes.find((e) => e.envelope === t.envelope);
					const free =
						Math.max(0, row?.leftCents ?? 0) - (earmarked.get(t.envelope) ?? 0);
					assert.ok(
						t.amountCents <= free + 1,
						`${d} ${t.envelope} ${t.amountCents}/${free}`,
					);
				}
			}
		}
	});
});

describe("a suggested move never asks more than the donor has left", () => {
	it("every move_budget nudge from Aug 2026 to Nov 2027 fits the donor's left amount", () => {
		let n = 0;
		for (
			let d = new Date("2026-08-01T10:00:00Z");
			d < new Date("2027-11-30T00:00:00Z");
			d = new Date(d.getTime() + 2 * 86_400_000)
		) {
			const s = mockSnapshot(d);
			const envs = engine.month(s).envelopes;
			for (const nu of engine.nudges(s))
				for (const x of nu.actions) {
					const m = x.mutation;
					if (m?.type !== "move_budget") continue;
					n++;
					const left = envs.find((e) => e.envelope === m.from)?.leftCents ?? 0;
					assert.ok(
						m.amountCents <= left,
						`${s.today} ${m.from} ${m.amountCents} > ${left}`,
					);
				}
		}
		assert.ok(n > 50, String(n));
	});
});

describe("the one-tap move never exceeds what the donor covers", () => {
	it("27 May 2027: C1 moves the £66.95 Unexpected can cover, not the £163 over", () => {
		const s = at("2027-05-27");
		const m = engine.month(s);
		const going = m.envelopes.find((e) => e.envelope === "going_out");
		const donor = m.envelopes.find((e) => e.envelope === going?.coverFrom);
		assert.ok(going && donor);
		const c1 = engine
			.nudges(s)
			.find((n) => n.rule === "C1" && n.key.startsWith("C1:going_out"));
		assert.ok(c1);
		const move = c1.actions.find((a) => a.mutation?.type === "move_budget")
			?.mutation as { amountCents: number } | undefined;
		assert.ok(move);
		assert.ok(
			move.amountCents <= (donor.leftCents ?? 0),
			String(move.amountCents),
		);
		// the part of the overrun it covers, of the whole overrun
		assert.match(going.note ?? "", /can cover £66\.95 of the £163 over/);
		assert.equal(move.amountCents, 6_695);
	});
});

describe("one figure for a donor's left", () => {
	it("leftCents when the engine set it, else available minus spent", () => {
		assert.equal(
			donorLeft({ leftCents: 1_000, availableCents: 9_000, spentCents: 0 }),
			1_000,
		);
		assert.equal(
			donorLeft({ availableCents: 9_000, spentCents: 2_500 }),
			6_500,
		);
	});
});

describe("cover notes state the real overspend", () => {
	it("27 Jun 2027: Unexpected covers £3.73 of the £10.13 over, and its own note lists both envelopes", () => {
		const c = ctxOf(at("2027-06-27"));
		const envs = envelopeStatuses(c, c.current);
		const note = (id: string) =>
			sp(envs.find((e) => e.envelope === id)?.note ?? "");
		assert.equal(
			note("personal"),
			"Unexpected & health can cover £3.73 of the £10.13 over",
		);
		assert.equal(
			note("unexpected"),
			"Can cover £56.27 of Eating out & fun and £3.73 of Personal & shopping",
		);
	});
});

describe("cover overspending: the note names the envelope that covers", () => {
	for (const d of DATES)
		it(`coverFrom is the envelope its note names, never Eating out (${d})`, () => {
			const s = at(d);
			const envs = engine.month(s).envelopes;
			for (const e of envs) {
				assert.ok(e.coverFrom !== undefined, e.envelope);
				if (!e.coverFrom) continue;
				assert.notEqual(e.coverFrom, "going_out");
				assert.notEqual(e.coverFrom, "groceries");
				const label = envs.find((x) => x.envelope === e.coverFrom)?.label;
				assert.ok(e.note?.includes(label ?? "?"), `${e.envelope}: ${e.note}`);
			}
			for (const n of engine.nudges(s).filter((x) => x.rule === "C1")) {
				const env = n.key.split(":")[1];
				const move = n.actions.find((a) => a.mutation?.type === "move_budget");
				const row = envs.find((x) => x.envelope === env);
				if (move?.mutation?.type === "move_budget")
					assert.equal(move.mutation.from, row?.coverFrom);
			}
		});
});

describe("a provision moved below zero shows the plan and what moved out", () => {
	it("17 Nov, £150 moved from the family pot (plan £110) to shopping", () => {
		const base = at("2026-11-17");
		const month = engine.monthOf(base, base.today).month;
		const inForce = ctxOf(base).plan(month);
		const line = (id: EnvelopeId) =>
			inForce.lines.find((l) => l.envelope === id)?.amountCents ?? 0;
		const moved = {
			...inForce,
			id: "plan-move",
			effectiveMonth: month,
			lines: inForce.lines.map((l) =>
				l.envelope === "family_travel"
					? { ...l, amountCents: l.amountCents - 15_000 }
					: l.envelope === "personal"
						? { ...l, amountCents: l.amountCents + 15_000 }
						: l,
			),
			reason: `Moved £150 from Family, travel & gifts to Personal & shopping for ${month}`,
			kind: "move" as const,
			createdAt: "2026-11-17T09:00:00.000Z",
		};
		const s = at("2026-11-17", { plans: [...base.plans, moved] });
		const envs = engine.month(s).envelopes;
		const family = envs.find((e) => e.envelope === "family_travel");
		const personal = envs.find((e) => e.envelope === "personal");
		assert.ok(family && personal);
		assert.ok(family.planCents < 0);
		assert.equal(family.movedCents, -15_000);
		assert.equal(
			family.planCents - (family.movedCents ?? 0),
			line("family_travel"),
		);
		assert.match(
			family.note ?? "",
			/^Moved out £150 this month: £254 left in the pot$/,
		);
		assert.equal(personal.movedCents, 15_000);
		assert.equal(envs.find((e) => e.envelope === "groceries")?.movedCents, 0);
	});
});
