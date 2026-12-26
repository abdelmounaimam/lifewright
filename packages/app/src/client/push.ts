// Push notifications in the browser: support, permission, and this device's one switch (subscribed or
// not; the server keeps the subscription, its address is mirrored here). Which kinds of notification
// the person gets is chosen once for the account. Settings drives it (useNotifications); signing out
// calls forgetDevicePush.

import { useCallback, useEffect, useState } from "react";

import { storageKey } from "../identity";
import type { NotificationChoice } from "../notifications";

/** localStorage: the address this device is subscribed with. */
const KEY = storageKey("push:v1");
/** Said on the window when this device's notifications are forgotten (signing out). */
const RESET = storageKey("push-reset");

function readLocal(): string | null {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null;
	}
}
/** The address this device gets its notifications at, or null when they are off here. */
export const pushEndpoint = () => readLocal();
function writeLocal(endpoint: string | null) {
	try {
		if (endpoint) localStorage.setItem(KEY, endpoint);
		else localStorage.removeItem(KEY);
	} catch {}
}

export type Support = "ok" | "install" | "unsupported";

/** An iPhone or iPad (iPadOS says it is a Mac, with touch). */
export function isIOS() {
	return (
		typeof navigator !== "undefined" &&
		(/iPhone|iPad|iPod/.test(navigator.userAgent) ||
			(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))
	);
}

/** Opened from the Home Screen (iOS) or installed (Android, desktop). */
export function isStandalone() {
	return (
		typeof window !== "undefined" &&
		(window.matchMedia("(display-mode: standalone)").matches ||
			(navigator as { standalone?: boolean }).standalone === true)
	);
}

/**
 * "install": an iPhone or iPad in Safari, where web push exists only for an app added to the Home
 * Screen (iOS 16.4 or later). "unsupported": no Push API at all.
 */
export function pushSupport(): Support {
	if (typeof window === "undefined") return "unsupported";
	const ok =
		"serviceWorker" in navigator &&
		"PushManager" in window &&
		"Notification" in window;
	if (isIOS() && !isStandalone()) return "install";
	return ok ? "ok" : "unsupported";
}

function keyBytes(base64url: string) {
	const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
		.replace(/-/g, "+")
		.replace(/_/g, "/");
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
	if (!a) return false;
	const x = new Uint8Array(a);
	return x.length === b.length && x.every((v, i) => v === b[i]);
}

/** The service worker, if it runs (production only: the dev server registers none). */
async function registration() {
	const reg = await Promise.race([
		navigator.serviceWorker.ready,
		new Promise<null>((r) => setTimeout(() => r(null), 4000)),
	]);
	if (!reg)
		throw new Error(
			"The app’s background helper isn’t running. Reload the app and try again.",
		);
	return reg;
}

/** A step that may hang (the push service out of reach on a weak signal): an error after `ms`. */
export function within<T>(p: Promise<T>, ms: number, message: string) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		p,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(message)), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

const SUBSCRIBE_MS = 15_000;
const UNREACHABLE =
	"Couldn’t reach the push service. Try again with a better connection.";

/** What the server says about notifications (GET /api/push). */
type ServerState = {
	enabled: boolean;
	publicKey: string | null;
	/** whether it knows this device; null when no device was asked about, or it does not */
	device: boolean | null;
	kinds: NotificationChoice[];
};

async function api<T>(
	method: string,
	body?: unknown,
	path = "/api/push",
): Promise<T> {
	const res = await fetch(path, {
		method,
		cache: "no-store",
		headers: { "content-type": "application/json" },
		body: body ? JSON.stringify(body) : undefined,
	});
	const answer = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok)
		throw new Error(answer.error ?? `The server answered ${res.status}.`);
	return answer;
}

const askServer = (endpoint?: string) =>
	api<ServerState>(
		"GET",
		undefined,
		endpoint
			? `/api/push?endpoint=${encodeURIComponent(endpoint)}`
			: "/api/push",
	);

/** What to say about a failure: a network error (a TypeError in fetch) is about the connection. */
function reason(err: unknown, fallback: string) {
	if (err instanceof TypeError)
		return "Couldn’t reach the server. Check your connection.";
	if (err instanceof DOMException && err.name === "NotAllowedError")
		return "Notifications aren’t allowed for this app.";
	return err instanceof Error && err.message ? err.message : fallback;
}

