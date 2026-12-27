// What a screen can change: the server functions of src/server/finance/api.functions.ts, called with
// their plain arguments. A write goes through useWrite of the frame (busy, toast, undo, reload):
//
//   const { run, busy } = useWrite();
//   await run(() => actions.archiveGoal(id), { success: "Goal archived" });

import * as api from "#/server/finance/api.functions";

/** The input a server function takes. */
type Input<F> = F extends (o: { data: infer D }) => unknown ? D : never;

export const actions = {
	canIAfford: (data: Input<typeof api.canIAfford>) => api.canIAfford({ data }),
	listTransactions: (data: Input<typeof api.listTransactions>) =>
		api.listTransactions({ data }),
	categorize: (data: Input<typeof api.categorize>) => api.categorize({ data }),
	setNote: (data: Input<typeof api.setNote>) => api.setNote({ data }),
	setPocket: (data: Input<typeof api.setPocket>) => api.setPocket({ data }),
	markDebtRepayment: (data: Input<typeof api.markDebtRepayment>) =>
		api.markDebtRepayment({ data }),
	sayPay: (data: Input<typeof api.sayPay>) => api.sayPay({ data }),
	setExceptional: (data: Input<typeof api.setExceptional>) =>
		api.setExceptional({ data }),
	updatePlan: (data: Input<typeof api.updatePlan>) => api.updatePlan({ data }),
	moveBudget: (data: Input<typeof api.moveBudget>) => api.moveBudget({ data }),
	recordManual: (data: Input<typeof api.recordManual>) =>
		api.recordManual({ data }),
	editLine: (data: Input<typeof api.editLine>) => api.editLine({ data }),
	removeLines: (ids: string[]) => api.removeLines({ data: { ids } }),
	deleteManual: (id: string) => api.deleteManual({ data: { id } }),
	sayBalance: (data: Input<typeof api.sayBalance>) => api.sayBalance({ data }),
	setGoal: (data: Input<typeof api.setGoal>) => api.setGoal({ data }),
	archiveGoal: (id: string) => api.archiveGoal({ data: { id } }),
	addExpected: (data: Input<typeof api.addExpected>) =>
		api.addExpected({ data }),
	deleteExpected: (id: string) => api.deleteExpected({ data: { id } }),
	setAccountRole: (data: Input<typeof api.setAccountRole>) =>
		api.setAccountRole({ data }),
	updateSettings: (data: Input<typeof api.updateSettings>) =>
		api.updateSettings({ data }),
	answerReview: (data: Input<typeof api.answerReview>) =>
		api.answerReview({ data }),
	dismissNudge: (key: string) => api.dismissNudge({ data: { key } }),
	syncNow: () => api.syncNow({ data: {} }),
	/** every plan version: the plan editor fills its form from the one in force at its start month */
	plans: () => api.getSettingsBundle().then((b) => b.plans),
};
