// Client store for the logbook. localStorage first (the gym has bad signal), then synced with the
// server: every change is pushed after a short pause, and a failed push is retried until it goes.
//
// One copy per owner (the access label signed in, see src/lib/device-owner.ts): the device keeps each
// person's copy under its own key, shows only the current owner's, and syncs it only with that
// owner's account. When the owner changes, the copy in memory is swapped, never merged: unsynced sets
// of the person who left stay under their key for when they come back, and the next person never
// sees them. Every request says whose copy it carries (x-book-owner) and the server refuses a mismatch.

import { storageKey } from "@lifewright/app/identity";
import { useSyncExternalStore } from "react";

import {
	deviceOwner,
	onDeviceOwner,
	OWNER_HEADER,
	ownerHeader,
	ownerKey,
	setDeviceOwner,
} from "#/lib/device-owner";

import {
	actions,
	activeWorkout,
	type Clock,
	liveWorkouts,
	uid,
} from "./actions";
import {
	type BodyWeightSource,
	OWN_BODY_WEIGHT,
	parseBodyWeightSource,
	withBodyWeights,
} from "./body-weight";
import { type DeviceCopy, parseCopy } from "./device-book";
import type { DayId } from "./logic";
import { dayIn, measure } from "./measure";
import { type StoredPlan, setActivePlan } from "./program";
import { restChanged } from "./rest-push";
import {
	emptyLogbook,
	type Logbook,
	logbookTag,
	mergeLogbooks,
	planOf,
	planOnDate,
	type SetLog,
	sameLogbook,
} from "./types";

/** One copy per owner: `${BOOK_BASE}:<label>` */
const BOOK_BASE = storageKey("logbook:v1");
const TIMER_KEY = storageKey("rest:v1");
/** The food app's weigh-ins for one owner, when the server reads them (src/gym/body-weight.ts): `${BODY_BASE}:<label>` */
const BODY_BASE = storageKey("body-weight:v1");

export type SyncState =
	| "idle"
	| "saving"
	| "saved"
	| "offline"
	| "error"
	| "auth";
type State = {
	/** false when the phone refused to store the logbook (private mode, storage full) */
	localOk: boolean;
	book: Logbook;
	/** whose copy `book` is (null: nobody known yet, or signed out) */
	owner: string | null;
	hydrated: boolean;
	sync: SyncState;
	lastSync: number | null;
	/** where `owner`'s body weight comes from: the logbook's own weigh-ins, or the food app's */
	body: BodyWeightSource;
};

let state: State = {
	localOk: true,
	book: emptyLogbook(),
	owner: null,
	hydrated: false,
	sync: "idle",
	lastSync: null,
	body: OWN_BODY_WEIGHT,
};
const SERVER: State = state;
const listeners = new Set<() => void>();
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;
// bumped at every owner change: an answer to a request sent for the previous owner is dropped
let epoch = 0;

export { uid };

// the plan the pure functions read (program.ts) follows the logbook
let planSig = "";
function syncPlan() {
	const b = state.book;
	const p = planOf(b);
	const sig = `${b.settings.planId ?? ""}:${p?.updatedAt ?? 0}:${Object.keys(b.plans ?? {}).length}`;
	if (sig === planSig) return;
	planSig = sig;
	setActivePlan(
		p,
		Object.values(b.plans ?? {}).filter((x) => !x.deleted),
		(d) => planOnDate(state.book.settings, d),
	);
}
function emit() {
	syncPlan();
	for (const l of listeners) l();
}
function setState(patch: Partial<State>) {
	state = { ...state, ...patch };
	emit();
}

const keyOf = (owner: string) => ownerKey(BOOK_BASE, owner);
function readCopy(key: string): DeviceCopy | null {
	try {
		return parseCopy(localStorage.getItem(key));
	} catch {
		return null;
	}
}
function removeCopy(key: string) {
	try {
		localStorage.removeItem(key);
	} catch {}
}
function saveLocal() {
	// nobody known on this device yet: the server names the owner first (see pull)
	if (!state.owner) return;
	let ok = true;
	try {
		localStorage.setItem(
			keyOf(state.owner),
			JSON.stringify({ book: state.book, dirty }),
		);
	} catch {
		// storage blocked or full: say so, the sets only live in memory until the server has them
		ok = false;
	}
	if (ok !== state.localOk) setState({ localOk: ok });
}