export type NotificationsState = {
	support: Support;
	permission: NotificationPermission;
	/** null: not known yet (loading, or the server is out of reach) */
	server: Pick<ServerState, "enabled" | "publicKey"> | null;
	/** the account's choices, null while not known */
	kinds: NotificationChoice[] | null;
	/** this device gets notifications */
	on: boolean;
	/** the first look at this device is done (before it, show no state) */
	ready: boolean;
	busy: boolean;
	error: string | null;
};

/** The one word for the Notifications row in Settings. */
export type NotificationsStatus =
	| "loading"
	| "unsupported"
	| "install"
	| "denied"
	| "server-off"
	| "on"
	| "off";

export function notificationsStatus(
	s: Pick<
		NotificationsState,
		"ready" | "server" | "support" | "permission" | "on"
	>,
): NotificationsStatus {
	if (!s.ready) return "loading";
	// the server first: with no push keys, nothing this device does (install, allow) would help
	if (s.server && !s.server.enabled) return "server-off";
	if (s.support === "unsupported") return "unsupported";
	if (s.support === "install") return "install";
	if (s.permission === "denied") return "denied";
	return s.on ? "on" : "off";
}

/** The notifications part of Settings: state and the actions, each run from a tap. */
export type Notifications = ReturnType<typeof useNotifications>;

export function useNotifications() {
	const [s, setS] = useState<NotificationsState>({
		support: "unsupported",
		permission: "default",
		server: null,
		kinds: null,
		on: false,
		ready: false,
		busy: false,
		error: null,
	});
	const patch = useCallback(
		(p: Partial<NotificationsState>) => setS((x) => ({ ...x, ...p })),
		[],
	);

	// forgotten (signed out, maybe still on screen when offline): the switch says so
	useEffect(() => {
		const off = () => patch({ on: false, error: null });
		window.addEventListener(RESET, off);
		return () => window.removeEventListener(RESET, off);
	}, [patch]);

	// what this device has: the subscription, and what the server holds for it (put back if lost)
	useEffect(() => {
		const support = pushSupport();
		const local = readLocal();
		patch({
			support,
			permission: support === "ok" ? Notification.permission : "default",
			on: local !== null,
		});
		let alive = true;
		void (async () => {
			try {
				// no push here (an iPhone outside the Home Screen, an old browser): the server's state
				// still decides what Settings says first ("not available yet")
				const reg =
					support === "ok"
						? await navigator.serviceWorker.getRegistration()
						: undefined;
				const sub = await reg?.pushManager.getSubscription();
				const server = await askServer(sub?.endpoint).catch(() => null);
				if (!alive) return;
				patch({ server, kinds: server?.kinds ?? null });
				if (support !== "ok") return;
				if (!sub || Notification.permission !== "granted") {
					// no subscription (permission withdrawn in the phone's settings, or never asked): off
					writeLocal(null);
					patch({ on: false, permission: Notification.permission });
				} else if (server?.device) {
					writeLocal(sub.endpoint);
					patch({ on: true });
				} else if (server?.enabled && local === sub.endpoint) {
					// the server lost it (removed, or a fresh database): send it again
					await api("PUT", { subscription: sub.toJSON() }).catch(() => {});
				}
			} catch {
				// out of reach: the switch shows what this device last knew
			} finally {
				if (alive) patch({ ready: true });
			}
		})();
		return () => {
			alive = false;
		};
	}, [patch]);

	/** Subscribes this device. */
	const subscribe = useCallback(async () => {
		// the first await of the tap: the permission prompt
		let permission = Notification.permission;
		if (permission === "default")
			permission = await Notification.requestPermission();
		patch({ permission });
		if (permission !== "granted") return false;
		const server = s.server ?? (await askServer());
		if (!server.enabled || !server.publicKey) {
			patch({ server });
			throw new Error("Notifications are off on the server.");
		}
		const reg = await registration();
		const key = keyBytes(server.publicKey);
		let sub = await reg.pushManager.getSubscription();
		// keys changed on the server since this device subscribed: subscribe again
		if (sub && !sameKey(sub.options.applicationServerKey, key)) {
			await sub.unsubscribe().catch(() => false);
			sub = null;
		}
		// the browser asks its push service (Google, Apple, Mozilla) for an address, then the server keeps
		// it: both need a connection, and a subscribe can hang for minutes without it
		let late = false;
		const kept = sub;
		const endpoint = await within(
			(async () => {
				const live =
					kept ??
					(await reg.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: key,
					}));
				// given up already: the next tap sends it (a switch shown off stays off)
				if (late) throw new Error(UNREACHABLE);
				await api("PUT", { subscription: live.toJSON() });
				return live.endpoint;
			})(),
			SUBSCRIBE_MS,
			UNREACHABLE,
		).catch((err: unknown) => {
			late = true;
			throw err;
		});
		writeLocal(endpoint);
		patch({ on: true });
		return true;
	}, [s.server, patch]);

	/** Forgets this device everywhere. */
	const unsubscribe = useCallback(async () => {
		const reg = await registration();
		const sub = await reg.pushManager.getSubscription();
		if (sub) {
			await api("DELETE", { endpoint: sub.endpoint }).catch(() => {});
			await sub.unsubscribe().catch(() => false);
		}
		writeLocal(null);
		patch({ on: false });
		return true;
	}, [patch]);

	/** Busy while it runs, its error kept in the state; false when it failed. */
	const act = useCallback(
		async (action: () => Promise<boolean>, fallback: string) => {
			patch({ busy: true, error: null });
			try {
				return await action();
			} catch (err) {
				patch({ error: reason(err, fallback) });
				return false;
			} finally {
				patch({ busy: false });
			}
		},
		[patch],
	);

	/**
	 * This device's switch. Must run from the tap itself: iOS asks for permission only from a gesture.
	 * True when it changed.
	 */
	const setEnabled = useCallback(
		(on: boolean) =>
			act(on ? subscribe : unsubscribe, "Couldn’t change notifications."),
		[act, subscribe, unsubscribe],
	);

	const sendTest = useCallback(
		() =>
			act(async () => {
				const endpoint = readLocal();
				if (!endpoint) return false;
				await api("POST", { endpoint }, "/api/push/send-test");
				return true;
			}, "Couldn’t send the test."),
		[act],
	);

	/** A kind of notification on or off, for the account. */
	const setKind = useCallback(
		(kind: string, on: boolean) =>
			act(async () => {
				const { kinds } = await api<Pick<ServerState, "kinds">>("PATCH", {
					kind,
					on,
				});
				patch({ kinds });
				return true;
			}, "Couldn’t save that."),
		[act, patch],
	);

	return {
		...s,
		status: notificationsStatus(s),
		setEnabled,
		sendTest,
		setKind,
	};
}

