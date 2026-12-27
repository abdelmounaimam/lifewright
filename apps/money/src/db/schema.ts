// The tables of the migrations, described for typed queries. A new table is two edits: its CREATE TABLE in
// the next numbered migration, its description here. src/db/db.test.ts fails until both agree.

import {
	bigint,
	bigserial,
	boolean,
	index,
	jsonb,
	pgSchema,
	primaryKey,
	real,
	integer,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("money");

const ts = (name: string) =>
	timestamp(name, { withTimezone: true, mode: "date" });

/** An amount in the smallest unit of the currency. */
const cents = (name: string) => bigint(name, { mode: "number" });

export const finAccounts = db.table(
	"fin_accounts",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		provider: text("provider").notNull(),
		name: text("name").notNull(),
		iban: text("iban"),
		currency: text("currency").notNull(),
		type: text("type").$type<"current" | "savings" | "pocket">().notNull(),
		role: text("role").notNull().default("other"),
		balanceCents: cents("balance_cents").notNull().default(0),
		availableCents: cents("available_cents"),
		balanceAsOf: text("balance_as_of"),
		createdAt: ts("created_at").notNull().defaultNow(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.id] })],
);

export const finTransactions = db.table(
	"fin_transactions",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		accountId: text("account_id").notNull(),
		bookingDate: text("booking_date").notNull(),
		valueDate: text("value_date").notNull(),
		amountCents: cents("amount_cents").notNull(),
		currency: text("currency").notNull(),
		description: text("description").notNull(),
		counterparty: text("counterparty"),
		merchant: text("merchant").notNull(),
		merchantKey: text("merchant_key").notNull(),
		mcc: text("mcc"),
		status: text("status").$type<"booked" | "pending">().notNull(),
		internalTransfer: boolean("internal_transfer").notNull().default(false),
		category: text("category").notNull(),
		confidence: real("confidence").notNull().default(0),
		userCategorized: boolean("user_categorized").notNull().default(false),
		note: text("note"),
		/** the pocket the person picked for a move the line does not name (pockets.ts), a fin_accounts id */
		pocketId: text("pocket_id"),
		exceptional: boolean("exceptional").notNull().default(false),
		isSalary: boolean("is_salary").notNull().default(false),
		isDebtRepayment: boolean("is_debt_repayment").notNull().default(false),
		debtUserSet: boolean("debt_user_set").notNull().default(false),
		createdAt: ts("created_at").notNull().defaultNow(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.owner, t.id] }),
		index("fin_transactions_owner_day_idx").on(t.owner, t.bookingDate, t.id),
		index("fin_transactions_owner_merchant_idx").on(t.owner, t.merchantKey),
		index("fin_transactions_owner_account_day_idx").on(
			t.owner,
			t.accountId,
			t.bookingDate,
		),
	],
);

export const finDailyBalances = db.table(
	"fin_daily_balances",
	{
		owner: text("owner").notNull(),
		accountId: text("account_id").notNull(),
		day: text("day").notNull(),
		amountCents: cents("amount_cents").notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.accountId, t.day] })],
);

export const finMerchantRules = db.table(
	"fin_merchant_rules",
	{
		owner: text("owner").notNull(),
		merchantKey: text("merchant_key").notNull(),
		category: text("category").notNull(),
		/** 'person', or 'assistant' when it sorted the lines of a file: never over the person's */
		source: text("source").notNull().default("person"),
		createdAt: ts("created_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.merchantKey] })],
);

export const finPlanVersions = db.table(
	"fin_plan_versions",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		effectiveMonth: text("effective_month").notNull(),
		lines: jsonb("lines")
			.$type<{ envelope: string; amountCents: number }[]>()
			.notNull(),
		savingsTargetCents: cents("savings_target_cents").notNull(),
		debtTargetCents: cents("debt_target_cents").notNull(),
		expectedNetCents: cents("expected_net_cents").notNull(),
		reason: text("reason").notNull(),
		/** what wrote it: a plan change, a one-off move, or the way back after a move */
		kind: text("kind")
			.$type<"plan" | "move" | "move_revert">()
			.notNull()
			.default("plan"),
		createdAt: ts("created_at").notNull().defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.owner, t.id] }),
		index("fin_plan_versions_owner_month_idx").on(
			t.owner,
			t.effectiveMonth,
			t.createdAt,
		),
	],
);

