// Wins: W1 to W7, what went well, said once.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Nudge } from "../../contract";
import { envelopeStatuses, FLEXIBLE } from "../budget";
import { closeMonth, closingNetWorth, pastMonths } from "../close";
import type { Ctx } from "../context";
import { debtView } from "../debt";
import { monthNumbers } from "../month-view";
import { firstLevelTarget } from "../safe-to-spend";
import { n } from "./make";

export function winRules(c: Ctx): Nudge[] {
	const out: Nudge[] = [];
	const today = c.s.today;
	const ago = addDays(today, -45);
	const target = firstLevelTarget(c);
	const em = c.balances.emergency(today);
	if (em >= target && c.balances.emergency(addDays(today, -30)) < target)
		out.push(
			n(
				"W1",
				"W1",
				"good",
				"Emergency fund reached",
				`Emergency fund of ${c.say.whole(target)} reached. A surprise no longer turns into debt.`,
				[],
				true,
			),
		);
	const b = c.s.settings.loan;
	const debt = debtView(c);
	const before = c.balances.repaidBy(ago);
	if (!debt) {
		// no loan: nothing to repay
	} else if (
		debt.leftCents === 0 &&
		before < b.initialCents &&
		debt.repaidCents > 0
	) {
		const nw = c.balances.netWorth(today);
		// only the month it turns positive: never once a closed month already ended above zero
		const firstTime =
			!c.written &&
			nw > 0 &&
			c.cal.months
				.filter((x) => x.end < c.current.start)
				.every((x) => closingNetWorth(c, x) <= 0);
		out.push(
			n(
				"W3",
				"W3",
				"good",
				"Debt repaid",
				`Debt to ${c.loan} repaid: ${c.say.money(b.initialCents)} in full.${firstTime ? " Your net worth is positive for the first time since tracking began." : ""}`,
				[],
				true,
			),
		);
	} else
		for (const q of [0.75, 0.5, 0.25]) {
			const mark = b.initialCents * q;
			if (debt.repaidCents >= mark && before < mark) {
				const share = debt.repaidCents / b.initialCents;
				out.push(
					n(
						"W2",
						`W2:${q}`,
						"good",
						`${c.say.pct(share)} repaid`,
						// the real share, as on the star; the mark it just passed only when it differs
						`${c.say.pct(share) === c.say.pct(0.5) ? "Half" : c.say.pct(share)} of the debt to ${c.loan} is repaid: ${c.say.money(debt.repaidCents)} of ${c.say.money(b.initialCents)}${c.say.pct(share) === c.say.pct(q) ? "" : `, past the ${c.say.pct(q)} mark`}.`,
						[],
						true,
					),
				);
				break;
			}
		}
	// last month's wins, shown during the first two weeks of the new month
	const m = c.current;
	const prev = pastMonths(c, 12);
	const last = prev[0];
	// net worth is read at month end (closingNetWorth, as the history), never day to day
	if (last && prev[1] && daysBetween(m.start, today) <= 14) {
		const nw = closingNetWorth(c, last);
		if (nw > 0 && closingNetWorth(c, prev[1]) <= 0) {
			let first = today;
			for (const t of c.s.transactions)
				if (t.bookingDate < first) first = t.bookingDate;
			const start = c.balances.netWorth(first);
			// a start already above zero says nothing of the way back: the month before does
			const since =
				start <= 0
					? `${c.say.signedWhole(start)} at the start of tracking`
					: `${c.say.signedWhole(closingNetWorth(c, prev[1]))} at the end of ${c.say.monthName(prev[1].key, false)}`;
			out.push(
				n(
					"W4",
					"W4",
					"good",
					"Net worth positive",
					`Net worth positive at the end of ${c.say.monthName(last.key, false)}: ${c.say.signedWhole(nw)}. It was ${since}.`,
					[],
					true,
				),
			);
		}
	}
	if (last && daysBetween(m.start, today) <= 14 && last.payday) {
		const lastNum = monthNumbers(c, last);
		const rates = prev
			.filter((p) => p.payday)
			.map((p) => monthNumbers(c, p).rate);
		if (
			rates.length >= 3 &&
			lastNum.rate > 0 &&
			lastNum.rate >= Math.max(...rates)
		)
			out.push(
				n(
					"W5",
					`W5:${last.key}`,
					"good",
					"Best month so far",
					`Best month so far: ${c.say.pct(lastNum.rate)} set aside in ${c.say.monthName(last.key, false)}.`,
					[],
					true,
				),
			);
		const envs = envelopeStatuses(c, last).filter((e) =>
			FLEXIBLE.includes(e.envelope),
		);
		if (envs.length && envs.every((e) => e.spentCents <= e.planCents))
			out.push(
				n(
					"W6",
					`W6:${last.key}`,
					"good",
					"Every envelope held",
					`Every envelope held in ${c.say.monthName(last.key, false)}.`,
					[],
					true,
				),
			);
		const before2 = prev[1];
		if (before2?.payday && lastNum.status === "good") {
			const v = closeMonth(c, before2.key).verdict;
			if (v === "alert" || v === "watch")
				out.push(
					n(
						"W7",
						`W7:${last.key}`,
						"good",
						"Back on track",
						`${c.say.monthName(before2.key, false)} was tight, ${c.say.monthName(last.key, false)} was good. Never two in a row: exactly the rule.`,
						[],
						true,
					),
				);
		}
	}
	return out;
}
