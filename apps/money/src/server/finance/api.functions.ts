// The server functions the screens call: one per FinanceService method, same input (zod), the owner
// taken from the session. Reads are GET, writes POST.
//
//   import { getToday, categorize } from "#/server/finance/api.functions";
//   const today = await getToday();
//   await categorize({ data: { txId, category: "EATING_OUT", always: true } });

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { shownFor } from "#/finance/contract";
import { engine, writtenTwice } from "#/finance/engine";
import { server } from "#/server/app.server";

import { bankStatus, providerKind } from "./bank.server";
import { psuOf } from "./client-ip";
import { unallocatedOf } from "./plans";
import { financeOf } from "./service.server";
import * as v from "./validate";

const me = async () => server.as(currentOwner());
const svc = async () => financeOf(await me());

// ---- reads

export const getToday = createServerFn({ method: "GET" }).handler(async () =>
	(await svc()).today(),
);

export const getMonth = createServerFn({ method: "GET" })
	.validator(v.monthArg)
	.handler(async ({ data }) => (await svc()).month(data.month));

export const getGoals = createServerFn({ method: "GET" }).handler(async () =>
	(await svc()).goals(),
);

export const getRecurring = createServerFn({ method: "GET" }).handler(
	async () => (await svc()).recurring(),
);

export const getReview = createServerFn({ method: "GET" })
	.validator(v.monthArg)
	.handler(async ({ data }) => (await svc()).review(data.month));

export const getWeekly = createServerFn({ method: "GET" }).handler(async () =>
	(await svc()).weekly(),
);

export const canIAfford = createServerFn({ method: "GET" })
	.validator(v.affordQuery)
	.handler(async ({ data }) => (await svc()).canIAfford(data));

export const listTransactions = createServerFn({ method: "GET" })
	.validator(v.transactionQuery.default({}))
	.handler(async ({ data }) => (await svc()).transactions(data));

/** What is theirs and what is not to show (a loan, zakat, meal vouchers): for the screens whose own
 * read does not say it. */
export const getShown = createServerFn({ method: "GET" }).handler(async () => {
	const s = await (await svc()).snapshot();
	return { ...shownFor(s.settings), written: s.provider === "none" };
});

/** Everything the Settings screen needs in one call. */
export const getSettingsBundle = createServerFn({ method: "GET" }).handler(
	async () => {
		const caller = await me();
		const s = await financeOf(caller).snapshot();
		const status = await bankStatus(caller);
		const plan = engine.planFor(s, engine.monthOf(s, s.today).month);
		return {
			settings: s.settings,
			shown: shownFor(s.settings),
			plans: s.plans,
			accounts: s.accounts,
			/** in another currency: shown, never added to the others */
			otherAccounts: s.foreign.accounts,
			consent: s.consent,
			provider: s.provider,
			/** the keys of a bank are here: it can be connected from Settings */
			canConnect: providerKind() !== "none",
			lastSyncAt: s.lastSyncAt,
			expected: s.expected,
			manual: s.manual,
			/** what they wrote and their bank brought too: both count until they choose */
			twice: writtenTwice(s),
			/** the plan in force this month: expected pay minus envelopes, savings and loan targets;
			 * negative when the plan promises more than the pay */
			unallocatedCents: unallocatedOf(plan),
			isDemo: s.provider === "mock",
			/** the bank sends the person back to a web address: this computer alone has none */
			online: server.config.baseUrl(getRequest()).startsWith("https:"),
			/** the bank to connect, as the server is set up ("Connect Revolut"); null on the demo bank or
			 * when none is chosen */
			bank: status.bank,
			/** the last sync failed: a sentence for the person, null when it went through */
			lastError: status.lastError,
		};
	},
);

// ---- writes

export const categorize = createServerFn({ method: "POST" })
	.validator(v.categorizeInput)
	.handler(async ({ data }) => (await svc()).categorize(data));

export const setNote = createServerFn({ method: "POST" })
	.validator(v.setNoteInput)
	.handler(async ({ data }) => (await svc()).setNote(data));

export const setPocket = createServerFn({ method: "POST" })
	.validator(v.setPocketInput)
	.handler(async ({ data }) => (await svc()).setPocket(data));

export const markDebtRepayment = createServerFn({ method: "POST" })
	.validator(v.markDebtInput)
	.handler(async ({ data }) => (await svc()).markDebtRepayment(data));

export const setExceptional = createServerFn({ method: "POST" })
	.validator(v.setExceptionalInput)
	.handler(async ({ data }) => (await svc()).setExceptional(data));

export const sayPay = createServerFn({ method: "POST" })
	.validator(v.sayPayInput)
	.handler(async ({ data }) => (await svc()).sayPay(data));

export const updatePlan = createServerFn({ method: "POST" })
	.validator(v.updatePlanInput)
	.handler(async ({ data }) => (await svc()).updatePlan(data));

export const moveBudget = createServerFn({ method: "POST" })
	.validator(v.moveBudgetInput)
	.handler(async ({ data }) => (await svc()).moveBudget(data));

export const recordManual = createServerFn({ method: "POST" })
	.validator(v.manualInput)
	.handler(async ({ data }) => (await svc()).recordManual(data));

export const deleteManual = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).deleteManual(data.id));

export const editLine = createServerFn({ method: "POST" })
	.validator(v.editLineInput)
	.handler(async ({ data }) => (await svc()).editLine(data));

export const removeLines = createServerFn({ method: "POST" })
	.validator(v.removeLinesInput)
	.handler(async ({ data }) => (await svc()).removeLines(data));

export const sayBalance = createServerFn({ method: "POST" })
	.validator(v.sayBalanceInput)
	.handler(async ({ data }) => (await svc()).sayBalance(data));

export const setGoal = createServerFn({ method: "POST" })
	.validator(v.goalInput)
	.handler(async ({ data }) => (await svc()).setGoal(data));

export const archiveGoal = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).archiveGoal(data.id));

export const addExpected = createServerFn({ method: "POST" })
	.validator(v.expectedInput)
	.handler(async ({ data }) => (await svc()).addExpected(data));

export const deleteExpected = createServerFn({ method: "POST" })
	.validator(v.idInput)
	.handler(async ({ data }) => (await svc()).deleteExpected(data.id));

export const setAccountRole = createServerFn({ method: "POST" })
	.validator(v.accountRoleInput)
	.handler(async ({ data }) => (await svc()).setAccountRole(data));

export const updateSettings = createServerFn({ method: "POST" })
	.validator(v.settingsPatch)
	.handler(async ({ data }) => (await svc()).updateSettings(data));

export const answerReview = createServerFn({ method: "POST" })
	.validator(v.reviewAnswerInput)
	.handler(async ({ data }) => (await svc()).answerReview(data));

export const dismissNudge = createServerFn({ method: "POST" })
	.validator(v.keyInput)
	.handler(async ({ data }) => (await svc()).dismissNudge(data.key));

/** "Sync now" in Settings: an attended bank access (PSU headers), outside the 4-a-day budget. */
export const syncNow = createServerFn({ method: "POST" })
	.validator(z.object({}).optional())
	.handler(async () => {
		const { ipAddress, userAgent } = psuOf(getRequest());
		return (await svc()).syncNow({ attended: { ipAddress, userAgent } });
	});
