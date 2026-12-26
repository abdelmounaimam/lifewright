// Pockets derived from the main account's lines (src/bank/pockets.ts): their balance and history,
// what their role changes (emergency fund, savings, safe to spend), and an exceptional income
// the plan spends on purpose, never asked twice.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MOCK_ACCOUNT_IDS } from "#/bank/mock";
import { pocketAccountId, pocketMoveCategory } from "#/bank/pockets";

import type { AccountRole, PlanVersion, Snapshot, TxRow } from "../contract";
import { envelopeOf } from "../envelopes";
import { ctxOf } from "./context";
import { engine } from "./index";
import {
	exceptionalSplit,
	planOverCommitment,
	safeToSpend,
	unallocatedExceptional,
} from "./safe-to-spend";
import { at } from "./test-kit";

const FIRST_REF = "11111111-2222-4333-8444-555555555555";
const SPENDING_REF = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const MOVE_DAY = "2026-12-08";

/**
 * The mock on 10 Dec 2026 with two pockets filled on 08/12/2026: £800 and £450 out of the main account (its
 * balance lowered by them), each a derived pocket with `roles`, the lines categorised as the sync does.
 */
function withPockets(
	roles: { firstLevel: AccountRole; spare: AccountRole },
	day = "2026-12-10",
): Snapshot {
	const s0 = at(day);
	const base = s0.transactions.find(
		(t) => t.accountId === MOCK_ACCOUNT_IDS.main && t.status === "booked",
	);
	assert.ok(base);
	const move = (ref: string, cents: number, role: AccountRole): TxRow => {
		const c = pocketMoveCategory(role);
		return {
			...base,
			id: `move-${ref}`,
			bookingDate: MOVE_DAY,
			valueDate: MOVE_DAY,
			amountCents: -cents,
			description: `To GBP MB:${ref}`,
			counterparty: null,
			merchant: "Pocket",
			status: "booked",
			internalTransfer: true,
			category: c.category,
			envelope: envelopeOf(c.category),
			confidence: c.confidence,
			userCategorized: false,
			exceptional: false,
			isSalary: false,
			isDebtRepayment: false,
		};
	};
	const lines = [
		move(FIRST_REF, 80_000, roles.firstLevel),
		move(SPENDING_REF, 45_000, roles.spare),
	];
	const pocket = (ref: string, cents: number, role: AccountRole) => ({
		id: pocketAccountId(ref),
		provider: "mock" as const,
		name: `Pocket GBP ${ref.slice(0, 4)}`,
		iban: null,
		currency: "GBP",
		type: "pocket" as const,
		role,
		balanceCents: cents,
		availableCents: cents,
	});
	return {
		...s0,
		transactions: [...lines, ...s0.transactions],
		accounts: [
			...s0.accounts.map((a) =>
				a.role === "main"
					? {
							...a,
							balanceCents: a.balanceCents - 125_000,
							availableCents: (a.availableCents ?? a.balanceCents) - 125_000,
						}
					: // the mock's own savings stay out: only the derived pockets hold the first level
						{ ...a, role: "other" as const },
			),
			pocket(FIRST_REF, 80_000, roles.firstLevel),
			pocket(SPENDING_REF, 45_000, roles.spare),
		],
	};
}

