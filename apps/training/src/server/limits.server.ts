// What the coach tab may spend of the key it runs on: messages per person per hour, and the spend of
// everyone together per day. In memory: a restart starts the count again, which is enough for a copy
// shared by a few people.

import { appEnv } from "#/env.server";

const WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>();
const day = () => new Date().toISOString().slice(0, 10);
let spend = { day: day(), usd: 0 };
/** what each answer being written may still cost */
const held = new Set<{ usd: number }>();

function spentToday() {
	if (spend.day !== day()) spend = { day: day(), usd: 0 };
	return spend.usd;
}

/** What one answer costs, counted as it is spent: a stopped or failed one has cost its share too. */
export type Meter = {
	add: (usd: number) => void;
	/** the answer is over: what it did not spend is free again */
	end: () => void;
};

/**
 * Before an answer starts: it goes only when the day has room for all it may cost, next to what the
 * answers being written may still cost. Else why not, and when the person can send again (epoch ms).
 */
export function startAnswer(
	label: string,
): { meter: Meter } | { message: string; retryAt: number } {
	const cap = appEnv.get("DAILY_USD_CAP");
	const most = Math.min(appEnv.get("MAX_TURN_USD"), cap);
	const room = cap - spentToday() - most;
	if (cap <= 0 || room < 0) {
		const midnight = new Date();
		midnight.setUTCHours(24, 0, 0, 0);
		return {
			message:
				"The coach reached its spending limit for today. It resets at midnight UTC.",
			retryAt: midnight.getTime(),
		};
	}
	const now = Date.now();
	if (room < [...held].reduce((sum, h) => sum + h.usd, 0))
		return {
			message:
				"Other answers are being written, and they may use what is left for today. Try again in a minute.",
			retryAt: now + 60_000,
		};
	const list = (hits.get(label) ?? []).filter((t) => now - t < WINDOW_MS);
	if (list.length >= appEnv.get("MESSAGES_PER_HOUR")) {
		const retryAt = list[0] + WINDOW_MS;
		const wait = Math.ceil((retryAt - now) / 60000);
		return {
			message: `You’ve sent a lot of messages this hour. You can send again in ${wait} min.`,
			retryAt,
		};
	}
	list.push(now);
	hits.set(label, list);
	const hold = { usd: most };
	held.add(hold);
	return {
		meter: {
			add(usd) {
				if (!Number.isFinite(usd)) return;
				spend.usd = spentToday() + usd;
				hold.usd = Math.max(0, hold.usd - usd);
			},
			end: () => void held.delete(hold),
		},
	};
}
