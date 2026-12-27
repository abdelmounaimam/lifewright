// Saving for it from the next payday, on the same projection as the goals: the plan's savings transfer,
// what the plan leaves unallocated and the expected one-offs on their dates. The emergency fund fills
// first, then the safety fund; what safe to spend has free today counts, and so does what a provision's
// pot holds by then (it fills by its plan line each payday). The pot alone wins when it gets there first;
// beyond a year it is a no. The savings go to a fund first and pay for other things too: nobody can promise
// the day, so this route says how many months of setting money aside, never a date.

import type { Cents, Day, Goal, MonthKey } from "../../contract";
import { addMonthsToDay, monthsBetween } from "../dates";
import { unallocated } from "../month-view";
import { type EmergencyPath, emergencyPath, reachDay } from "../projection";
import { safetyGoal } from "../safe-to-spend";
import {
	type AffordDraft,
	type AffordInputs,
	MAX_WAIT_MONTHS,
	potAt,
} from "./context";
import { potGapNote, waitOnPot } from "./wait";

/** The projection the savings route reads: when the path holds the price above the funds that come first. */
interface SavingsProjection {
	/** what is left to save by `d`: the price less safe to spend's room and the pot by then (at least 1) */
	toSaveAt: (d: Day) => Cents;
	toSave: Cents;
	path: EmergencyPath;
	/** the emergency fund is short of the first level */
	gated: boolean;
	last: Day;
	safety: Goal | null;
	safetyTarget: Cents;
	safetyFrom: Day | null;
	hit: EmergencyPath["points"][number] | undefined;
	hitDay: Day | null;
}

function savingsProjection(x: AffordInputs): SavingsProjection {
	const { c, amount, emergency, firstLevel, sts, today } = x;
	const toSaveAt = (d: Day) => Math.max(1, amount - x.surplus - potAt(x, d));
	const toSave = toSaveAt(today);
	const path = emergencyPath(c);
	const gated = emergency < firstLevel;
	const last = addMonthsToDay(sts.nextPayday, MAX_WAIT_MONTHS);
	// the safety fund, while short of it: the level the savings transfer goes to after the first level
	// (E4), so it gates the same way, the first level full or not. Counted from its start date when that
	// falls within the wait, so asking the day before it does not give an earlier date.
	const safety = safetyGoal(c, last);
	const safetyTarget =
		safety && emergency < safety.targetCents ? safety.targetCents : 0;
	const safetyFrom =
		safety?.activeFrom && safety.activeFrom > today ? safety.activeFrom : null;
	const floorAt = (d: Day) =>
		Math.max(
			emergency,
			firstLevel,
			!safetyFrom || d >= safetyFrom ? safetyTarget : 0,
		);
	const hit = path.points.find(
		(p) => p.day <= last && p.balanceCents - floorAt(p.day) >= toSaveAt(p.day),
	);
	const hitDay = hit
		? hit.day < sts.nextPayday
			? sts.nextPayday
			: hit.day
		: null;
	return {
		toSaveAt,
		toSave,
		path,
		gated,
		last,
		safety,
		safetyTarget,
		safetyFrom,
		hit,
		hitDay,
	};
}

/** Neither this month nor next payday: the pot alone, the savings transfer once the funds are full, or no. */
export function saveForIt(x: AffordInputs, d: AffordDraft): void {
	if (x.c.written) {
		saveWithoutBank(x, d);
		return;
	}
	const r = savingsProjection(x);
	// the pot alone, payday by payday: no projection, and never later than the savings route
	const potHit = x.potSteps.find((p) => p.day <= r.last && p.pot >= x.amount);
	if (potHit && (!r.hitDay || potHit.day <= r.hitDay)) {
		waitOnPot(x, d, potHit);
		return;
	}
	fundsFirstNotes(x, r, d);
	if (r.hit && r.hitDay) waitOnSavings(x, r, r.hitDay, d);
	else refuse(x, d);
}

/** Without a bank, what they have saved is not known: the pot alone, or the months it takes with what the
 * plan sets aside. */
function saveWithoutBank(x: AffordInputs, d: AffordDraft): void {
	const { say } = x.c;
	const potHit = x.potSteps.find((p) => p.pot >= x.amount);
	if (potHit) {
		waitOnPot(x, d, potHit);
		return;
	}
	const aMonth = setAsideIn(x, x.nextKey);
	const months =
		aMonth > 0 ? Math.ceil((x.amount - x.surplus) / aMonth) : Infinity;
	const unknown = "What you have saved already is not known here.";
	if (months > MAX_WAIT_MONTHS) {
		d.verdict = "no";
		d.reasons.push(
			`It takes more than a year of what your plan sets aside${aMonth > 0 ? ` (${say.money(aMonth)} a month)` : ""}. ${unknown}`,
		);
		return;
	}
	waitMonths(d, months, aMonth);
	d.reasons.push(
		`${monthsText(months)} of setting ${say.money(aMonth)} aside, if it goes there before anything else (estimate). ${unknown}`,
	);
}