describe("a pocket derived from the main account's lines", () => {
	it("its history is the mirror of its moves: nothing before 08/12, the balance after", () => {
		const s = withPockets({ firstLevel: "emergency", spare: "spending" });
		const c = ctxOf(s);
		const acc = s.accounts.find((a) => a.id === pocketAccountId(FIRST_REF));
		assert.ok(acc);
		assert.equal(c.balances.at(acc, "2026-12-07"), 0);
		assert.equal(c.balances.at(acc, MOVE_DAY), 80_000);
		assert.equal(c.balances.at(acc, "2026-12-10"), 80_000);
	});

	it("a return given to a pocket lowers its history from that day, not before", () => {
		const s0 = withPockets({ firstLevel: "emergency", spare: "spending" });
		const id = pocketAccountId(FIRST_REF);
		const move = s0.transactions.find((t) => t.id === `move-${FIRST_REF}`);
		assert.ok(move);
		const s: Snapshot = {
			...s0,
			transactions: [
				{
					...move,
					id: "back",
					bookingDate: "2026-12-10",
					valueDate: "2026-12-10",
					description: "To GBP",
					amountCents: 13_000,
					pocketId: id,
				},
				...s0.transactions,
			],
			accounts: s0.accounts.map((a) =>
				a.id === id ? { ...a, balanceCents: 80_000 - 13_000 } : a,
			),
		};
		const acc = s.accounts.find((a) => a.id === id);
		assert.ok(acc);
		const { balances } = ctxOf(s);
		assert.equal(balances.at(acc, "2026-12-07"), 0);
		assert.equal(balances.at(acc, "2026-12-09"), 80_000);
		assert.equal(balances.at(acc, "2026-12-10"), 80_000 - 13_000);
	});

	it("emergency: it is the first level (emergency fund star, first level goal reached)", () => {
		const s = withPockets({ firstLevel: "emergency", spare: "spending" });
		const c = ctxOf(s);
		assert.equal(c.balances.emergency(s.today), 80_000);
		const star = engine.today(s).stars.find((m) => m.id === "emergency_months");
		assert.equal(star?.valueCents, 80_000);
		const firstLevel = engine
			.goals({
				...s,
				goals: s.goals.map((g) =>
					g.kind === "emergency"
						? { ...g, accountId: pocketAccountId(FIRST_REF) }
						: g,
				),
			})
			.goals.find((g) => g.goal.kind === "emergency");
		assert.equal(firstLevel?.currentCents, 80_000);
	});

	it("savings role: its move counts as saved this month; spending and not set never do", () => {
		const saved = (roles: { firstLevel: AccountRole; spare: AccountRole }) => {
			const c = ctxOf(withPockets(roles));
			return c.ledger.monthUpTo(c.current, c.s.today).saved;
		};
		const both = saved({ firstLevel: "emergency", spare: "spending" });
		const none = saved({ firstLevel: "other", spare: "other" });
		assert.equal(both - none, 80_000, "only the first level move is savings");
		assert.equal(
			saved({ firstLevel: "emergency", spare: "project" }) - none,
			80_000 + 45_000,
		);
	});

	it("spending: its money is still the month's (safe to spend counts it), never the emergency fund", () => {
		const spending = withPockets({
			firstLevel: "emergency",
			spare: "spending",
		});
		const unset = withPockets({ firstLevel: "emergency", spare: "other" });
		const a = safeToSpend(ctxOf(spending));
		const b = safeToSpend(ctxOf(unset));
		assert.equal(a.parts.main - b.parts.main, 45_000);
		assert.ok(
			a.safe.breakdown.some(
				(l) =>
					l.label.startsWith("Spending pockets") && l.amountCents === 45_000,
			),
		);
		assert.equal(ctxOf(spending).balances.emergency(spending.today), 80_000);
	});

	it("not set: the star says the pockets wait for a role", () => {
		const s = withPockets({ firstLevel: "other", spare: "other" });
		const star = engine.today(s).stars.find((m) => m.id === "emergency_months");
		assert.equal(star?.valueCents, 0);
		assert.match(star?.detail ?? "", /2 pockets .* without a role yet/);
	});
});

/** A December plan of £2,115 of lines, £850 saved and £85 to the loan, for a pay of £2,150: £900 more than the
 * pay, which the bonus is there to cover. */
function generous(s: Snapshot): Snapshot {
	const current = s.plans.find((p) => p.effectiveMonth === "2026-12");
	assert.ok(current);
	const plan: PlanVersion = {
		...current,
		id: "plan-generous",
		lines: current.lines.map((l) =>
			l.envelope === "housing"
				? { ...l, amountCents: l.amountCents + 45_000 }
				: l,
		),
		savingsTargetCents: 85_000,
		debtTargetCents: 8_500,
		createdAt: "2026-12-08T08:42:17.738Z",
	};
	return {
		...s,
		plans: [...s.plans.filter((p) => p.effectiveMonth < "2027-01"), plan].sort(
			(a, b) =>
				a.effectiveMonth.localeCompare(b.effectiveMonth) ||
				a.createdAt.localeCompare(b.createdAt),
		),
	};
}

describe("exceptional income the plan already spends", () => {
	const roles = { firstLevel: "emergency", spare: "spending" } as const;
	const BEYOND = 211_500 + 85_000 + 8_500 - 215_000;

	it("the plan promises £900 beyond the pay", () => {
		assert.equal(BEYOND, 90_000);
		assert.equal(planOverCommitment(ctxOf(generous(at("2026-12-10")))), BEYOND);
	});

	it("the bonus covers the plan first: only the rest is asked for the pockets", () => {
		const c = ctxOf(generous(withPockets(roles)));
		const split = exceptionalSplit(c);
		assert.equal(split.landed, 90_000, "the £900 bonus of the mock");
		assert.equal(split.plan, 90_000);
		assert.equal(unallocatedExceptional(c), 0);
		assert.ok(
			!safeToSpend(c).safe.breakdown.some((l) =>
				l.label.startsWith("Exceptional income"),
			),
		);
	});

	it("a plan within the pay leaves the bonus to the pockets", () => {
		const c = ctxOf(at("2026-12-10"));
		assert.equal(planOverCommitment(c), 0);
		const split = exceptionalSplit(c);
		assert.equal(split.plan, 0);
		assert.ok(unallocatedExceptional(c) > 0);
	});

	it("E4 asks for the bonus once, and is quiet when the plan took it all", () => {
		const e4 = (s: Snapshot) =>
			engine.nudges(s).filter((n) => n.rule === "E4").length;
		assert.equal(e4(generous(withPockets(roles))), 0);
		assert.equal(e4(at("2026-11-30")), 1);
	});
});
