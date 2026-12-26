// What this device keeps so a screen still opens without a signal: the last answer of each read, and
// (kept by the service worker) the last copy of each page. All of it belongs to one person.
//
//   loader: () => cachedRead("log", () => getLog()),
//
// The copies live in Cache Storage under a "<app>-pages-" name, so signing out takes them away with
// the cached pages. Every copy is filed under the owner it was read for, and only ever given back to
// that owner. src/client/device.ts also wipes the whole cache when another person signs in on this
// device; the filing is the second lock, for what a wipe can miss (a page kept before the switch is
// noticed, another tab, a read still on its way).

import { APP, storageKey } from "../identity";

// ---- whose device this is ----

/** localStorage: the access label of the last person signed in on this device. */
export const OWNER_MARK_KEY = storageKey("owner:v1");

/** The label this device's data belongs to, or null (never set, storage blocked, on the server). */
export function readOwnerMark(): string | null {
	try {
		// asked of window: Node has a localStorage of its own, and warns when it is touched
		if (typeof window === "undefined") return null;
		return localStorage.getItem(OWNER_MARK_KEY) || null;
	} catch {
		return null;
	}
}

export function writeOwnerMark(label: string) {
	try {
		if (typeof window !== "undefined")
			localStorage.setItem(OWNER_MARK_KEY, label);
	} catch {}
}

/**
 * Whose copies are kept and answered: set by device.ts once the session's label is known, null once
 * signed out. Before that (opened without a signal, where the session cannot be asked), the label this
 * device last belonged to.
 */
let owner: string | null | undefined;
export function setReadsOwner(label: string | null) {
	owner = label;
}
export function readsOwner(): string | null {
	if (owner === undefined) owner = readOwnerMark();
	return owner;
}

// ---- the copies ----

/** Whole pages and reads: every cache of this name goes when the person signs out. */
const PAGES_PREFIX = `${APP.id}-pages-`;
/** The cache of the reads (the service worker keeps it from one worker to the next). */
export const READS_CACHE = `${PAGES_PREFIX}reads`;
const URL_PREFIX = "/__reads/";
const AT_HEADER = "x-read-at";
const readUrl = (who: string, key: string) =>
	`${URL_PREFIX}${encodeURIComponent(who)}/${encodeURIComponent(key)}`;

/** How many answers a device keeps, and for how long. */
const KEEP = 200;
const MAX_AGE_DAYS = 30;
/** Pruning runs on the first write of a visit, then every so many writes. */
const PRUNE_EVERY = 25;

async function readCache(): Promise<Cache | null> {
	if (typeof window === "undefined" || !("caches" in window)) return null;
	try {
		return await caches.open(READS_CACHE);
	} catch {
		return null; // storage blocked (private mode)
	}
}

/** Offline, or the request never reached the server (fetch throws a TypeError then). */
export function networkFailure(e: unknown): boolean {
	if (typeof navigator !== "undefined" && navigator.onLine === false)
		return true;
	return (
		e instanceof TypeError ||
		(e instanceof Error &&
			/failed to fetch|network|load failed/i.test(e.message))
	);
}

/** Which kept answers go: the ones too old, then the oldest beyond the newest `keep`. */
export function readsToDrop(
	entries: readonly { id: string; at: number }[],
	now: number,
	keep = KEEP,
	maxAgeDays = MAX_AGE_DAYS,
): string[] {
	const oldest = now - maxAgeDays * 86_400_000;
	const newestFirst = [...entries].sort((a, b) => b.at - a.at);
	return newestFirst
		.filter((e, i) => i >= keep || e.at < oldest)
		.map((e) => e.id);
}

let writes = 0;

/**
 * Bumped when the copies are cleared: a read that started before must not put its answer back into the
 * cache just emptied (the copy would outlive the session).
 */
let generation = 0;

async function prune(c: Cache) {
	const entries = await Promise.all(
		(await c.keys()).map(async (r) => {
			const at = Number((await c.match(r))?.headers.get(AT_HEADER));
			return {
				id: new URL(r.url, "http://x").pathname,
				at: Number.isFinite(at) ? at : 0,
			};
		}),
	);
	await Promise.all(readsToDrop(entries, Date.now()).map((id) => c.delete(id)));
}

