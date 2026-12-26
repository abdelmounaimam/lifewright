// Outbound rate limiter for Open Food Facts, per kind of call (12 product reads and 8 searches a minute,
// under the 15 and 10 measured per IP; the official docs now say 100 reads a minute, we keep the stricter figure).
//
// A rolling window rather than a refilling bucket: a bucket of capacity N refilled at N a minute lets up to 2N
// calls through in some 60 s window (a full bucket, then the refill), which would cross the OFF limit. Here at
// most `perMinute` calls are allowed in ANY 60 s window. take() never waits: it returns false when the window
// is full, and the caller throws SourceUnavailable with retryAfterSeconds() instead of calling OFF.
// After a 429 (or any answer with Retry-After), block(kind, seconds) closes that kind until then: OFF
// asked us to wait, so no call goes out before, whatever the window says.
// In memory, per server process (the app runs one instance). Not the inbound limiter of
// the frame: this one only guards calls we make.

export type LimitKind = "product" | "search";

export interface OutboundLimiter {
	/** Takes one slot; false when the window is full or the kind is blocked (nothing is taken then). */
	take(kind: LimitKind): boolean;
	/** Seconds until take(kind) can succeed again, 0 when it can now. */
	retryAfterSeconds(kind: LimitKind): number;
	/** No call of this kind for `seconds` (from Retry-After); a shorter block never shortens a longer one. */
	block(kind: LimitKind, seconds: number): void;
}

export const DEFAULT_LIMITS: Record<LimitKind, number> = {
	product: 12,
	search: 8,
};

const WINDOW_MS = 60_000;
/** A Retry-After longer than this is read as this (a broken header must not close OFF for days). */
export const MAX_BLOCK_SECONDS = 3600;

export function createOutboundLimiter(
	limits: Partial<Record<LimitKind, number>> = {},
	now: () => number = Date.now,
): OutboundLimiter {
	const max: Record<LimitKind, number> = { ...DEFAULT_LIMITS, ...limits };
	const taken: Record<LimitKind, number[]> = { product: [], search: [] };
	const blockedUntil: Record<LimitKind, number> = { product: 0, search: 0 };

	const prune = (kind: LimitKind, t: number) => {
		const log = taken[kind];
		while (log.length > 0 && log[0] <= t - WINDOW_MS) log.shift();
		return log;
	};

	return {
		take(kind) {
			const t = now();
			if (t < blockedUntil[kind]) return false;
			const log = prune(kind, t);
			if (log.length >= max[kind]) return false;
			log.push(t);
			return true;
		},
		retryAfterSeconds(kind) {
			const t = now();
			const log = prune(kind, t);
			const blocked = blockedUntil[kind] - t;
			const full = log.length >= max[kind] ? log[0] + WINDOW_MS - t : 0;
			const wait = Math.max(blocked, full);
			return wait <= 0 ? 0 : Math.max(1, Math.ceil(wait / 1000));
		},
		block(kind, seconds) {
			if (!Number.isFinite(seconds) || seconds <= 0) return;
			const until = now() + Math.min(seconds, MAX_BLOCK_SECONDS) * 1000;
			if (until > blockedUntil[kind]) blockedUntil[kind] = until;
		},
	};
}
