// Push notifications, the part both sides share (the settings screen, the service worker's payload,
// the server): what a push carries, what a subscription looks like, which push services the server
// ever posts to, and when a new build is announced. Pure: no secret, no database. What a push is
// about and the switches a device stores are the app's (its src/lib/push.ts).

/** The JSON a push carries: the service worker shows it as is. */
export type PushPayload = {
	title: string;
	body: string;
	/** the page a tap opens (same origin, a path) */
	url: string;
	/** a new notification with the same tag replaces the old one */
	tag: string;
	/** alert again when it replaces one still on screen */
	renotify?: boolean;
	/** the open app says it itself (the update banner): shown silent and closed at once, see sw.js */
	inApp?: boolean;
};

/** A push subscription as `PushSubscription.toJSON()` gives it. */
export type SubscriptionJson = {
	endpoint: string;
	keys: { p256dh: string; auth: string };
};

/**
 * The push services browsers subscribe with (Chrome and Android, Safari, Firefox, Edge): the server
 * only ever posts to these, never to a host a request names.
 */
const PUSH_HOSTS = [
	/^fcm\.googleapis\.com$/,
	/^([a-z0-9-]+\.)*push\.apple\.com$/,
	/^updates\.push\.services\.mozilla\.com$/,
	/^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isPushEndpoint(endpoint: string) {
	let u: URL;
	try {
		u = new URL(endpoint);
	} catch {
		return false;
	}
	return (
		u.protocol === "https:" &&
		u.port === "" &&
		!u.username &&
		!u.password &&
		PUSH_HOSTS.some((re) => re.test(u.hostname))
	);
}

export function isSubscription(x: unknown): x is SubscriptionJson {
	if (!x || typeof x !== "object") return false;
	const s = x as SubscriptionJson;
	return (
		typeof s.endpoint === "string" &&
		s.endpoint.length < 2000 &&
		isPushEndpoint(s.endpoint) &&
		typeof s.keys?.p256dh === "string" &&
		typeof s.keys?.auth === "string" &&
		s.keys.p256dh.length < 200 &&
		s.keys.auth.length < 100
	);
}

/** A payload checked before it is sent: a relative path, a tag, short texts; `fallback` names the app
 * when the payload has no title or tag. */
export function cleanPayload(
	p: PushPayload,
	fallback: { title: string; tag: string },
): PushPayload {
	const url =
		typeof p.url === "string" &&
		p.url.startsWith("/") &&
		!p.url.startsWith("//")
			? p.url
			: "/";
	const cut = (s: string, n: number) => {
		const t = s.replace(/\s+/g, " ").trim();
		return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
	};
	return {
		...p,
		title: cut(p.title || fallback.title, 80),
		body: cut(p.body ?? "", 180),
		url,
		tag: cut(p.tag || fallback.tag, 64),
	};
}

/**
 * A server start, once its build has served long enough to be the one running: announce it or not.
 * - no version known (dev, a build without one): never;
 * - nothing announced yet (the first start with this feature): only record it, an update nobody
 *   waited for is not news;
 * - the version already announced (a restart, a second instance): nothing.
 */
export function announceDecision(
	current: string | null | undefined,
	last: string | null | undefined,
): "announce" | "record" | "skip" {
	if (!current) return "skip";
	if (!last) return "record";
	return current === last ? "skip" : "announce";
}
