// The rest timer's notification: the server sends "Rest over" when the rest ends, so it arrives with
// the phone locked. Every change (start, ±15 s, Skip, a workout finished or discarded) is sent at once;
// a request that fails (bad signal at the gym) is sent again when the signal comes back, rebuilt then
// from the rest as it stands (see restRequest), and numbered so a late one never undoes a newer one.

import { storageKey } from "@lifewright/app/identity";
import { pushEndpoint } from "@lifewright/app/push";

import { onDeviceOwner } from "#/lib/device-owner";
import { REST_TAG, type RestWant, restRequest } from "#/lib/push";

const KEY = storageKey("rest-push:v1");
// the last change, and whether the server has it
let want: (RestWant & { sent: boolean }) | null = null;
let inflight = false;
let again = false;
let retry: ReturnType<typeof setTimeout> | null = null;
let watching = false;

function load() {
	if (want || typeof window === "undefined") return;
	try {
		want = JSON.parse(localStorage.getItem(KEY) ?? "null");
	} catch {}
}
function save() {
	try {
		localStorage.setItem(KEY, JSON.stringify(want));
	} catch {}
}

function watch() {
	if (watching || typeof window === "undefined") return;
	watching = true;
	window.addEventListener("online", () => void flush());
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") void flush();
	});
}

/**
 * The rest changed. `prev`: the rest it replaces, so a rest cleared after it ended (the "Go" card
 * closing) costs no request: its notification has already gone.
 */
export function restChanged(
	rest: RestWant["rest"],
	prev: { endsAt: number } | null,
) {
	if (typeof window === "undefined") return;
	load();
	watch();
	const on = pushEndpoint() !== null;
	// nothing to tell: notifications off and nothing pending, or a rest over clearing itself
	if (!on && (!want || want.sent || !want.rest)) return;
	if (!rest && prev && prev.endsAt <= Date.now() && (!want || want.sent))
		return;
	// strictly increasing, even if the phone's clock goes back
	const seq = Math.max(Date.now(), (want?.seq ?? 0) + 1);
	want = { seq, rest: on ? rest : null, sent: false };
	save();
	void flush();
}

/**
 * Signing out: whatever this phone still meant to tell the server about its rest is dropped (the
 * server forgets the device's rest with its subscription).
 */
export function forgetRestPush() {
	want = null;
	again = false;
	if (retry) clearTimeout(retry);
	retry = null;
	try {
		localStorage.removeItem(KEY);
	} catch {}
}

// what was meant for the server about a rest belongs to the person who started it
if (typeof window !== "undefined") onDeviceOwner(() => forgetRestPush());

/**
 * The app is on screen: it shows the rest itself (the timer, or the Go card), so a "Rest over" still
 * in the tray from while it was away is closed. One shown while a new rest runs is an older one.
 */
export async function closeRestNotices() {
	if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
		return;
	try {
		const reg = await navigator.serviceWorker.getRegistration();
		for (const n of (await reg?.getNotifications({ tag: REST_TAG })) ?? [])
			n.close();
	} catch {}
}

async function flush() {
	load();
	if (!want || want.sent) return;
	if (inflight) {
		again = true;
		return;
	}
	const endpoint = pushEndpoint();
	const w = want;
	// no rest lasts that long: whatever it was about is over on the server too
	if (!endpoint || Date.now() - w.seq > 30 * 60 * 1000) {
		// unsubscribed since (nothing on the server can fire for this phone), or too old to matter
		w.sent = true;
		save();
		return;
	}
	inflight = true;
	try {
		const req = restRequest(w, endpoint, Date.now());
		const res = await fetch("/api/push/rest", {
			method: req.method,
			headers: { "content-type": "application/json" },
			body: JSON.stringify(req.body),
			keepalive: true,
		});
		// 4xx: the server will never take it (signed out, no subscription): retrying would not help
		if (res.ok || (res.status >= 400 && res.status < 500)) {
			if (want === w) {
				w.sent = true;
				save();
			}
		} else throw new Error(String(res.status));
	} catch {
		// offline or server down: again on "online", on coming back to the app, or in 10 s
		if (!retry)
			retry = setTimeout(() => {
				retry = null;
				void flush();
			}, 10_000);
	} finally {
		inflight = false;
		if (again) {
			again = false;
			void flush();
		}
	}
}
