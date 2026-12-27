// The service worker of every app (production only, registered by src/client/updates.ts): the app opens
// with no signal (its pages and assets from the cache, the screens then say they are offline), and it
// shows push notifications. Pages: network first, the last copy when offline. Hashed assets: cache
// first. The API and server functions never go through the cache: what a screen reads is always live.
// A cached page carries the data it was drawn with: the page cache goes when the person signs out
// (src/client/reads.ts sends CLEAR_PAGES) and when the server sends a page back to /signin or answers
// 401 (the session ended), so a signed out device opens nothing offline.

// replaced by the id and the name of module.json (src/vite/public-files.ts)
const APP = { id: "example", name: "Example" };

const PAGES = `${APP.id}-pages-v1`;
// the offline copy of reads, written by the page (src/client/reads.ts): kept across workers
const READS = `${APP.id}-pages-reads`;
const ASSETS = `${APP.id}-assets-v1`;
// what the worker remembers between runs: the build whose assets the cache was last pruned for
const META = `${APP.id}-meta-v1`;
const BUILD_KEY = "/__sw/build";

// ---- lifecycle and updates ----
// A new worker installs and waits: the page lets it take over (src/client/updates.ts), on the user's
// Update tap, or quietly once the page runs the build that shipped it. Never mid session on its own.
// The first install takes over at once (clients.claim below): no page has a worker yet.
// bumped on every wipe: a page fetched before it is not put back afterwards
let generation = 0;
// every page cache, the offline copy of reads included
function clearPages() {
	generation++;
	return caches
		.keys()
		.then((keys) =>
			Promise.all(
				keys
					.filter((k) => k.startsWith(`${APP.id}-pages-`))
					.map((k) => caches.delete(k)),
			),
		);
}
self.addEventListener("message", (e) => {
	if (e.data?.type === "SKIP_WAITING") self.skipWaiting();
	if (e.data?.type === "CLEAR_PAGES") e.waitUntil(clearPages());
});
self.addEventListener("activate", (e) => {
	e.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((k) => ![PAGES, READS, ASSETS, META].includes(k))
						.map((k) => caches.delete(k)),
				),
			)
			.then(() => self.clients.claim()),
	);
});