function hydrate() {
	if (state.hydrated || typeof window === "undefined") return;
	const owner = deviceOwner();
	const copy = owner ? readCopy(keyOf(owner)) : null;
	dirty = copy?.dirty ?? false;
	state = {
		...state,
		owner,
		book: copy?.book ?? emptyLogbook(),
		hydrated: true,
		body: readBodySource(owner),
	};
	syncPlan();
	onDeviceOwner((next) => switchOwner(next));
	void pull();
	watch();
	window.addEventListener("online", () => void pull());
	document.addEventListener("visibilitychange", () => {
		watch();
		if (document.visibilityState === "visible") void pull();
		// leaving the app (phone locked, app switched): push right away
		else if (dirty) void push();
	});
}

// ---- watching the server while the app is on screen ----
// The assistant can write to the logbook through the MCP server while the app is open (a set logged during
// the session, a workout started for the person): the phone asks the server now and then whether its
// copy changed, often while a workout is open, rarely otherwise, never while hidden. The request says
// what the phone holds, and an unchanged logbook answers with no body (see pull).
const WATCH_OPEN_MS = 5_000;
const WATCH_IDLE_MS = 60_000;
let watchTimer: ReturnType<typeof setTimeout> | null = null;
/** when the server was last asked (by a look, a sync, a push) */
let lastLook = 0;
function watch() {
	if (watchTimer) clearTimeout(watchTimer);
	watchTimer = null;
	if (document.visibilityState !== "visible") return;
	// the short beat always runs: a workout started since the last look is watched at once, and
	// with none open only one beat in twelve asks the server
	watchTimer = setTimeout(() => {
		watchTimer = null;
		const every = activeWorkout(state.book) ? WATCH_OPEN_MS : WATCH_IDLE_MS;
		// a push on its way reads the server anyway; signed out, there is nothing to ask
		const busy =
			dirty || Boolean(pushTimer) || !state.owner || state.sync === "auth";
		if (busy || !navigator.onLine || Date.now() - lastLook < every - 500)
			return watch();
		void pull().finally(watch);
	}, WATCH_OPEN_MS);
	// a test process ends without waiting for the next look (a browser's timer has no unref)
	const t: unknown = watchTimer;
	if (
		t &&
		typeof t === "object" &&
		"unref" in t &&
		typeof t.unref === "function"
	)
		t.unref();
}

/**
 * Another person's data now (another code entered, a sign out, another tab): swap the copy in memory
 * for the new owner's own, never merge. The copy left behind is already saved under its owner's key,
 * unsynced flag included.
 */
function switchOwner(next: string | null) {
	if (!state.hydrated || next === state.owner) return;
	epoch++;
	if (pushTimer) clearTimeout(pushTimer);
	if (retryTimer) clearTimeout(retryTimer);
	pushTimer = retryTimer = null;
	pullAfterPush = false;
	const copy = next ? readCopy(keyOf(next)) : null;
	dirty = copy?.dirty ?? false;
	state = {
		...state,
		owner: next,
		book: copy?.book ?? emptyLogbook(),
		sync: "idle",
		lastSync: null,
		body: readBodySource(next),
	};
	// the rest running was the previous person's
	resetRest();
	emit();
	if (next) void pull();
}

const ownerOf = (res: Response) => {
	const raw = res.headers.get(OWNER_HEADER);
	if (!raw) return null;
	try {
		return decodeURIComponent(raw);
	} catch {
		return null;
	}
};

