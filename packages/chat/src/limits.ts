// What a conversation may spend of the key it runs on: messages per person per hour, and the spend of everyone
// together per day. In memory, so a restart starts the count again: an app that writes what its answers cost gives the
// sum of the day (`kept`), and the count goes on from there.

const WINDOW_MS = 60 * 60 * 1000;
const day = () => new Date().toISOString().slice(0, 10);

/** What one answer costs, counted as it is spent: a stopped or failed one has cost its share too. */
export type Meter = {
	add: (usd: number) => void;
	/** the answer is over: what it did not spend is free again */
	end: () => void;
};

export function createLimits(o: {
	/** who has the limit, to say it: "The coach" */
	name: string;
	/** dollars: everyone's answers of one day, one answer */
	dailyUsd: () => number;
	turnUsd: () => number;
	perHour: () => number;
}) {
	const hits = new Map<string, number[]>();
	let spend = { day: day(), usd: 0 };
	/** what each answer being written may still cost */
	const held = new Set<{ usd: number }>();

	function spentToday() {
		if (spend.day !== day()) spend = { day: day(), usd: 0 };
		return spend.usd;
	}

	/**
	 * Before an answer starts: it goes only when the day has room for all it may cost, next to what the answers being
	 * written may still cost. Else why not, and when the person can send again (epoch ms). `kept`: what the rows of the app
	 * say was spent since midnight UTC, by everyone.
	 */
	function start(
		label: string,
		kept = 0,
	): { meter: Meter } | { message: string; retryAt: number } {
		const cap = o.dailyUsd();
		const most = Math.min(o.turnUsd(), cap);
		spend.usd = Math.max(spentToday(), kept);
		const room = cap - spend.usd - most;
		if (cap <= 0 || room < 0) {
			const midnight = new Date();
			midnight.setUTCHours(24, 0, 0, 0);
			return {
				message: `${o.name} reached its spending limit for today. It resets at midnight UTC.`,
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
		if (list.length >= o.perHour()) {
			const retryAt = (list[0] ?? now) + WINDOW_MS;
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

	return { start };
}
