// The finance engine: pure functions, Snapshot in, views out. No I/O and no clock: time comes from
// snapshot.now and snapshot.today. Derived data is computed once per snapshot (see context.ts).

import type { Engine, MonthKey, Snapshot } from "../contract";
import { canIAfford } from "./afford";
import type { MoveContext } from "./budget";
import { closeMonth, history } from "./close";
import { ctxOf } from "./context";
import { debtView } from "./debt";
import { goalStatuses } from "./goals";
import { monthView } from "./month-view";
import { allNudges } from "./nudges";
import { publicRecurring } from "./recurring";
import { reviewView, weeklyCheckin } from "./review";
import { moveContext } from "./safe-to-spend";
import { todayView } from "./today";
import { zakatView } from "./zakat";

export const engine: Engine = {
	monthOf(s, day) {
		const m = ctxOf(s).cal.of(day);
		return { month: m.key, start: m.start, end: m.end };
	},
	today: (s) => todayView(ctxOf(s)),
	month: (s, month) => monthView(ctxOf(s), month),
	goals(s) {
		const c = ctxOf(s);
		return {
			goals: goalStatuses(c),
			debt: debtView(c),
			zakat: c.shown.zakat ? zakatView(c) : null,
		};
	},
	recurring(s) {
		const items = ctxOf(s).recurring;
		return items.map((r) => publicRecurring(r, items));
	},
	history: (s, months) => history(ctxOf(s), months ?? 12),
	review: (s, month) => reviewView(ctxOf(s), month),
	weekly: (s) => weeklyCheckin(ctxOf(s)),
	canIAfford: (s, q) => canIAfford(ctxOf(s), q),
	nudges: (s) => allNudges(ctxOf(s)),
	closeMonth: (s, month) => closeMonth(ctxOf(s), month),
	planFor: (s, month) => ctxOf(s).plan(month),
};

/** The context the move rule needs for `month` (mayMove): short when it is the current month and that
 * month is short (isShort: safe to spend below zero while the month's pay is not awaited); any other
 * month is never short. */
export function moveContextOf(s: Snapshot, month: MonthKey): MoveContext {
	return moveContext(ctxOf(s), { key: month });
}

export {
	COVER_DONORS,
	coverPlan,
	donorLeft,
	donorsFor,
	type MoveContext,
	mayCover,
	mayMove,
	moveDonor,
	moveRefusal,
	NEVER_GIVES,
	mealVouchersOf,
} from "./budget";
export {
	isBankInterest,
	isLoanRepayment,
	matchesLoan,
	matchesLoanReceived,
	oneOffMoves,
	planFor,
	plannedLines,
} from "./ledger";
export { detectSalary } from "./months";
export { pickForToday } from "./nudges";
export { isShort, shortOf } from "./safe-to-spend";
export { writtenTwice } from "./twice";
export { sourceOf } from "./written";