async function pull() {
	const my = epoch;
	lastLook = Date.now();
	try {
		// what this phone holds: the server answers 304, with no body, when it holds the same
		const held = state.book;
		const res = await fetch("/api/logbook", {
			cache: "no-store",
			headers: state.owner ? { "if-none-match": `"${logbookTag(held)}"` } : {},
		});
		if (my !== epoch) return;
		if (res.status === 401) {
			// an unread answer keeps its request open (the page never goes quiet): drop its body
			void res.body?.cancel();
			return setState({ sync: "auth" });
		}
		if (!res.ok && res.status !== 304) throw new Error(String(res.status));
		const owner = ownerOf(res);
		const server = res.status === 304 ? held : ((await res.json()) as Logbook);
		if (my !== epoch) return;
		// signed in as someone else than the copy on screen: every store switches (and this one pulls
		// again for the new owner); the server copy is never merged into another person's
		if (owner && owner !== state.owner) {
			setDeviceOwner(owner);
			// the pointer already said so (set before this tab read it): switch here all the same
			if (state.owner !== owner) switchOwner(owner);
			return;
		}
		if (!owner) throw new Error("no owner");
		// where the body weight comes from: asked aside, the logbook sync never waits for it
		void pullBodySource(owner, my);
		const book = state.book;
		const merged = mergeLogbooks(server, book);
		const localAhead = !sameLogbook(merged, server);
		// the phone keeps the merged copy too: opened offline, it starts on the latest plan and sets
		if (!sameLogbook(merged, state.book)) {
			const wasOpen = activeWorkout(state.book);
			setState({ book: merged });
			saveLocal();
			// finished or deleted elsewhere (the assistant, another device): its rest is over too
			if (wasOpen && !activeWorkout(merged) && rest) clearRest();
		}
		if (localAhead || dirty) {
			dirty = true;
			saveLocal();
			await push();
		}
		// nothing new on either side (the look of every few seconds): the screens are not redrawn
		else if (res.status !== 304 || state.sync !== "saved")
			setState({ sync: "saved", lastSync: Date.now() });
	} catch {
		if (my !== epoch) return;
		setState({ sync: dirty && navigator.onLine ? "error" : "offline" });
		scheduleRetry();
	}
}

/** The food app's weigh-ins kept on the phone with their owner's copy (only when they come from there). */
function readBodySource(owner: string | null): BodyWeightSource {
	if (!owner) return OWN_BODY_WEIGHT;
	try {
		const raw = localStorage.getItem(ownerKey(BODY_BASE, owner));
		return raw ? parseBodyWeightSource(JSON.parse(raw)) : OWN_BODY_WEIGHT;
	} catch {
		return OWN_BODY_WEIGHT;
	}
}

/**
 * Where `owner`'s body weight comes from, asked of the server after each logbook read. Any failure
 * keeps what the phone has. On a database without the food app the answer is { from: "app" }: nothing is kept.
 */
async function pullBodySource(owner: string, my: number) {
	try {
		const res = await fetch("/api/body-weight", { cache: "no-store" });
		if (!res.ok) {
			void res.body?.cancel();
			return;
		}
		const from = ownerOf(res);
		const body = parseBodyWeightSource(await res.json());
		if (my !== epoch || from !== owner || state.owner !== owner) return;
		const key = ownerKey(BODY_BASE, owner);
		try {
			if (body.from === "food") localStorage.setItem(key, JSON.stringify(body));
			else localStorage.removeItem(key);
		} catch {}
		if (JSON.stringify(body) !== JSON.stringify(state.body)) setState({ body });
	} catch {}
}

