// Who is asking, and how often. The guarded doors of an app (the access code, OAuth registration, a
// sync token) each get a limiter from createLimiter: the access module and the OAuth server create
// theirs, an app creates its own for a door of its own.
//
// The client's address: Railway's edge sets X-Real-IP to the remote address it saw
// (docs.railway.com, Networking > Specs & Limits). Without it (local runs, another proxy), the
// rightmost X-Forwarded-For entry, the one the last proxy appended; never the leftmost, which the
// client writes itself. Nothing the client chooses (a cookie, a header it controls) is part of a key.
//
// Each limiter counts per address over a window, plus a global ceiling per hour over every address:
// spreading guesses across many addresses still hits the ceiling, which is logged once per hour.
// Memory stays bounded: expired entries are swept, and past `maxKeys` the least recent addresses go.

const HOUR = 60 * 60 * 1000;

export function clientIp(request: Request): string {
	const real = request.headers.get("x-real-ip")?.trim();
	if (real) return real.slice(0, 64);
	const hops = (request.headers.get("x-forwarded-for") ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	return hops.at(-1)?.slice(0, 64) ?? "local";
}

export type LimiterOptions = {
	/** for the log line */
	name: string;
	/** hits per address within `windowMs` before it is refused */
	perKey: number;
	windowMs: number;
	/** hits from every address together within an hour before everyone is refused */
	globalPerHour: number;
	/** addresses remembered at most */
	maxKeys?: number;
	now?: () => number;
};

export type Limiter = {
	/** refused now: this address, or everyone, is over its count */
	blocked(key: string): boolean;
	/** why it is refused now: "key" (this address over its count), "global" (every address together
	 * over the ceiling), or null */
	blockedBy(key: string): "key" | "global" | null;
	/** count one hit (a failure, a registration) */
	hit(key: string): void;
	/** forget one address (a success), or everything (tests) */
	clear(key?: string): void;
	/** addresses remembered now */
	size(): number;
};

export function createLimiter(o: LimiterOptions): Limiter {
	const now = o.now ?? Date.now;
	const maxKeys = o.maxKeys ?? 10_000;
	const hits = new Map<string, number[]>();
	let global: number[] = [];
	let loggedAt = Number.NEGATIVE_INFINITY;
	let sweptAt = 0;

	const recent = (key: string, t: number) => {
		const list = hits.get(key);
		if (!list) return [];
		const kept = list.filter((x) => t - x < o.windowMs);
		if (kept.length) hits.set(key, kept);
		else hits.delete(key);
		return kept;
	};
	const globalNow = (t: number) => {
		global = global.filter((x) => t - x < HOUR);
		return global.length;
	};
	const sweep = (t: number) => {
		if (t - sweptAt >= o.windowMs || hits.size > maxKeys) {
			sweptAt = t;
			for (const key of [...hits.keys()]) recent(key, t);
		}
		// still too many: the least recently hit go (a Map keeps insertion order, hit() re-inserts)
		for (const key of hits.keys()) {
			if (hits.size <= maxKeys) break;
			hits.delete(key);
		}
	};

	const blockedBy = (key: string): "key" | "global" | null => {
		const t = now();
		if (recent(key, t).length >= o.perKey) return "key";
		return globalNow(t) >= o.globalPerHour ? "global" : null;
	};

	return {
		blocked: (key) => blockedBy(key) !== null,
		blockedBy,
		hit(key) {
			const t = now();
			const list = recent(key, t);
			list.push(t);
			hits.delete(key);
			hits.set(key, list.slice(-o.perKey));
			if (globalNow(t) < o.globalPerHour) global.push(t);
			if (global.length >= o.globalPerHour && t - loggedAt >= HOUR) {
				loggedAt = t;
				console.warn(
					`[security] ${o.name}: ${o.globalPerHour} in the last hour from every address together, refusing everyone until it drops`,
				);
			}
			sweep(t);
		},
		clear(key) {
			if (key === undefined) {
				hits.clear();
				global = [];
				loggedAt = Number.NEGATIVE_INFINITY;
			} else hits.delete(key);
		},
		size: () => hits.size,
	};
}
