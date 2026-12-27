// Database rows to contract types.

import type { CategoryCode } from "#/bank/categorize";
import { isWritten } from "#/bank/written";
import type {
	finAccounts,
	finExpectedEvents,
	finGoals,
	finManualEntries,
	finPlanVersions,
	finTransactions,
} from "#/db/schema";
import type {
	AccountRole,
	AccountRow,
	ExpectedEvent,
	Goal,
	GoalKind,
	ManualEntry,
	ManualKind,
	PlanLine,
	PlanVersion,
	TxRow,
} from "#/finance/contract";
import { planFor } from "#/finance/engine/ledger";
import { envelopeOf } from "#/finance/envelopes";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

export function toTxRow(r: Row<typeof finTransactions>): TxRow {
	const category = r.category as CategoryCode;
	return {
		id: r.id,
		accountId: r.accountId,
		bookingDate: r.bookingDate,
		valueDate: r.valueDate,
		amountCents: r.amountCents,
		currency: r.currency,
		description: r.description,
		counterparty: r.counterparty,
		merchant: r.merchant,
		...(r.mcc ? { mcc: r.mcc } : {}),
		status: r.status,
		internalTransfer: r.internalTransfer,
		category,
		envelope: envelopeOf(category),
		confidence: r.confidence,
		userCategorized: r.userCategorized,
		note: r.note,
		...(r.pocketId ? { pocketId: r.pocketId } : {}),
		exceptional: r.exceptional,
		isSalary: r.isSalary,
		isDebtRepayment: r.isDebtRepayment,
		...(r.debtUserSet && { debtUserSet: true }),
		...(isWritten(r) ? { writtenAt: r.createdAt.toISOString() } : {}),
	};
}

export function toAccountRow(r: Row<typeof finAccounts>): AccountRow {
	return {
		id: r.id,
		provider: r.provider as AccountRow["provider"],
		name: r.name,
		iban: r.iban,
		currency: r.currency,
		type: r.type,
		role: r.role as AccountRole,
		balanceCents: r.balanceCents,
		availableCents: r.availableCents,
	};
}

export function toPlan(r: Row<typeof finPlanVersions>): PlanVersion {
	return {
		id: r.id,
		effectiveMonth: r.effectiveMonth,
		lines: r.lines as PlanLine[],
		savingsTargetCents: r.savingsTargetCents,
		debtTargetCents: r.debtTargetCents,
		expectedNetCents: r.expectedNetCents,
		reason: r.reason,
		createdAt: r.createdAt.toISOString(),
		kind: r.kind,
	};
}

export function toGoal(r: Row<typeof finGoals>): Goal {
	return {
		id: r.id,
		kind: r.kind as GoalKind,
		name: r.name,
		targetCents: r.targetCents,
		targetDay: r.targetDay,
		accountId: r.accountId,
		manualCents: r.manualCents,
		activeFrom: r.activeFrom,
		priority: r.priority,
		note: r.note,
		archived: r.archived,
	};
}

export function toManual(r: Row<typeof finManualEntries>): ManualEntry {
	return {
		id: r.id,
		kind: r.kind as ManualKind,
		day: r.day,
		amountCents: r.amountCents,
		label: r.label,
		envelope: r.envelope as ManualEntry["envelope"],
		note: r.note,
	};
}

export function toExpected(r: Row<typeof finExpectedEvents>): ExpectedEvent {
	return {
		id: r.id,
		direction: r.direction,
		day: r.day,
		amountCents: r.amountCents,
		label: r.label,
		exceptional: r.exceptional,
		matchedTxId: r.matchedTxId,
	};
}

/** Plans in the order the engine reads them: by effective month, then creation. */
export function sortPlans(plans: PlanVersion[]): PlanVersion[] {
	return [...plans].sort(
		(a, b) =>
			a.effectiveMonth.localeCompare(b.effectiveMonth) ||
			a.createdAt.localeCompare(b.createdAt),
	);
}

/** The version in force for `month`, by the engine's one rule (planFor); null when there is no plan. */
export function planAt(
	plans: PlanVersion[],
	month: string,
): PlanVersion | null {
	return plans.length ? planFor(plans, month) : null;
}
