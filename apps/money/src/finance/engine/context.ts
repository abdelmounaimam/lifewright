// Derived data computed once per snapshot (snapshots are immutable values), shared by every view.

import { addDays } from "@lifewright/app/dates";

import {
	type Day,
	type MonthKey,
	type PlanVersion,
	type Shown,
	type Snapshot,
	type TxRow,
	shownFor,
} from "../contract";
import { writtenAccount } from "./balance";
import { Balances } from "./balances";
import { Ledger, planFor } from "./ledger";
import { type BudgetMonth, Calendar, withPayDay } from "./months";
import { detectRecurring, type Recurring } from "./recurring";
import { isIrregular } from "./rhythm";
import { type Texts, textsFor } from "./text";
import { maybeTold, type ToldLines, withTold } from "./told-lines";
import { countedOnce } from "./twice";
import { scaleOf } from "./util";
import { horizon } from "./written";

export class Ctx {
	/** what every figure is made from */
	readonly s: Snapshot;
	/** the same with the pays they wrote that their bank sent too (twice.ts) */
	readonly told: Snapshot;
	readonly cal: Calendar;
	readonly ledger: Ledger;
	readonly balances: Balances;
	readonly current: BudgetMonth;
	readonly recurring: Recurring[];
	/** amounts, days and shares written for this person */
	readonly say: Texts;
	/** what is theirs: a loan, zakat, no interest, meal vouchers */
	readonly shown: Shown;
	/** the lines read as their home, or their loan, until they say (told-lines.ts) */
	readonly maybe: ToldLines;
	/** the loan as a sentence names it; only said when shown.repays is set */
	readonly loan: string;
	/** see scaleOf: what the fixed amounts of the rules are multiplied by */
	readonly scale: number;
	/** no bank: only what the person told and wrote (written.ts) */
	readonly written: boolean;
	/** no bank, and nothing said of what is on the account: there is no figure to give */
	readonly needsBalance: boolean;
	/** money that comes when it comes, or no pay: what is there has to last, on the plan of a month */
	readonly irregular: boolean;
	/** a pay opens the month (once a month, on a day that is known); otherwise it starts on the 1st */
	readonly byPay: boolean;
	/** without a bank, no day of the next pay is known: the day the money has to last to */
	readonly about: Day | null;
	/** what the money has to last to, in a sentence: "until payday", "until about Sat 2 Jan" */
	readonly turn: string;
	/** the same with its day: "until payday on Mon 30 Nov" */
	readonly turnOn: string;
	/** what ends the month of the plan and its envelopes: "until payday", "until the end of the month" */
	readonly monthTurn: string;
	readonly monthTurnOn: string;
	/** "add it from the next payday", "from next month" */
	readonly nextTurn: string;
	/** "each payday", "each month" */
	readonly eachTurn: string;
	readonly memo = new Map<string, unknown>();

	constructor(told: Snapshot) {
		this.told = told;
		this.maybe = maybeTold(told);
		const once = countedOnce(withPayDay(withTold(told, this.maybe)));
		const account = writtenAccount(once);
		// the balance they told is read as a bank's: one path for every figure
		const s = account ? { ...once, accounts: [account] } : once;
		this.s = s;
		this.written = s.provider === "none";
		this.needsBalance = this.written && !account;
		this.say = textsFor(s.style);
		this.shown = shownFor(s.settings);
		this.loan = this.shown.repays ?? "your loan";
		this.scale = scaleOf(s);
		this.cal = new Calendar(s);
		// the recurring charges first: an expected one-off is never matched to one of their lines
		this.recurring = detectRecurring(s, this.cal);
		this.ledger = new Ledger(s, this.cal, this.recurring);
		this.balances = new Balances(s);
		this.current = this.cal.of(s.today);
		this.byPay =
			!s.settings.payday.rhythm && !(this.written && !this.cal.nextPay);
		this.irregular =
			isIrregular(s.settings.payday.rhythm) &&
			(this.written || this.plan(this.current.key).expectedNetCents === 0);
		const to = horizon(this);
		const payday = this.byPay || Boolean(this.written && this.cal.nextPay);
		this.about = this.written && !payday ? to : null;
		this.turn = payday
			? "payday"
			: this.about
				? `about ${this.say.dayAround(this.about, s.today)}`
				: "the end of the month";
		this.turnOn = payday
			? `payday on ${this.say.dayAround(addDays(to, 1), s.today)}`
			: this.turn;
		this.monthTurn = this.byPay ? "payday" : "the end of the month";
		this.monthTurnOn = this.byPay ? this.turnOn : this.monthTurn;
		this.nextTurn = this.byPay ? "the next payday" : "next month";
		this.eachTurn = this.byPay ? "each payday" : "each month";
	}

	/** "after payday on Mon 30 Nov"; when several pays share the month, "by the end of November 2026". */
	afterTurn(day: Day): string {
		return this.byPay
			? `after payday on ${this.say.dayAround(day, this.s.today)}`
			: `by the end of ${this.say.monthName(this.cal.of(day).key)}`;
	}

	/** The plan in force. Without a loan its repayment line asks for nothing, whatever an old version says. */
	plan(month: MonthKey): PlanVersion {
		const plan = planFor(this.s.plans, month);
		return this.shown.loan || plan.debtTargetCents === 0
			? plan
			: { ...plan, debtTargetCents: 0 };
	}

	/** The same facts, read on another day, with these lines more. */
	at(today: Day, lines: readonly TxRow[] = []): Ctx {
		return new Ctx({
			...this.told,
			today,
			transactions: [...this.told.transactions, ...lines],
		});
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