/**
 * Signing out: this device stops getting the account's notifications. The server forgets its
 * subscription, the browser drops it, the device forgets its switches. Each step is capped and may
 * fail (offline): the local part always happens, the server part is best effort (a push to an address
 * the browser dropped comes back "gone", and the server removes it).
 */
export async function forgetDevicePush() {
	if (typeof window === "undefined") return;
	const endpoint = readLocal();
	writeLocal(null);
	window.dispatchEvent(new Event(RESET));
	if (!("serviceWorker" in navigator)) return;
	try {
		const reg = await within(
			navigator.serviceWorker.getRegistration(),
			3000,
			"no worker",
		);
		const sub = await reg?.pushManager.getSubscription();
		const target = sub?.endpoint ?? endpoint;
		await Promise.allSettled([
			target
				? within(
						fetch("/api/push", {
							method: "DELETE",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ endpoint: target }),
						}),
						5000,
						"timeout",
					)
				: null,
			sub ? within(sub.unsubscribe(), 5000, "timeout") : null,
		]);
	} catch {
		// no worker, or it did not answer: nothing more this device can do
	}
}

/**
 * A tap on a notification while the app is open: the service worker focuses this window and asks it
 * to open the notification's page (in the app, no reload). The reply tells it the page did.
 */
export function listenForOpen(open: (url: string) => void) {
	if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
		return () => {};
	const onMessage = (e: MessageEvent) => {
		const d = e.data as { type?: string; url?: string } | null;
		if (d?.type !== "push-open" || typeof d.url !== "string") return;
		if (!d.url.startsWith("/") || d.url.startsWith("//")) return;
		open(d.url);
		e.ports[0]?.postMessage("ok");
	};
	navigator.serviceWorker.addEventListener("message", onMessage);
	return () =>
		navigator.serviceWorker.removeEventListener("message", onMessage);
}