async function push() {
	if (pushTimer) clearTimeout(pushTimer);
	pushTimer = null;
	// whose copy this is is not known yet: the server names the owner first (pull pushes after)
	if (!state.owner) return pull();
	const my = epoch;
	const owner = state.owner;
	setState({ sync: "saving" });
	const sent = state.book;
	try {
		const body = JSON.stringify(sent);
		const res = await fetch("/api/logbook", {
			method: "PUT",
			headers: {
				"content-type": "application/json",
				[OWNER_HEADER]: ownerHeader(owner),
			},
			body,
			keepalive: body.length < 60000,
		});
		// the owner changed while it was in flight: the answer is the previous person's (their copy is
		// saved under their key, and goes again when they are back)
		if (my !== epoch) return;
		if (res.status === 401) {
			void res.body?.cancel();
			setState({ sync: "auth" });
			return;
		}
		// someone else is signed in on this browser now: learn who (the copy stays with its owner)
		if (res.status === 409) return pull();
		if (!res.ok) throw new Error(String(res.status));
		const saved = (await res.json()) as Logbook;
		if (my !== epoch) return;
		const merged = mergeLogbooks(state.book, saved);
		// nothing changed while the request was in flight: the server holds everything
		if (state.book === sent) dirty = false;
		if (!sameLogbook(merged, state.book)) state = { ...state, book: merged };
		saveLocal();
		setState({ sync: dirty ? "saving" : "saved", lastSync: Date.now() });
		if (dirty) schedulePush();
		else if (pullAfterPush) {
			pullAfterPush = false;
			void pull();
		}
	} catch {
		if (my !== epoch) return;
		setState({ sync: navigator.onLine ? "error" : "offline" });
		scheduleRetry();
	}
}

function scheduleRetry() {
	if (retryTimer) return;
	retryTimer = setTimeout(() => {
		retryTimer = null;
		void (dirty ? push() : pull());
	}, 15000);
}
function schedulePush() {
	if (pushTimer) clearTimeout(pushTimer);
	pushTimer = setTimeout(() => void push(), 900);
}

function commit(book: Logbook) {
	// an action that found nothing to change (a workout gone, a set already removed)
	if (book === state.book) return;
	state = { ...state, book };
	dirty = true;
	saveLocal();
	emit();
	schedulePush();
}

export function syncNow() {
	// not read from the phone yet: reading it syncs (a pull first would replace the phone's copy)
	if (!state.hydrated) return hydrate();
	void (dirty ? push() : pull());
}

/** The server changed while a push was on its way: read it once the push is done. */
let pullAfterPush = false;
/**
 * The server says this person's data changed (the shell's change stream). With changes of its own to
 * send, the phone sends them first: the push may be answered from before the change, so a read follows.
 */
export async function serverChanged() {
	if (!state.hydrated) return hydrate();
	if (dirty) {
		pullAfterPush = true;
		return;
	}
	await pull();
}

/** Whose logbook is on screen (null: nobody known yet). Sent with the coach's requests. */
export const bookOwner = () => {
	hydrate();
	return state.owner;
};

/**
 * Signing out, step 1: the unsynced sets are sent one last time. True when the server has everything
 * (false offline: they stay on this phone, under this person's key, until they sign in again).
 */
export async function flushBeforeSignOut(): Promise<boolean> {
	hydrate();
	if (dirty && state.owner) await push();
	return !dirty;
}

/**
 * Signing out, step 2 (the server ended the session): the device forgets this person. Their copy is
 * deleted when the server holds it all; with unsynced sets it stays under their own key (the next
 * person never sees it, and they find it again when they come back).
 */
export function forgetOwnerOnDevice() {
	hydrate();
	if (state.owner && !dirty) removeCopy(keyOf(state.owner));
	if (state.owner) removeCopy(ownerKey(BODY_BASE, state.owner));
	setDeviceOwner(null);
}

/** The server says who is signed in (the shell, at each start and after each sign in). */
export function signedIn(label: string) {
	hydrate();
	setDeviceOwner(label);
	// the session had ended and this copy was left waiting for its owner
	if (state.sync === "auth") syncNow();
}

