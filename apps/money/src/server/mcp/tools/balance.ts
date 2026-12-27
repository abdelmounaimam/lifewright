// say_balance: without a bank, the figures start from what the person says is on their account. The tool is
// not there once a bank is connected: it says so itself.

import { z } from "zod";

import { data, defineTool, fail, WRITE } from "../define";
import { DAY, overviewSummary } from "./overview";
import type { Kit } from "./present";

export const sayBalance = (k: Kit) => {
	const { units, toCents, money, onDay, svc, today, currency, shown } = k;
	return defineTool({
		name: "say_balance",
		title: "Say what is on the account",
		description: `What is on the account they pay from, as they read it in their bank's app: every figure starts from it, and from what is written after it. One thing to ask with it, on a pay day and the three days after: is the pay of that day in it, yes or no: pay_in_it, never your guess. Without an answer the pay is taken as in it, the lower figure. What must still leave the account before their next pay is worked out from the home${shown.repays ? ", the loan" : ""} and the lines they told: the answer says which charges are in it, read it to them; still_to_leave is for who says it otherwise. did_not_leave: when they answer that a charge the app waited for did not leave. Said again, the last one counts: do it when get_overview says the figure is an estimate, after a file, or whenever they give one. The difference with what was written shows in Month as not written down: that is normal, never a reproach. pay_did_not_come: when they answer that their last pay did not come. Amounts in ${currency}. Say in one line what you will write and wait for their clear yes.`,
		inputSchema: {
			balance: z
				.number()
				.finite()
				.optional()
				.describe(
					"negative when the account is below zero; left out to say more about the last one",
				),
			still_to_leave: z
				.number()
				.finite()
				.min(0)
				.nullable()
				.optional()
				.describe(
					"only when they say it: what must still leave it before the next pay, 0 when nothing does; null takes back what they said",
				),
			pay_in_it: z
				.boolean()
				.optional()
				.describe(
					"on a pay day or the three days after, or this month's pay when nobody knows its day: true when it is in the balance already, false when it is still to come",
				),
			home_day: z
				.number()
				.int()
				.min(1)
				.max(31)
				.optional()
				.describe(
					"the day of the month their rent or mortgage leaves, when they say it; a line of it says it too",
				),
			date: DAY.optional().describe("the day of that balance; default today"),
			pay_did_not_come: z
				.boolean()
				.optional()
				.describe(
					"true: the pay of the last pay day did not come, and none is expected before the next one",
				),
			did_not_leave: z
				.object({ charge: z.string().max(200), day: DAY })
				.optional()
				.describe(
					"as the answer_with of the question gives it: that charge did not leave the account, it is no longer taken off",
				),
		},
		annotations: WRITE,
		run: async (args) => {
			const parts: string[] = [];
			const more =
				args.pay_in_it !== undefined ||
				args.home_day !== undefined ||
				args.did_not_leave !== undefined ||
				args.still_to_leave !== undefined;
			if (args.balance === undefined && !args.pay_did_not_come && !more)
				return fail("Say what is on the account: balance.");
			if (args.pay_did_not_come) {
				await svc.updateSettings({ payday: { settledDay: today } });
				parts.push(
					"Noted: the last pay did not come, and none is expected before the next pay day.",
				);
			}
			if (args.balance !== undefined || more) {
				const b = await svc.sayBalance({
					...(args.balance !== undefined && {
						cents: Math.sign(args.balance) * toCents(Math.abs(args.balance)),
					}),
					day: args.date,
					toLeaveCents:
						args.still_to_leave == null
							? args.still_to_leave
							: toCents(args.still_to_leave),
					payIn: args.pay_in_it,
					homeDay: args.home_day,
					...(args.did_not_leave && {
						notLeft: {
							what: args.did_not_leave.charge,
							day: args.did_not_leave.day,
						},
					}),
				});
				parts.push(
					`Saved: ${money(b.cents)} on the account ${onDay(b.day)}${b.payIn === undefined ? "" : b.payIn ? ", the pay of these days in it" : ", the pay of these days still to come"}.`,
				);
			}
			const v = await svc.today();
			if (v.balance && !v.needsBalance)
				parts.push(
					`Counted as still to leave it before the next pay: ${money(v.balance.toLeaveCents)}. ${v.balance.toLeaveFrom}`,
				);
			if (!v.needsBalance) parts.push(overviewSummary(k, v));
			return data(parts.join(" "), {
				...(!v.needsBalance && {
					until_month_ends: units(v.safeToSpend.periodCents),
					per_day: units(v.safeToSpend.perDayCents),
				}),
				...(v.balance && { still_to_leave: units(v.balance.toLeaveCents) }),
				lasts_until: v.lastsUntil ?? null,
			});
		},
	});
};
