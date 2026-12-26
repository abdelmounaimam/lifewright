// The shape every nudge shares: its key, status, actions (always a Dismiss) and whether it is pushed.
// Keys are stable per rule and occurrence so the log can dedupe, push once and remember dismissals.

import type { Nudge, NudgeAction, StatusLevel } from "../../contract";

const PUSH_RULES = new Set(["E1", "E3", "F1", "F2", "F5", "R3"]);

export function n(
	rule: string,
	key: string,
	status: StatusLevel,
	title: string,
	message: string,
	actions: NudgeAction[] = [],
	win = false,
	untrusted: string[] = [],
): Nudge {
	return {
		key,
		rule,
		status,
		title,
		message,
		actions: [
			...actions,
			{ label: "Dismiss", mutation: { type: "dismiss", key } },
		],
		push: PUSH_RULES.has(rule),
		win,
		untrusted: [...new Set(untrusted.filter(Boolean))],
	};
}

/** Where an envelope nudge leads: the envelope's transactions of the budget month (payday to payday). */
export const envelopeHref = (env: string, m: { start: string; end: string }) =>
	`/transactions?envelope=${encodeURIComponent(env)}&from=${m.start}&to=${m.end}`;