function useStore<T>(select: (s: State) => T): T {
	return useSyncExternalStore(
		(l) => {
			hydrate();
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => select(state),
		() => select(SERVER),
	);
}

// The logbook as the screens read it: with the food app's weigh-ins when the weight comes from there (never
// saved: every change below works on state.book). The same object as state.book otherwise.
let shown = { book: state.book, body: state.body, view: state.book };
function displayBook(s: State): Logbook {
	if (shown.book !== s.book || shown.body !== s.body)
		shown = {
			book: s.book,
			body: s.body,
			view: withBodyWeights(s.book, s.body),
		};
	return shown.view;
}

export const useBook = () => useStore(displayBook);
/** Where the body weight comes from (the weigh-in card and the weigh-in list follow it). */
export const useBodySource = () => useStore((s) => s.body);
/** The logbook as the screens read it (the coach's context is written from it). */
export const getDisplayBook = () => {
	hydrate();
	return displayBook(state);
};
export const useHydrated = () => useStore((s) => s.hydrated);
export const useSync = () => useStore((s) => s.sync);
export const useLocalOk = () => useStore((s) => s.localOk);
// the chat reads the logbook without rendering a gym screen: load it from the phone first
export const getBook = () => {
	hydrate();
	return state.book;
};

// ---- workouts ----
// The changes themselves live in actions.ts (shared with the MCP server); here they are applied to
// the phone's copy and saved.

export { activeWorkout, liveWorkouts };

export function today() {
	return dayIn(measure().timeZone);
}

const clock = (): Clock => ({ now: Date.now(), today: today(), uid });

export function startWorkout(dayId: DayId): string {
	// a double tap on Start must not open two workouts: the action returns the open one
	const r = actions.startWorkout(state.book, dayId, clock());
	if (r.book !== state.book) commit(r.book);
	return r.id;
}

export function updateSet(
	wid: string,
	eid: string,
	sid: string,
	patch: Partial<SetLog>,
) {
	commit(actions.updateSet(state.book, wid, eid, sid, patch, Date.now()));
}

export function addSet(wid: string, eid: string) {
	commit(actions.addSet(state.book, wid, eid, clock()));
}

export function removeSet(wid: string, eid: string, sid: string) {
	commit(actions.removeSet(state.book, wid, eid, sid, Date.now()));
}

/** Swap a plan slot between its main exercise and the alternative, or for `to` (see actions.ts). */
export function swapExercise(wid: string, eid: string, to?: string) {
	commit(
		actions.swapExercise(
			state.book,
			wid,
			eid,
			clock(),
			to ? { name: to } : undefined,
		),
	);
}

export function setAssisted(wid: string, eid: string, assisted: boolean) {
	commit(actions.setAssisted(state.book, wid, eid, assisted, Date.now()));
}

export function setEntryNote(wid: string, eid: string, note: string) {
	commit(actions.setEntryNote(state.book, wid, eid, note, Date.now()));
}

export function finishWorkout(id: string) {
	commit(actions.finishWorkout(state.book, id, Date.now()));
	clearRest();
	void push();
}

export function reopenWorkout(id: string) {
	commit(actions.reopenWorkout(state.book, id, Date.now()));
}

/** Change a workout. What it returns takes that change back, and nothing done since. */
export function undoable(id: string, change: () => void): () => void {
	const before = state.book.workouts[id];
	change();
	const after = state.book.workouts[id];
	return () => {
		if (before && after)
			commit(actions.restoreWorkout(state.book, before, after, Date.now()));
	};
}

export function deleteWorkout(id: string) {
	commit(actions.deleteWorkout(state.book, id, Date.now()));
	clearRest();
}

// ---- body ----

export function logBody(
	date: string,
	patch: { weight?: number; waist?: number },
) {
	commit(actions.logBody(state.book, date, patch, clock()));
}

export function deleteBody(id: string) {
	if (!state.book.body[id]) return;
	commit(actions.deleteBody(state.book, id, Date.now()));
}

export function restoreBody(id: string) {
	if (!state.book.body[id]) return;
	commit(actions.restoreBody(state.book, id, Date.now()));
}

export function setDeload(until: string | undefined) {
	commit(actions.setDeload(state.book, until, Date.now()));
}

export function setRestSound(on: boolean) {
	commit(actions.setRestSound(state.book, on, Date.now()));
}

// ---- plans ----

/** Use a plan, kept in the logbook from then on. Returns the plan id it replaces (undefined: none). */
export function applyPlan(input: StoredPlan) {
	const r = actions.applyPlan(state.book, input, Date.now());
	commit(r.book);
	return r.before;
}

/** Go back to a plan already stored, or to none (undefined). */
export function selectPlan(id: string | undefined) {
	commit(actions.selectPlan(state.book, id, Date.now()));
}

/** Undo of a plan put in use: back to `before`. False when another was chosen since: that one stays. */
export function undoPlan(used: string, before: string | undefined) {
	const next = actions.undoPlan(state.book, used, before, Date.now());
	const done = next !== state.book;
	commit(next);
	return done;
}

// ---- rest timer (this device only) ----

export type Rest = { endsAt: number; total: number; label: string } | null;
let rest: Rest = null;
const restListeners = new Set<() => void>();
function emitRest() {
	try {
		// stored with its owner: a rest is never picked up again by someone else on this device
		if (rest && state.owner)
			localStorage.setItem(
				TIMER_KEY,
				JSON.stringify({ ...rest, owner: state.owner }),
			);
		else localStorage.removeItem(TIMER_KEY);
	} catch {}
	for (const l of restListeners) l();
}
/** The owner changed: the rest running was the previous person's (its push is forgotten apart). */
function resetRest() {
	rest = null;
	emitRest();
	scheduleBeep();
}
// The end-of-rest beep is scheduled on the audio clock when the set is ticked: iPhones only allow
// sound started from a tap, and a timer in the page may be paused while the screen is off.
let audio: AudioContext | null = null;
let beepNodes: OscillatorNode[] = [];
function scheduleBeep() {
	for (const o of beepNodes) {
		try {
			o.stop();
		} catch {}
	}
	beepNodes = [];
	if (
		!rest ||
		state.book.settings.restSound === false ||
		typeof window === "undefined"
	)
		return;
	try {
		const Ctx =
			window.AudioContext ??
			(window as unknown as { webkitAudioContext: typeof AudioContext })
				.webkitAudioContext;
		audio ??= new Ctx();
		void audio.resume();
		const at =
			audio.currentTime + Math.max(0, (rest.endsAt - Date.now()) / 1000);
		for (const [i, f] of [880, 1320, 880, 1320].entries()) {
			const o = audio.createOscillator();
			const g = audio.createGain();
			const t0 = at + i * 0.2;
			o.frequency.value = f;
			g.gain.setValueAtTime(0.0001, t0);
			g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02);
			g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.17);
			o.connect(g).connect(audio.destination);
			o.start(t0);
			o.stop(t0 + 0.19);
			beepNodes.push(o);
		}
	} catch {}
}