export const finSettings = db.table("fin_settings", {
	owner: text("owner").primaryKey(),
	value: jsonb("value").$type<unknown>().notNull(),
	updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const finGoals = db.table(
	"fin_goals",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		kind: text("kind").notNull(),
		name: text("name").notNull(),
		targetCents: cents("target_cents").notNull(),
		targetDay: text("target_day"),
		accountId: text("account_id"),
		manualCents: cents("manual_cents").notNull().default(0),
		activeFrom: text("active_from"),
		priority: integer("priority").notNull().default(10),
		note: text("note"),
		archived: boolean("archived").notNull().default(false),
		createdAt: ts("created_at").notNull().defaultNow(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.id] })],
);

export const finManualEntries = db.table(
	"fin_manual_entries",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		kind: text("kind").notNull(),
		day: text("day").notNull(),
		amountCents: cents("amount_cents").notNull(),
		label: text("label").notNull(),
		envelope: text("envelope"),
		note: text("note"),
		createdAt: ts("created_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.id] })],
);

export const finExpectedEvents = db.table(
	"fin_expected_events",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		direction: text("direction").$type<"in" | "out">().notNull(),
		day: text("day").notNull(),
		amountCents: cents("amount_cents").notNull(),
		label: text("label").notNull(),
		exceptional: boolean("exceptional").notNull().default(false),
		matchedTxId: text("matched_tx_id"),
		/** its match set `exceptional` on the transaction: deleting the event sets it back */
		setExceptional: boolean("set_exceptional").notNull().default(false),
		createdAt: ts("created_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.id] })],
);

export const finMonthCloses = db.table(
	"fin_month_closes",
	{
		owner: text("owner").notNull(),
		month: text("month").notNull(),
		data: jsonb("data").$type<unknown>().notNull(),
		closedAt: ts("closed_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.month] })],
);

export const finReviewAnswers = db.table(
	"fin_review_answers",
	{
		owner: text("owner").notNull(),
		month: text("month").notNull(),
		envelope: text("envelope").notNull(),
		worthIt: text("worth_it").$type<"more" | "same" | "less">().notNull(),
		answeredAt: ts("answered_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.month, t.envelope] })],
);

export const finNudgeLog = db.table(
	"fin_nudge_log",
	{
		owner: text("owner").notNull(),
		key: text("key").notNull(),
		firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
		pushedAt: ts("pushed_at"),
		dismissedAt: ts("dismissed_at"),
	},
	(t) => [primaryKey({ columns: [t.owner, t.key] })],
);

export const finTrajectory = db.table(
	"fin_trajectory",
	{
		owner: text("owner").notNull(),
		month: text("month").notNull(),
		netWorthCents: cents("net_worth_cents").notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.month] })],
);

export const finSyncRuns = db.table(
	"fin_sync_runs",
	{
		id: bigserial("id", { mode: "number" }).primaryKey(),
		owner: text("owner").notNull(),
		provider: text("provider").notNull(),
		mode: text("mode")
			.$type<"unattended" | "attended" | "backfill">()
			.notNull(),
		startedAt: ts("started_at").notNull().defaultNow(),
		finishedAt: ts("finished_at"),
		ok: boolean("ok"),
		errorCode: text("error_code"),
		errorMessage: text("error_message"),
		added: integer("added").notNull().default(0),
		updated: integer("updated").notNull().default(0),
	},
	(t) => [index("fin_sync_runs_owner_started_idx").on(t.owner, t.startedAt)],
);

export const finBankSessions = db.table("fin_bank_sessions", {
	owner: text("owner").primaryKey(),
	provider: text("provider").notNull(),
	session: jsonb("session").$type<unknown>().notNull(),
	updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const finJobs = db.table(
	"fin_jobs",
	{
		owner: text("owner").notNull(),
		key: text("key").notNull(),
		ranAt: ts("ran_at").notNull().defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.key] })],
);

export const finLeases = db.table(
	"fin_leases",
	{
		owner: text("owner").notNull(),
		name: text("name").notNull(),
		holder: text("holder").notNull(),
		until: ts("until").notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.name] })],
);

export const tables = {
	finAccounts,
	finTransactions,
	finDailyBalances,
	finMerchantRules,
	finPlanVersions,
	finSettings,
	finGoals,
	finManualEntries,
	finExpectedEvents,
	finMonthCloses,
	finReviewAnswers,
	finNudgeLog,
	finTrajectory,
	finSyncRuns,
	finBankSessions,
	finJobs,
	finLeases,
};