/** What the plan of a month leaves for later. */
const setAsideIn = (x: AffordInputs, key: MonthKey): Cents =>
	x.c.plan(key).savingsTargetCents + Math.max(0, unallocated(x.c, key));

const monthsText = (n: number) =>
	`About ${n === 1 ? "a month" : `${n} months`}`;

function waitMonths(d: AffordDraft, months: number, aMonthCents: Cents) {
	d.verdict = "wait";
	d.estimate = true;
	d.waitMonths = { months, aMonthCents };
}

/** The path's first point is today with this month's transfer and the money on its way: not a date. */
function fullOn(x: AffordInputs, d: Day): string {
	return d <= x.today
		? "once this month's transfer is made"
		: `around ${x.c.say.dayAround(d, x.today)} (estimate)`;
}

/** The funds that fill before the purchase: the emergency fund, then the safety fund, with when. */
function fundsFirstNotes(
	x: AffordInputs,
	r: SavingsProjection,
	d: AffordDraft,
): void {
	const { c, emergency, firstLevel, today } = x;
	const { safety, safetyTarget, safetyFrom } = r;
	const reach = r.gated ? reachDay(c, firstLevel) : null;
	if (r.gated)
		d.reasons.push(
			`The emergency fund comes first (${x.c.say.money(emergency)} of ${x.c.say.money(firstLevel)}).${reach ? ` With the plan's transfers and the money on its way, it is full ${fullOn(x, reach)}.` : ""}`,
		);
	if (safety && safetyTarget > 0) {
		const full = reachDay(c, safetyTarget);
		// bought anyway from the savings transfer: the fund is full once the path holds the price too
		const moved = full ? reachDay(c, safetyTarget + r.toSave) : null;
		d.reasons.push(
			`The safety fund comes next${safetyFrom ? ` from ${x.c.say.dayAround(safetyFrom, today)}` : ""}, ${x.c.say.money(Math.max(emergency, 0))} of ${x.c.say.money(safetyTarget)}${full ? `, full ${fullOn(x, full)}` : ""}.${full ? ` Bought anyway from the savings transfer, it would be full ${moved ? `around ${x.c.say.dayAround(moved, today)} ${moved === full ? "all the same" : "instead"}` : "more than two years from now"}.` : ""}`,
		);
	}
}

/** The savings transfer goes to the purchase once the funds are full: how many months that takes. */
function waitOnSavings(
	x: AffordInputs,
	r: SavingsProjection,
	hitDay: Day,
	d: AffordDraft,
): void {
	const { c, label } = x;
	// the plan of the month the purchase would fall in, not next month's
	const buyKey = c.cal.of(hitDay).key;
	const buyPlan = c.plan(buyKey);
	const months = monthsBetween(x.nextKey, buyKey) + 1;
	waitMonths(d, months, setAsideIn(x, buyKey));
	const free = Math.max(0, unallocated(c, buyKey));
	const fromPot = x.provision ? potAt(x, hitDay) : 0;
	const funds =
		r.gated && r.safetyTarget > 0
			? "emergency fund and then the safety fund are"
			: r.gated
				? "emergency fund is"
				: "safety fund is";
	d.reasons.push(
		`${free > 0 ? `About ${x.c.say.money(free)} is free each month after the plan` : "Nothing is free each month after the plan"} (envelopes, ${x.c.say.money(buyPlan.savingsTargetCents)} of savings${buyPlan.debtTargetCents ? ` and ${x.c.say.money(buyPlan.debtTargetCents)} to ${x.c.loan}` : ""}). ${r.gated || r.safetyTarget > 0 ? `Once the ${funds} full, the savings transfer can go to this purchase` : "Putting the savings transfer towards this purchase"}${fromPot > 0 ? `, with the ${x.c.say.money(fromPot)} the ${label} pot holds by then` : ""}: ${monthsText(months).toLowerCase()} from now (estimate).`,
	);
	if (fromPot > 0) potGapNote(x, d);
}

/** Not within a year: only by touching the emergency fund, or beyond it. */
function refuse(x: AffordInputs, d: AffordDraft): void {
	d.verdict = "no";
	d.reasons.push(
		x.amount <= Math.max(0, x.period) + x.emergency
			? `Only by touching the emergency fund (${x.c.say.money(x.emergency)}).`
			: "It is beyond safe to spend and the emergency fund together.",
	);
}
