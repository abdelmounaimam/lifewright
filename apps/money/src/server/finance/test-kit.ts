// Shared by the tests of the data layer (*.test.ts): invented people on the app's own database, in memory,
// the demo bank on a fixed day (a test file that wants it sets BANK_PROVIDER, as anyone does), a stub
// engine, a stand-in for Enable Banking. Not imported by the app.

import { addDays } from "@lifewright/app/dates";
import type { Notify } from "@lifewright/app/server";
import { type AnyColumn, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import { alexLife, MockBankProvider } from "#/bank/mock";
import type { BankProvider, StoredSession } from "#/bank/provider";
import type { BankTransaction, DateRange } from "#/bank/types";
import {
	finExpectedEvents,
	finGoals,
	finPlanVersions,
	finSettings,
	finTrajectory,
} from "#/db/schema";
import type { Engine, MonthClose } from "#/finance/contract";
import {
	alexExpected,
	alexGoals,
	alexPlans,
	alexSettings,
	alexTrajectory,
} from "#/finance/engine/fixture";
import { server } from "#/server/app.server";

import { saveSession } from "./bank.server";
import { afterSync } from "./core.server";
import type { Me } from "./me";
import { runSync } from "./sync.server";

export const NOW = new Date("2026-11-17T10:00:00Z");
export const TODAY = "2026-11-17";

/** What Alex answered to the questions of module.json, as the demo tells it. */
export const ANSWERS = {
	monthlyPay: 2_150,
	payDay: 31,
	housing: 760,
	loanTo: "Sam",
	loanLeft: 2_250,
	loanMonthly: 75,
	mealVouchers: 120,
	interestFree: true,
	zakat: true,
};
/** The defaults of module.json: what someone who answered nothing has. */
export const NO_ANSWERS = {
	payDay: 31,
	mealVouchers: 0,
	interestFree: false,
	zakat: false,
};

/** `owner` in London, with these answers. */
export async function person(
	owner: string,
	answers: Readonly<Record<string, unknown>> = ANSWERS,
	subject: Partial<Me["subject"]> = {},
): Promise<Me> {
	const me = await server.as(owner);
	return {
		...me,
		answers,
		timeZone: "Europe/London",
		subject: {
			...me.subject,
			language: "en",
			locale: "en-GB",
			timeZone: "Europe/London",
			country: "GB",
			currency: "GBP",
			...subject,
		},
	};
}

/** `owner` with everything Alex decided (src/finance/engine/fixture.ts) already in the database, instead of
 * the starting plan. */
export async function alex(owner: string): Promise<Me> {
	const me = await person(owner);
	const { db } = me;
	await db.insert(finSettings).values({ owner, value: alexSettings() });
	await db.insert(finPlanVersions).values(
		alexPlans().map((p, i) => ({
			...p,
			owner,
			createdAt: new Date(Date.parse(p.createdAt) + i),
		})),
	);
	await db.insert(finGoals).values(alexGoals().map((g) => ({ ...g, owner })));
	await db
		.insert(finExpectedEvents)
		.values(alexExpected().map((e) => ({ ...e, owner })));
	await db
		.insert(finTrajectory)
		.values(alexTrajectory().map((t) => ({ ...t, owner })));
	return me;
}

/** The demo bank with Alex's story, on a day. */
export const alexBank = (now: Date) =>
	new MockBankProvider({ now: () => now, life: alexLife() });

/** Alex's bank, synced on a day, as Alex decided: what the app holds after the pass of that morning. */
export async function synced(
	owner: string,
	now: Date,
	engine: Engine,
	send?: Notify,
) {
	const me = await alex(owner);
	const r = await runSync(me, {
		mode: "unattended",
		now,
		provider: alexBank(now),
	});
	if (!r.ok) throw new Error(JSON.stringify(r));
	await afterSync(me, {
		engine,
		send: send ?? (async () => 1),
		now: () => now,
	});
	return me;
}

/** How many rows of a table are `owner`'s. */
export async function count(
	table: PgTable & { owner: AnyColumn },
	owner: string,
): Promise<number> {
	const db = await server.getDb();
	const [r] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(table as PgTable)
		.where(eq(table.owner, owner));
	return Number(r?.n);
}

/** An engine of calendar months that finds nothing to say; `over` gives it the answers a test needs. */
export function stubEngine(over: Partial<Engine> = {}): Engine {
	const no = () => {
		throw new Error("not in the stub");
	};
	return {
		monthOf: (_s, day) => {
			const month = day.slice(0, 7);
			const [y, m] = month.split("-").map(Number) as [number, number];
			const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
			return { month, start: `${month}-01`, end };
		},
		today: no,
		month: no,
		goals: no,
		recurring: no,
		history: no,
		review: (_s, month) =>
			({
				month,
				verdict: { status: "good", sentence: `Review of ${month}` },
			}) as never,
		weekly: () => ({
			weekStart: "2026-11-23",
			safePerDayCents: 2_600,
			lastWeekSpentCents: 0,
			lastWeekPaceCents: 0,
			upcoming: [],
			toReview: 2,
			nudge: null,
		}),
		canIAfford: no,
		nudges: () => [],
		closeMonth: (s, month): MonthClose => ({
			month,
			closedAt: s.now,
			incomeCents: 0,
			spentCents: 0,
			savedCents: 0,
			debtRepaidCents: 0,
			exceptionalInCents: 0,
			savingsRate: 0,
			netWorthCents: 0,
			emergencyMonths: 0,
			envelopes: [],
			verdict: "neutral",
			label: null,
		}),
		planFor: no,
		...over,
	};
}

/** A connected Enable Banking: completeAuth stores the session as the real client does, and every request
 * for lines is recorded. A current account and a savings pocket, a shop every week since 2026-08-15. */
export class FakeEnableBanking implements BankProvider {
	readonly id = "enablebanking" as const;
	ranges: (DateRange & { strategy?: string })[] = [];
	readonly #me: Me;
	readonly #o: { failAuth?: boolean; lines?: BankTransaction[] };
	constructor(
		me: Me,
		o: { failAuth?: boolean; lines?: BankTransaction[] } = {},
	) {
		this.#me = me;
		this.#o = o;
	}
	async listAccounts() {
		const { currency } = this.#me.subject;
		return [
			{
				id: "eb_main",
				provider: "enablebanking" as const,
				name: "Current account",
				iban: "GB00 **** **** **** 0001",
				currency,
				type: "current" as const,
			},
			{
				id: "eb_savings",
				provider: "enablebanking" as const,
				name: "Savings",
				iban: null,
				currency,
				type: "savings" as const,
			},
		];
	}
	async getBalances(accountId: string) {
		return [
			{
				accountId,
				amountCents: accountId === "eb_main" ? 91_700 : 26_000,
				currency: this.#me.subject.currency,
				asOf: TODAY,
				kind: "booked" as const,
			},
		];
	}
	async getTransactions(
		accountId: string,
		range: DateRange & { strategy?: string },
	): Promise<BankTransaction[]> {
		this.ranges.push({
			from: range.from,
			to: range.to,
			strategy: range.strategy,
		});
		if (accountId !== "eb_main") return [];
		if (this.#o.lines) return this.#o.lines;
		const out: BankTransaction[] = [];
		for (let d = "2026-08-15", i = 0; d <= TODAY; d = addDays(d, 7), i++)
			out.push(
				line({
					id: `eb-tx-${i}`,
					bookingDate: d,
					amountCents: -(1_200 + i * 9),
					description: `CARD GREEN GROCER ${i}`,
					merchant: "Green Grocer",
					mcc: "5411",
				}),
			);
		return out;
	}
	async consent() {
		return { status: "active" as const, validUntil: null, aspsp: null };
	}
	async startAuth() {
		return { url: "https://bank.example/auth" };
	}
	async completeAuth() {
		if (this.#o.failAuth) throw new Error("bad code");
		const session: StoredSession = {
			sessionId: `eb-${this.#me.owner}`,
			aspsp: { name: "Example Bank", country: "GB" },
			validUntil: new Date(NOW.getTime() + 180 * 86_400_000).toISOString(),
			accounts: [],
			createdAt: NOW.toISOString(),
			status: "active",
		};
		await saveSession(this.#me, "enablebanking", session);
		return this.consent();
	}
}

/** A booked line of the account of FakeEnableBanking. */
export const line = (
	t: Pick<BankTransaction, "id" | "bookingDate" | "amountCents"> &
		Partial<BankTransaction>,
): BankTransaction => ({
	accountId: "eb_main",
	valueDate: t.bookingDate,
	currency: "GBP",
	description: "",
	counterparty: null,
	merchant: "",
	status: "booked",
	internalTransfer: false,
	...t,
});