/** When each answer served from the device copy was kept (ms), by the answer object itself. */
const servedAt = new WeakMap<object, number>();

/** When `value` was kept, if cachedRead answered with the device's copy; undefined for an answer fresh
 * from the server. A loader returns it as `asOf`, with `fromCache: true`: the page header says so. */
export function cachedAt(value: unknown): number | undefined {
	return value !== null && typeof value === "object"
		? servedAt.get(value)
		: undefined;
}

/** Keeps an answer on this device, as cachedRead does: for one that reached the page another way (a
 * loader that ran on the server). */
export function rememberRead(
	key: string,
	value: unknown,
	opts: {
		/** also kept under this key (a "last" one) */
		alsoAs?: string;
		/** the generation when the read started: a sign out since then wins */
		gen?: number;
		/** when the answer was read (ms), default now */
		at?: number;
		/** whose answer it is, default the owner of the reads now */
		owner?: string | null;
	} = {},
) {
	const gen = opts.gen ?? generation;
	const at = opts.at ?? Date.now();
	const who = opts.owner === undefined ? readsOwner() : opts.owner;
	// nobody known signed in: nothing is kept (it could not be filed under its owner)
	if (!who) return;
	void readCache().then(async (c) => {
		if (!c || gen !== generation) return;
		try {
			for (const k of opts.alsoAs ? [key, opts.alsoAs] : [key]) {
				// never replace a newer copy with an older one (a page served from the service worker's
				// cache on a connection that says it is up but carries nothing)
				const kept = await c.match(readUrl(who, k)).catch(() => undefined);
				const keptAt = Number(kept?.headers.get(AT_HEADER) ?? Number.NaN);
				if (Number.isFinite(keptAt) && keptAt > at) continue;
				await c.put(
					readUrl(who, k),
					new Response(JSON.stringify(value), {
						headers: {
							"content-type": "application/json",
							[AT_HEADER]: String(at),
						},
					}),
				);
			}
			// never pruned, the copies would pile up on the phone
			if (writes++ % PRUNE_EVERY === 0) await prune(c);
		} catch {}
	});
}

/**
 * Reads through the network and keeps the answer on this device; when the connection fails and a copy
 * is kept, answers with the copy (cachedAt tells when it was kept). Without a copy, the read's own error
 * goes on. With `fallbackKey`, the answer is also kept there and read when the exact key has no copy
 * (today's screen, never opened while online, falls back to the last day seen).
 */
export async function cachedRead<T>(
	key: string,
	read: () => Promise<T>,
	fallbackKey?: string,
): Promise<T> {
	const gen = generation;
	// the owner the read is made for: its answer is filed under them, and only their copies answer
	const who = readsOwner();
	try {
		const value = await read();
		rememberRead(key, value, { alsoAs: fallbackKey, gen, owner: who });
		return value;
	} catch (e) {
		// only a failed connection falls back: a real answer from the server must not be hidden behind
		// an old copy
		if (!networkFailure(e)) throw e;
		// the owner changed while the read was on its way: no copy
		if (!who || who !== readsOwner()) throw e;
		const c = await readCache();
		for (const k of fallbackKey ? [key, fallbackKey] : [key]) {
			const hit = await c?.match(readUrl(who, k)).catch(() => undefined);
			if (!hit) continue;
			const at = Number(hit.headers.get(AT_HEADER));
			const value = (await hit.json()) as T;
			if (value !== null && typeof value === "object" && at > 0)
				servedAt.set(value, at);
			return value;
		}
		throw e;
	}
}

/** Deletes every page and read kept for offline. Never throws; resolves once done. The static files of
 * the app stay. */
export async function clearPageCaches() {
	generation++;
	if (typeof window === "undefined" || !("caches" in window)) return;
	try {
		const names = await caches.keys();
		await Promise.all(
			names
				.filter((n) => n.startsWith(PAGES_PREFIX))
				.map((n) => caches.delete(n)),
		);
	} catch {
		// storage blocked (private mode): nothing was cached either
	}
	// the worker also drops what a navigation still in flight would put back
	try {
		navigator.serviceWorker?.controller?.postMessage({ type: "CLEAR_PAGES" });
	} catch {}
}
