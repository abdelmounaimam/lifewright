// Every tool of the connector, built for one person: what is not theirs (a loan, zakat, meal vouchers) is
// in no tool, argument nor sentence. To add one: write it in tools/ (one file per family) as a function
// of the Kit and put it in toolsWith. mcp.test.ts checks names, count and descriptions; parity.ts maps
// every write of the FinanceService to its tool (or says why it stays in the app). Few tools, high level:
// the model chooses better among 14 than among 37.
//
// sync_now is left out on purpose: a call from Claude is not the person in front of the bank (no PSU
// headers), so it would spend one of the 4 unattended PSD2 accesses a day the background sync already
// uses. "Sync now" stays a button in Settings.

import { shownFor } from "#/finance/contract";
import { type Me, styleOf } from "#/server/finance/me";
import { financeOf } from "#/server/finance/service.server";

import module from "../../../module.json" with { type: "json" };
import { fail, type MoneyTool } from "./define";
import { getMonth, searchTransactions } from "./tools/month";
import { canIAfford, getOverview } from "./tools/overview";
import { getPlanAndRules } from "./tools/plan";
import { type Kit, kitOf } from "./tools/present";
import { getGoals, getRecurring, getTrends, getZakat } from "./tools/progress";
import { getStatus } from "./tools/status";
import { categorize, recordManual, setGoal, updatePlan } from "./tools/writes";

/** A FinanceError (an unknown month, goal or transaction) is written for the person: the model gets it as
 * a refusal it can relay. Anything else goes on to the frame (logged, generic answer). */
const relayFinanceErrors = (t: MoneyTool): MoneyTool => ({
	...t,
	run: async (args, me) => {
		try {
			return await t.run(args, me);
		} catch (err) {
			if (err instanceof Error && err.name === "FinanceError")
				return fail(err.message);
			throw err;
		}
	},
});

export const toolsWith = (k: Kit): MoneyTool[] =>
	[
		// decide now
		getOverview(k),
		canIAfford(k),
		// understand
		getMonth(k),
		searchTransactions(k),
		getTrends(k),
		// move forward
		getGoals(k),
		getRecurring(k),
		...(k.shown.zakat ? [getZakat(k)] : []),
		getPlanAndRules(k),
		// adjust (writes)
		categorize(k),
		updatePlan(k),
		recordManual(k),
		setGoal(k),
		// connection check
		getStatus(k),
	].map(relayFinanceErrors);

/** The tools of the person who is asking. */
export async function toolsFor(me: Me): Promise<MoneyTool[]> {
	const svc = financeOf(me);
	return toolsWith(
		kitOf({
			svc,
			shown: shownFor(await svc.settings()),
			app: module.name,
			today: me.today,
			style: styleOf(me),
		}),
	);
}