// ---- the assets of past builds ----
// sw.js is the same file from build to build, so no new worker comes with a deploy and `activate`
// never runs again: the hashed /assets/ files of every past build would stay in the cache forever.
// Instead, after a page comes from the network, the worker asks /api/version which build is deployed.
// When it changed since the last prune, it lists every file the current build can load: the /assets/
// paths named in that page, then, file by file, the paths named inside each script and stylesheet
// (the lazy route chunks, the fonts). Files already cached are read from the cache; the other scripts
// and stylesheets are fetched and cached (the new build then opens offline on any screen). Every cached /assets/ file the current
// build does not name goes. Nothing is deleted unless the whole list was read: offline or on a
// failure, the old files stay and the next page tries again.
// "/assets/x.js" or "assets/x.js" anywhere; "./x.js" between quotes (chunks import their siblings)
const ASSET_REF =
	/(?:\/?assets\/|(?<=["'`]\.\/))[\w.-]+\.(?:js|mjs|css|wasm|woff2?|png|svg|jpe?g|webp)/g;
const MAX_FILES = 400;

/** The /assets/ paths named in a page or a script: "/assets/x-1a2b.js". Exported for the tests. */
function assetRefs(text) {
	const out = new Set();
	for (const [m] of text.matchAll(ASSET_REF))
		out.add(
			m.startsWith("/")
				? m
				: m.startsWith("assets/")
					? `/${m}`
					: `/assets/${m}`,
		);
	return out;
}

/** Every /assets/ path the build of `html` can load, reading scripts from `read(path)`. */
async function buildFiles(html, read) {
	const files = assetRefs(html);
	const queue = [...files];
	while (queue.length) {
		const path = queue.shift();
		if (!/\.(?:m?js|css)$/.test(path)) continue;
		if (files.size > MAX_FILES) throw new Error("too many files");
		const text = await read(path);
		for (const ref of assetRefs(text))
			if (!files.has(ref)) {
				files.add(ref);
				queue.push(ref);
			}
	}
	return files;
}

let pruning = null;
function pruneAssets(html) {
	if (!pruning)
		pruning = (async () => {
			const res = await fetch("/api/version", { cache: "no-store" });
			if (!res.ok) return;
			const { id } = await res.json();
			if (typeof id !== "string" || !id) return;
			const meta = await caches.open(META);
			const last = await meta.match(BUILD_KEY);
			if (last && (await last.text()) === id) return;
			const cache = await caches.open(ASSETS);
			const read = async (path) => {
				const hit = await cache.match(path);
				if (hit) return hit.text();
				// offline, fetch throws and the prune stops; a path that is not a file (a name that only
				// looked like one, in a library's text) answers 404 and is simply not read
				const fresh = await fetch(path);
				if (!fresh.ok) return "";
				await cache.put(path, fresh.clone());
				return fresh.text();
			};
			const keep = await buildFiles(html, read);
			for (const req of await cache.keys()) {
				const path = new URL(req.url).pathname;
				if (path.startsWith("/assets/") && !keep.has(path))
					await cache.delete(req);
			}
			await meta.put(BUILD_KEY, new Response(id));
		})()
			.catch(() => {})
			.finally(() => {
				pruning = null;
			});
	return pruning;
}

self.addEventListener("fetch", (e) => {
	const req = e.request;
	if (req.method !== "GET") return;
	const url = new URL(req.url);
	if (
		url.origin !== self.location.origin ||
		url.pathname.startsWith("/api/") ||
		url.pathname.startsWith("/_serverFn") ||
		url.pathname.startsWith("/oauth/") ||
		url.pathname.startsWith("/.well-known/")
	)
		return;

	if (req.mode === "navigate") {
		const gen = generation;
		e.respondWith(
			fetch(req)
				.then((res) => {
					// signed out or the session gone: no page of this device stays readable offline
					const signedOut =
						res.status === 401 ||
						(res.redirected && new URL(res.url).pathname === "/signin");
					if (signedOut) e.waitUntil(clearPages());
					else if (res.ok) {
						// the deployed build's page: past builds' assets can go (see pruneAssets)
						if ((res.headers.get("content-type") || "").includes("text/html"))
							e.waitUntil(
								res
									.clone()
									.text()
									.then(pruneAssets, () => {}),
							);
						const copy = res.clone();
						e.waitUntil(
							caches
								.open(PAGES)
								.then((c) =>
									gen === generation
										? c.put(
												["/", "/signin"].includes(url.pathname)
													? url.pathname
													: req,
												copy,
											)
										: undefined,
								),
						);
					}
					return res;
				})
				// offline: this page's last copy, else the first screen. Never the first screen's HTML under another
				// URL: the app would hydrate the wrong screen, so it is a redirect
				.catch(async () => {
					const hit = await caches.match(req);
					if (hit) return hit;
					if (url.pathname !== "/" && (await caches.match("/")))
						return Response.redirect("/", 302);
					const home = await caches.match("/");
					if (home) return home;
					// signed out: only the door (it holds no data) is left
					if (url.pathname !== "/signin" && (await caches.match("/signin")))
						return Response.redirect("/signin", 302);
					return Response.error();
				}),
		);
		return;
	}
	// unhashed files (manifest, icons, fonts) keep their name from build to build: the cached copy now,
	// the server's in the cache for next time, so a new icon or manifest is not stuck forever
	if (
		!url.pathname.startsWith("/assets/") &&
		/\.(woff2?|svg|png|ico|webmanifest)$/.test(url.pathname)
	) {
		const fresh = fetch(req).then((res) => {
			// a picture that a route of the app gives to one person is not a file of the app
			const shared = !/private|no-store/.test(
				res.headers.get("cache-control") || "",
			);
			if (res.ok && shared) {
				const copy = res.clone();
				void caches.open(ASSETS).then((c) => c.put(req, copy));
			}
			return res;
		});
		e.respondWith(caches.match(req).then((hit) => hit || fresh));
		e.waitUntil(
			fresh.then(
				() => {},
				() => {},
			),
		);
		return;
	}
	// hashed build files, cache first
	if (url.pathname.startsWith("/assets/")) {
		e.respondWith(
			caches.match(req).then(
				(hit) =>
					hit ||
					fetch(req).then((res) => {
						if (res.ok) {
							const copy = res.clone();
							void caches.open(ASSETS).then((c) => c.put(req, copy));
						}
						return res;
					}),
			),
		);
	}
});

// ---- Push notifications ----
// The server pushes JSON: { title, body, url, tag, renotify, inApp } (src/notifications.ts). Safari revokes
// a subscription whose pushes show nothing (no silent push), so EVERY push shows a notification. When
// the app is on screen and says it itself (inApp: the update banner), the notification comes silent
// and is closed at once: one alert, the app's. Reminders and the test notification always show.
self.addEventListener("push", (e) => {
	let data = {};
	try {
		data = e.data ? e.data.json() : {};
	} catch {
		data = { body: e.data ? e.data.text() : "" };
	}
	const url =
		typeof data.url === "string" &&
		data.url.startsWith("/") &&
		!data.url.startsWith("//")
			? data.url
			: "/";
	const tag = typeof data.tag === "string" && data.tag ? data.tag : APP.id;
	e.waitUntil(
		(async () => {
			const wins = await self.clients.matchAll({
				type: "window",
				includeUncontrolled: true,
			});
			const quiet =
				Boolean(data.inApp) &&
				wins.some((c) => c.visibilityState === "visible");
			await self.registration.showNotification(data.title || APP.name, {
				body: data.body || "",
				tag,
				renotify: Boolean(data.renotify) && !quiet,
				silent: quiet,
				icon: "/icon-192.png",
				badge: "/badge-96.png",
				data: { url },
			});
			if (quiet)
				for (const n of await self.registration.getNotifications({ tag }))
					n.close();
		})(),
	);
});

// A tap: the app's window comes forward and opens the page in place (it answers the message, see
// src/client/push.ts); a page that does not answer is navigated; no window opens a new one.
self.addEventListener("notificationclick", (e) => {
	e.notification.close();
	const url = new URL(e.notification.data?.url || "/", self.location.origin);
	if (url.origin !== self.location.origin) return;
	const path = url.pathname + url.search + url.hash;
	e.waitUntil(
		(async () => {
			const wins = await self.clients.matchAll({
				type: "window",
				includeUncontrolled: true,
			});
			const win = wins.find((c) => c.visibilityState === "visible") || wins[0];
			if (!win) return self.clients.openWindow(path);
			await win.focus().catch(() => {});
			if (new URL(win.url).pathname === url.pathname) return;
			const answered = await new Promise((resolve) => {
				const ch = new MessageChannel();
				const t = setTimeout(() => resolve(false), 1500);
				ch.port1.onmessage = () => {
					clearTimeout(t);
					resolve(true);
				};
				win.postMessage({ type: "push-open", url: path }, [ch.port2]);
			});
			if (!answered && "navigate" in win)
				await win.navigate(url.href).catch(() => {});
		})(),
	);
});
