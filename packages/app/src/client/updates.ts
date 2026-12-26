// App updates. A home-screen app on iOS is rarely reloaded: iOS freezes it and wakes it as it was, so
// a deploy never reaches a page already open. The page asks the server which build it runs
// (/api/version) on start, each time the app comes back to the screen, and every few minutes while it
// stays on it; a different build is offered (src/client/update-prompt.tsx), and the user's tap
// reloads into it. The service worker serves pages network first: a reload is all it takes.
// A new service worker waits for the page (src/sw/sw.js): the tap lets it take over, or the page
// does it quietly when it already runs the build that shipped it.

import { useSyncExternalStore } from "react";

import { type Build, due, isUpdate } from "../build";
import { BUILD, storageKey } from "../identity";

export type UpdateState =
	| { status: "idle" }
	| { status: "checking" }
	| { status: "current" }
	| { status: "available"; remote: Build }
	| { status: "offline" }
	| { status: "error" };

let state: UpdateState = { status: "idle" };
const listeners = new Set<() => void>();
function set(next: UpdateState) {
	state = next;
	for (const l of listeners) l();
}
const IDLE: UpdateState = { status: "idle" };

/** Where the update check stands (the server render: idle). */
export function useAppUpdate() {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => state,
		() => IDLE,
	);
}

/** Checks while the app stays on screen (an opened or woken app checks at once). */
const EVERY = 5 * 60_000;
/** focus, visibilitychange and pageshow come together: one check for the lot */
const BURST = 10_000;
let lastCheck = 0;
let pending: Promise<UpdateState> | null = null;
let loud = false;

const registration = () =>
	"serviceWorker" in navigator
		? navigator.serviceWorker.getRegistration().catch(() => undefined)
		: Promise.resolve(undefined);

/**
 * Asks the server for its build. Quiet (the automatic checks): offline or failing, nothing changes.
 * Manual (Settings): says checking, offline, or that the check failed.
 */
export function checkForUpdate(manual = false): Promise<UpdateState> {
	if (manual) {
		loud = true;
		if (state.status !== "available") set({ status: "checking" });
	}
	if (!navigator.onLine) {
		if (loud) {
			loud = false;
			if (state.status !== "available") set({ status: "offline" });
		}
		return Promise.resolve(state);
	}
	if (pending) return pending;
	lastCheck = Date.now();
	pending = (async () => {
		// a new service worker, if the deploy brought one: it installs and waits for the page
		void registration().then((r) => r?.update().catch(() => {}));
		// no answer at all (no signal, or one too weak to finish in time): offline. A wrong answer: error
		let reached = false;
		try {
			const res = await fetch("/api/version", {
				cache: "no-store",
				signal: AbortSignal.timeout(10_000),
			});
			reached = true;
			if (!res.ok) throw new Error(String(res.status));
			const remote: unknown = await res.json();
			if (isUpdate(BUILD, remote)) set({ status: "available", remote });
			else {
				set({ status: "current" });
				void activateWaiting();
			}
		} catch {
			if (loud && state.status !== "available")
				set({ status: reached ? "error" : "offline" });
		} finally {
			loud = false;
			pending = null;
		}
		return state;
	})();
	return pending;
}

/**
 * This page runs the build deployed last, and a service worker from that same deploy waits: let it
 * take over now, no reload (it serves this page as well as the old one did).
 */
async function activateWaiting() {
	const reg = await registration();
	if (reg?.waiting && navigator.serviceWorker.controller)
		reg.waiting.postMessage({ type: "SKIP_WAITING" });
}

/** Set before the reload, read after it: the build the update left. */
const UPDATED_FROM_KEY = storageKey("updated-from");
let reloading = false;

/**
 * The user's tap: the waiting service worker (if any) takes over, then one reload loads the new HTML
 * and assets. Once per page: a second tap, or a second controllerchange, does nothing.
 */
export async function applyUpdate() {
	if (reloading) return;
	reloading = true;
	try {
		sessionStorage.setItem(UPDATED_FROM_KEY, BUILD.id);
	} catch {}
	const reg = await registration();
	const sw = reg?.installing ?? reg?.waiting;
	if (sw && navigator.serviceWorker.controller) {
		await new Promise<void>((done) => {
			// never stuck on a worker that fails to install: the reload goes ahead after a few seconds
			const t = setTimeout(done, 4000);
			navigator.serviceWorker.addEventListener(
				"controllerchange",
				() => {
					clearTimeout(t);
					done();
				},
				{ once: true },
			);
			const go = () => {
				if (sw.state === "installed") sw.postMessage({ type: "SKIP_WAITING" });
			};
			sw.addEventListener("statechange", go);
			go();
		});
	}
	window.location.reload();
}

/** After an update: the build it left, once (null when this load was not an update). */
export function takeUpdatedFrom() {
	try {
		const from = sessionStorage.getItem(UPDATED_FROM_KEY);
		sessionStorage.removeItem(UPDATED_FROM_KEY);
		return from && from !== BUILD.id ? from : null;
	} catch {
		return null;
	}
}

/**
 * Registers the service worker and checks for updates: now, when the app comes back to the screen,
 * when the signal comes back, and every few minutes while it stays open. Returns the cleanup.
 */
export function watchUpdates() {
	if ("serviceWorker" in navigator)
		// never the HTTP cache for the worker script: a deploy's sw.js is seen on the next check
		navigator.serviceWorker
			.register("/sw.js", { updateViaCache: "none" })
			.then((reg) => {
				// a worker shipped by this very build (installed after this page loaded) takes over quietly.
				// Asked again once it is installed: the state of the last check may predate the deploy
				reg.addEventListener("updatefound", () => {
					const sw = reg.installing;
					sw?.addEventListener("statechange", async () => {
						if (sw.state !== "installed") return;
						if (pending) await pending;
						const s = await checkForUpdate();
						if (s.status === "current") void activateWaiting();
					});
				});
			})
			.catch(() => {});
	const wake = () => {
		if (
			document.visibilityState === "visible" &&
			due(lastCheck, Date.now(), BURST)
		)
			void checkForUpdate();
	};
	const onShow = (e: PageTransitionEvent) => {
		if (e.persisted) wake();
	};
	const tick = setInterval(() => {
		if (
			document.visibilityState === "visible" &&
			due(lastCheck, Date.now(), EVERY)
		)
			void checkForUpdate();
	}, 30_000);
	document.addEventListener("visibilitychange", wake);
	window.addEventListener("pageshow", onShow);
	window.addEventListener("focus", wake);
	window.addEventListener("online", wake);
	void checkForUpdate();
	return () => {
		clearInterval(tick);
		document.removeEventListener("visibilitychange", wake);
		window.removeEventListener("pageshow", onShow);
		window.removeEventListener("focus", wake);
		window.removeEventListener("online", wake);
	};
}