// the server's "Rest over" notification follows every change (see rest-push.ts)
function notifyRest(prev: Rest) {
	restChanged(
		rest && {
			endsAt: rest.endsAt,
			label: rest.label,
			workoutId: activeWorkout(state.book)?.id,
		},
		prev,
	);
}

export function startRest(seconds: number, label: string) {
	const prev = rest;
	rest = { endsAt: Date.now() + seconds * 1000, total: seconds, label };
	emitRest();
	scheduleBeep();
	notifyRest(prev);
}
export function addRest(seconds: number) {
	if (!rest) return;
	const prev = rest;
	rest = {
		...rest,
		endsAt: Math.max(Date.now(), rest.endsAt + seconds * 1000),
		total: Math.max(1, rest.total + seconds),
	};
	emitRest();
	scheduleBeep();
	notifyRest(prev);
}
export function clearRest() {
	const prev = rest;
	rest = null;
	emitRest();
	scheduleBeep();
	notifyRest(prev);
}
export function useRest(): Rest {
	return useSyncExternalStore(
		(l) => {
			if (!rest && typeof window !== "undefined") {
				try {
					const raw = localStorage.getItem(TIMER_KEY);
					const r = raw
						? (JSON.parse(raw) as NonNullable<Rest> & { owner?: string })
						: null;
					if (
						r?.owner &&
						r.owner === deviceOwner() &&
						r.endsAt > Date.now() - 60000
					)
						rest = { endsAt: r.endsAt, total: r.total, label: r.label };
				} catch {}
			}
			restListeners.add(l);
			return () => restListeners.delete(l);
		},
		() => rest,
		() => null,
	);
}
