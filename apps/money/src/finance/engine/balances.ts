// Balances at any past day, rebuilt backwards from today's booked balance and the booked transactions
// (exact for the whole synced history), plus the loan outstanding and net worth.

import { isDerivedPocket, pocketOf } from "#/bank/pockets";

import type { AccountRow, Cents, Day, Snapshot } from "../contract";
import { isLoanRepayment, matchesLoanReceived } from "./ledger";

interface Series {
	days: Day[];
	cum: number[];
	total: number;
}

export class Balances {
	readonly #s: Snapshot;
	readonly #series = new Map<string, Series>();
	/** what went back to the lender, newest first: since the loan's start day, and before it */
	readonly #repay: { day: Day; cents: Cents; source: "bank" | "manual" }[];
	readonly #repayBefore: { day: Day; cents: Cents }[];
	/** what the lender sent, all days */
	readonly #loans: { day: Day; cents: Cents }[];

	constructor(s: Snapshot) {
		this.#s = s;
		const byAcc = new Map<string, { day: Day; amt: number }[]>();
		const push = (id: string, day: Day, amt: number) => {
			let xs = byAcc.get(id);
			if (!xs) {
				xs = [];
				byAcc.set(id, xs);
			}
			xs.push({ day, amt });
		};
		// a pocket derived from the main account's lines has none of its own: its history is the mirror of
		// its moves on the main account (its balance is their net, pockets.server.ts)
		const derived = new Set(
			s.accounts.filter((a) => isDerivedPocket(a)).map((a) => a.id),
		);
		for (const t of s.transactions) {
			if (t.status !== "booked") continue;
			push(t.accountId, t.bookingDate, t.amountCents);
			if (derived.has(t.accountId)) continue;
			const pocket = pocketOf(t, s.accounts);
			if (pocket && derived.has(pocket))
				push(pocket, t.bookingDate, -t.amountCents);
		}
		for (const [id, xs] of byAcc) {
			xs.sort((a, b) => a.day.localeCompare(b.day));
			const cum: number[] = [];
			let run = 0;
			for (const x of xs) {
				run += x.amt;
				cum.push(run);
			}
			this.#series.set(id, { days: xs.map((x) => x.day), cum, total: run });
		}
		const repay = [
			...s.transactions
				.filter((t) => isLoanRepayment(t, s.settings))
				.map((t) => ({
					day: t.bookingDate,
					cents: -t.amountCents,
					source: "bank" as const,
				})),
			...s.manual
				.filter((m) => m.kind === "debt_repayment")
				.map((m) => ({
					day: m.day,
					cents: m.amountCents,
					source: "manual" as const,
				})),
		].sort((a, b) => b.day.localeCompare(a.day));
		const { startDay } = s.settings.loan;
		this.#repay = repay.filter((r) => r.day >= startDay);
		this.#repayBefore = repay.filter((r) => r.day < startDay);
		this.#loans = s.transactions
			.filter(
				(t) =>
					t.amountCents > 0 &&
					t.category === "DEBT" &&
					matchesLoanReceived(t, s.settings),
			)
			.map((t) => ({ day: t.bookingDate, cents: t.amountCents }));
	}

	/** End of day booked balance of one account. */
	at(account: AccountRow, day: Day): Cents {
		if (day >= this.#s.today) return account.balanceCents;
		const ser = this.#series.get(account.id);
		if (!ser) return account.balanceCents;
		// last index with days[i] <= day
		let lo = 0;
		let hi = ser.days.length - 1;
		let idx = -1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if ((ser.days[mid] as Day) <= day) {
				idx = mid;
				lo = mid + 1;
			} else hi = mid - 1;
		}
		const upTo = idx >= 0 ? (ser.cum[idx] as number) : 0;
		return account.balanceCents - (ser.total - upTo);
	}

	total(day: Day, filter: (a: AccountRow) => boolean = () => true): Cents {
		let t = 0;
		for (const a of this.#s.accounts) if (filter(a)) t += this.at(a, day);
		return t;
	}

	emergency(day: Day): Cents {
		// without a bank: what they say is set aside
		if (this.#s.provider === "none")
			return this.#s.goals
				.filter((g) => g.kind === "emergency" && !g.archived)
				.reduce((t, g) => Math.max(t, g.manualCents), 0);
		return this.total(day, (a) => a.role === "emergency");
	}

	/** The main account(s) (current accounts when no role is set), and the spending pockets: money set
	 * aside for bills paid from the main account, still the month's money. */
	#spendable(): (a: AccountRow) => boolean {
		const hasMain = this.#s.accounts.some((a) => a.role === "main");
		return (a) =>
			a.role === "spending" ||
			(hasMain ? a.role === "main" : a.type === "current");
	}

	/** Spendable now: main account(s) and spending pockets, available balance when known (pending
	 * included). */
	mainNow(): Cents {
		const isSpendable = this.#spendable();
		return this.#s.accounts
			.filter(isSpendable)
			.reduce((t, a) => t + (a.availableCents ?? a.balanceCents), 0);
	}

	/** Spending pockets' part of mainNow (Today's breakdown names it). */
	spendingPocketsNow(): Cents {
		return this.#s.accounts
			.filter((a) => a.role === "spending")
			.reduce((t, a) => t + (a.availableCents ?? a.balanceCents), 0);
	}

	/** End of day booked balance of the main account(s) and spending pockets. */
	mainAt(day: Day): Cents {
		return this.total(day, this.#spendable());
	}

	repayments(): { day: Day; cents: Cents; source: "bank" | "manual" }[] {
		return this.#repay;
	}

	repaidBy(day: Day): Cents {
		let t = 0;
		for (const r of this.#repay) if (r.day <= day) t += r.cents;
		return t;
	}

	/** Borrowed by `day` (from the start day on): what was owed already, plus the parts seen arriving. */
	borrowedBy(day: Day): Cents {
		const b = this.#s.settings.loan;
		const upTo = this.#loans
			.filter((l) => l.day >= b.startDay && l.day <= day)
			.reduce((t, l) => t + l.cents, 0);
		return Math.min(b.initialCents, this.#owedAtStart() + upTo);
	}

	/** The part of the loan that is older than its start day: the amount says what was owed that day,
	 * and the parts that arrive later are inside it. */
	#owedAtStart(): Cents {
		const b = this.#s.settings.loan;
		const later = this.#loans
			.filter((l) => l.day >= b.startDay)
			.reduce((t, l) => t + l.cents, 0);
		return Math.max(0, b.initialCents - later);
	}

	debtLeft(day: Day): Cents {
		const { startDay } = this.#s.settings.loan;
		if (day >= startDay)
			return Math.max(0, this.borrowedBy(day) - this.repaidBy(day));
		// before the start day, walking back: what went back since was still owed, what came was not yet
		const owed = this.#owedAtStart();
		if (owed === 0) return 0;
		const since = (xs: { day: Day; cents: Cents }[]) =>
			xs
				.filter((x) => x.day > day && x.day < startDay)
				.reduce((t, x) => t + x.cents, 0);
		return Math.max(0, owed + since(this.#repayBefore) - since(this.#loans));
	}

	assets(day: Day): Cents {
		return this.#s.manual
			.filter((m) => m.kind === "asset" && m.day <= day)
			.reduce((t, m) => t + m.amountCents, 0);
	}

	netWorth(day: Day): Cents {
		return this.total(day) + this.assets(day) - this.debtLeft(day);
	}
}
