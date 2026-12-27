// Parity between the app and the MCP server. The screens and the tools call the same FinanceService
// (src/finance/contract.ts), so what Claude or ChatGPT changes is what the app shows.
// - SERVICE_METHODS lists every method of the contract (the type forces one entry per method, no
//   more): parity.test.ts refuses a tool that calls anything else.
// - WRITES maps every write to the tool that does it, or says why it stays in the app.
// - READS maps every screen to the tools that give the same numbers.

import type { FinanceService } from "#/finance/contract";

export const SERVICE_METHODS = {
	snapshot: "read",
	today: "read",
	month: "read",
	goals: "read",
	recurring: "read",
	review: "read",
	weekly: "read",
	canIAfford: "read",
	transactions: "read",
	settings: "read",
	plans: "read",
	accounts: "read",
	categorize: "write",
	setNote: "write",
	setPocket: "write",
	markDebtRepayment: "write",
	setExceptional: "write",
	updatePlan: "write",
	moveBudget: "write",
	recordManual: "write",
	sayPay: "write",
	deleteManual: "write",
	editLine: "write",
	removeLines: "write",
	importLines: "write",
	sayBalance: "write",
	setGoal: "write",
	archiveGoal: "write",
	addExpected: "write",
	deleteExpected: "write",
	setAccountRole: "write",
	updateSettings: "write",
	answerReview: "write",
	dismissNudge: "write",
	syncNow: "write",
} as const satisfies { [K in keyof FinanceService]: "read" | "write" };

export type ServiceMethod = keyof typeof SERVICE_METHODS;
export type WriteMethod = {
	[K in ServiceMethod]: (typeof SERVICE_METHODS)[K] extends "write" ? K : never;
}[ServiceMethod];

export type Parity = { tool: string } | { appOnly: string };

export const WRITES: Record<WriteMethod, Parity> = {
	categorize: { tool: "categorize" },
	setNote: { tool: "categorize" },
	setPocket: { tool: "categorize" },
	markDebtRepayment: { tool: "categorize" },
	setExceptional: { tool: "categorize" },
	sayPay: { tool: "categorize" },
	updatePlan: { tool: "update_plan" },
	moveBudget: { tool: "update_plan" },
	recordManual: { tool: "record_manual" },
	addExpected: { tool: "record_manual" },
	editLine: { tool: "edit_line" },
	removeLines: { tool: "edit_line" },
	importLines: { tool: "import_lines" },
	sayBalance: { tool: "say_balance" },
	setGoal: { tool: "set_goal" },
	deleteManual: {
		appOnly:
			"money held elsewhere and cash repayments: done in Settings, where they see the entry they remove (an expense or an income goes with edit_line)",
	},
	deleteExpected: {
		appOnly: "a delete: done in Settings, where they see the entry they remove",
	},
	archiveGoal: {
		appOnly:
			"hides a goal and its history from every screen: done on the Goals screen",
	},
	setAccountRole: {
		appOnly:
			"one-time setup that decides which balance is the emergency fund: done in Settings with the accounts in view",
	},
	// a month's meal vouchers, and a pay that did not come (say_balance): payday, buffer, the usual vouchers,
	// hourly pay, the loan and the rules are set once in Settings (get_plan_and_rules reads them)
	updateSettings: { tool: "update_plan" },
	answerReview: {
		appOnly:
			"the review's 'worth it?' answers are taps on the Review screen; in a conversation the review runs on get_month and get_trends",
	},
	dismissNudge: {
		appOnly:
			"a tap on a nudge card: the model never hides a nudge on their behalf",
	},
	syncNow: {
		appOnly:
			"a call from Claude or ChatGPT is not attended (no PSU headers): it would spend one of the 4 unattended PSD2 accesses a day the background sync uses",
	},
};

/** Every screen and the tools that give its numbers. */
export const READS: Record<string, string[]> = {
	"Today (/)": ["get_overview"],
	"Month (/month)": ["get_month", "get_plan_and_rules", "can_i_afford"],
	"Activity (/transactions)": ["search_transactions"],
	"Goals (/goals)": ["get_goals", "get_zakat", "get_recurring"],
	"Review (/review)": ["get_trends", "get_month", "get_goals"],
	"Settings (/settings)": ["get_plan_and_rules", "get_status"],
};
