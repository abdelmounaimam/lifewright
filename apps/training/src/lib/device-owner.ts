// Who this device's personal data belongs to: the access label of the person signed in here. Every
// store kept in the browser (logbook, chat threads, drafts, push switches, rest timer) is scoped by it
// and follows it: when the owner changes (another code entered, a sign out, another tab signing in as
// someone else), each store drops what it holds in memory and loads the new owner's own copy. Nothing
// of one owner is ever shown to, merged into or sent for another.
//
// The label comes from the server only (the session check of the frame, the logbook's x-book-owner
// header): the device never decides it. The frame wipes the pages kept for offline and the subscription
// to notifications by itself (packages/app/src/client/device.ts).

import { storageKey } from "@lifewright/app/identity";

const KEY = storageKey("book-owner:v1");

type Listener = (next: string | null, prev: string | null) => void;
const listeners = new Set<Listener>();
// what this tab last knew, to tell listeners what changed when another tab writes the pointer
let known: string | null | undefined;
// storage blocked (private mode): the owner lives in memory for this visit
let memory: string | null = null;

function read(): string | null {
	try {
		const v = localStorage.getItem(KEY);
		return v ? v : null;
	} catch {
		return memory;
	}
}

/** The owner of this device's data, or null (never signed in here, or signed out). */
export function deviceOwner(): string | null {
	if (typeof window === "undefined") return null;
	const v = read();
	known = v;
	return v;
}

/** Record the owner the server named (null: signed out). Every store follows, synchronously. */
export function setDeviceOwner(next: string | null) {
	if (typeof window === "undefined") return;
	const prev = deviceOwner();
	if (prev === next) return;
	try {
		localStorage.setItem(KEY, next ?? "");
	} catch {
		memory = next;
	}
	known = next;
	changed(next, prev);
}

/** Called with (next, prev) every time the owner changes, in this tab or in another one. */
export function onDeviceOwner(fn: Listener) {
	listeners.add(fn);
	watchOtherTabs();
	return () => listeners.delete(fn);
}

function changed(next: string | null, prev: string | null) {
	if (prev !== null) forgetVisit();
	for (const l of [...listeners]) {
		try {
			l(next, prev);
		} catch (err) {
			console.error("[owner]", err);
		}
	}
}

let watching = false;
function watchOtherTabs() {
	if (watching || typeof window === "undefined") return;
	watching = true;
	window.addEventListener("storage", (e) => {
		if (e.key !== KEY) return;
		const prev = known ?? null;
		const next = e.newValue ? e.newValue : null;
		known = next;
		if (prev !== next) changed(next, prev);
	});
}

/** The key under which `base` keeps `owner`'s copy in localStorage. */
export const ownerKey = (base: string, owner: string) =>
	`${base}:${encodeURIComponent(owner)}`;

/** The header value that tells the server whose copy a request carries (labels may be non ASCII). */
export const ownerHeader = (owner: string) => encodeURIComponent(owner);

/** The header that names whose copy an answer or a request carries. */
export const OWNER_HEADER = "x-book-owner";

/** The previous owner leaves this device: this visit's memory of the screens (the last conversation,
 * tabs) and the notifications still in the tray. */
function forgetVisit() {
	try {
		for (let i = sessionStorage.length - 1; i >= 0; i--) {
			const k = sessionStorage.key(i);
			if (k?.startsWith(storageKey("visit:"))) sessionStorage.removeItem(k);
		}
	} catch {}
	try {
		if (typeof navigator !== "undefined" && "serviceWorker" in navigator)
			void navigator.serviceWorker
				.getRegistration()
				.then(async (reg) => {
					for (const n of (await reg?.getNotifications()) ?? []) n.close();
				})
				.catch(() => {});
	} catch {}
}

/** A name in sessionStorage for something of this visit, forgotten when the owner changes. */
export const visitKey = (name: string) => storageKey(`visit:${name}`);
