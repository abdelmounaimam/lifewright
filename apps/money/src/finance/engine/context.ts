// Derived data computed once per snapshot (snapshots are immutable values), shared by every view.

import {
	type MonthKey,
	type PlanVersion,
	type Shown,
	type Snapshot,
	shownFor,
} from "../contract";
import { Balances } from "./balances";
import { Ledger, planFor } from "./ledger";
import { type BudgetMonth, Calendar } from "./months";
import { detectRecurring, type Recurring } from "./recurring";
import { type Texts, textsFor } from "./text";
import { scaleOf } from "./util";

export class Ctx {
	readonly s: Snapshot;
	readonly cal: Calendar;
	readonly ledger: Ledger;
	readonly balances: Balances;
	readonly current: BudgetMonth;
	readonly recurring: Recurring[];
	/** amounts, days and shares written for this person */
	readonly say: Texts;
	/** what is theirs: a loan, zakat, no interest, meal vouchers */
	readonly shown: Shown;
	/** the loan as a sentence names it; only said when shown.loan is set */
	readonly loan: string;
	/** see scaleOf: what the fixed amounts of the rules are multiplied by */
	readonly scale: number;
	/** no bank: only what the person told and wrote (written.ts) */
	readonly written: boolean;
	readonly memo = new Map<string, unknown>();

	constructor(s: Snapshot) {
		this.s = s;
		this.written = s.provider === "none";
		this.say = textsFor(s.style);
		this.shown = shownFor(s.settings);
		this.loan = this.shown.loan ?? "your loan";
		this.scale = scaleOf(s);
		this.cal = new Calendar(s);
		// the recurring charges first: an expected one-off is never matched to one of their lines
		this.recurring = detectRecurring(s);
		this.ledger = new Ledger(s, this.cal, this.recurring);
		this.balances = new Balances(s);
		this.current = this.cal.of(s.today);
	}

	/** The plan in force. Without a loan its repayment line asks for nothing, whatever an old version says. */
	plan(month: MonthKey): PlanVersion {
		const plan = planFor(this.s.plans, month);
		return this.shown.loan || plan.debtTargetCents === 0
			? plan
			: { ...plan, debtTargetCents: 0 };
	}

	/** Memoise a derived value under a key. */
	cached<T>(key: string, f: () => T): T {
		if (this.memo.has(key)) return this.memo.get(key) as T;
		const v = f();
		this.memo.set(key, v);
		return v;
	}
}

const cache = new WeakMap<Snapshot, Ctx>();

export function ctxOf(s: Snapshot): Ctx {
	let c = cache.get(s);
	if (!c) {
		c = new Ctx(s);
		cache.set(s, c);
	}
	return c;
}
