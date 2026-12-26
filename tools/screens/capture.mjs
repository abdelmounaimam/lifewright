#!/usr/bin/env node
// Full page screenshots of an app's routes, to compare two builds of the same app (diff.mjs).
//
//   node tools/screens/capture.mjs --url http://localhost:3301 --code dev \
//     --out ~/.cache/screens/before --app food [--now 2026-06-01T10:00:00Z]
//
// Signs in once through the app's access-code page, then captures every route of the routes file at a
// phone viewport and a desktop one, in light and dark: <out>/<route>.<viewport>.<theme>.png.
// --app names an app by its folder and reads its screens.json; --routes gives another file instead.
// An app with accounts instead of an access code gives its session cookies in a file
// (SCREENS_SESSIONS) and names on each route who looks at it (`as`).
// --now fixes the browser's Date (start the server with clock.mjs and the same instant, see README).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "playwright";

import { DEFAULT_TIMEZONE, findApp } from "./apps.mjs";
import { setBrowserClock } from "./browser-clock.mjs";
import { withoutLive } from "./without-live.mjs";

const { values: args } = parseArgs({
	options: {
		url: { type: "string" },
		code: { type: "string" },
		out: { type: "string" },
		app: { type: "string" },
		routes: { type: "string" },
		now: { type: "string" },
	},
});
function stop(message) {
	console.error(message);
	process.exit(2);
}
/** The routes file: --routes, else the screens.json of --app. */
function routesPath() {
	if (args.routes) return path.resolve(args.routes);
	if (!args.app) return null;
	try {
		const file = path.join(findApp(args.app).dir, "screens.json");
		return existsSync(file) ? file : stop(`${args.app} has no screens.json`);
	} catch (e) {
		return stop(e.message);
	}
}
const routesFile = routesPath();
const config = routesFile ? JSON.parse(readFileSync(routesFile, "utf8")) : {};
if (!args.url || (!args.code && !config.sessions) || !args.out || !routesFile)
	stop(
		"usage: capture.mjs --url <base url> --code <access code> --out <folder> (--app <name> | --routes <screens.json>) [--now <ISO instant>]",
	);

/**
 * The routes file:
 * {
 *   "signin": { "path": "/signin", "code": "input[type=password]" },
 *   "timezone": "Europe/London",     the zone of the browser, UTC when absent
 *   "seed": [{ "path": "/api/sync", "file": "screens.seed.json" }],
 *   "routes": [
 *     { "name": "overview", "path": "/" },
 *     { "name": "signin", "path": "/signin", "signedIn": false },
 *     { "name": "row-sheet", "path": "/list", "click": ["table tbody tr"], "wait": "[role=dialog]" }
 *   ]
 * }
 * `click`: selectors clicked in order once the page is ready (the first match of each);
 * `wait`: a selector that must be visible before the capture.
 * `seed`: JSON files POSTed before the captures (file relative to the routes file), with
 * `Authorization: Bearer $SCREENS_SEED_TOKEN` when that variable is set. An entry
 * `{ "script": "screens.seed.mjs" }` runs that Node script instead, for an app with no import route:
 * `node <script> <base url>`, with the access code in SCREENS_CODE and --now in SCREENS_NOW.
 *
 * Optional, for an app with accounts:
 *   "themes": ["light"]          the themes to capture, when the app has no dark one
 *   "sessions": { "default": "sam" }
 *                                 no access code: the file named by SCREENS_SESSIONS holds
 *                                 { "cookies": { "<who>": "<name>=<value>; ..." } }, and each route is
 *                                 captured signed in as its `as` (else the default)
 *   "{a.b}" in a path            replaced by that value of the JSON file named by SCREENS_VARS
 *   "viewports": ["phone"]       on a route: captured at these viewports only (a control that only
 *                                 exists on one of them)
 *   "maxHeight": 3000            on a route: the capture grows to this height at most, so a list that
 *                                 loads its next page near the bottom does not start loading it
 */
const base = args.url.replace(/\/+$/, "");
const out = path.resolve(args.out);
mkdirSync(out, { recursive: true });

const VIEWPORTS = {
	phone: {
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	},
	desktop: {
		viewport: { width: 1280, height: 800 },
		isMobile: false,
		hasTouch: false,
	},
};
const THEMES = config.themes ?? ["light", "dark"];

const sessionCookies = config.sessions
	? JSON.parse(
			readFileSync(path.resolve(process.env.SCREENS_SESSIONS ?? ""), "utf8"),
		).cookies
	: null;
const vars = process.env.SCREENS_VARS
	? JSON.parse(readFileSync(path.resolve(process.env.SCREENS_VARS), "utf8"))
	: {};
/** A route's path with its {a.b} names replaced from SCREENS_VARS. */
function routePath(p) {
	return p.replace(/\{([\w.]+)\}/g, (_, name) => {
		const value = name.split(".").reduce((o, k) => o?.[k], vars);
		if (typeof value !== "string" && typeof value !== "number")
			throw new Error(`no ${name} in SCREENS_VARS for ${p}`);
		return String(value);
	});
}

// no animation, no caret, no scrollbar: only the layout and the paint are compared
const STILL_CSS = `*, *::before, *::after {
	animation-duration: 0s !important; animation-delay: 0s !important;
	transition-duration: 0s !important; transition-delay: 0s !important;
	caret-color: transparent !important;
}`;

const browser = await chromium.launch({
	headless: true,
	args: [
		// the same text rendering and colors from one run to the next
		"--font-render-hinting=none",
		"--disable-gpu",
		"--disable-lcd-text",
		"--force-color-profile=srgb",
		"--hide-scrollbars",
		"--disable-skia-runtime-opts",
		// rasterize on one thread, every compositor stage before each frame: without these, a few
		// pixels on an edge come out one shade apart from one run to the next
		"--disable-gpu-rasterization",
		"--disable-partial-raster",
		"--disable-threaded-animation",
		"--disable-threaded-scrolling",
		"--disable-checker-imaging",
		"--run-all-compositor-stages-before-draw",
		"--num-raster-threads=1",
	],
});

/** A fresh browser context for one viewport and theme. */
async function open(viewportName, theme) {
	const context = await browser.newContext({
		...VIEWPORTS[viewportName],
		deviceScaleFactor: 1,
		baseURL: base,
		locale: "en-GB",
		timezoneId: config.timezone ?? DEFAULT_TIMEZONE,
		colorScheme: theme,
		reducedMotion: "reduce",
		// a service worker would answer from its cache and keep a copy between runs
		serviceWorkers: "block",
	});
	await withoutLive(context);
	const page = await context.newPage();
	trackRequests(page);
	// Date only: Playwright's page.clock also fakes performance.now() and ui-sdk's drawer then stays
	// below the screen (browser-clock.mjs)
	if (args.now) await setBrowserClock(page, args.now, { frozen: true });
	return { context, page };
}

/** Requests in flight per page, with their start, so settle also waits for those started after the load event. */
const inFlight = new WeakMap();
function trackRequests(page) {
	const open = new Map();
	inFlight.set(page, open);
	// an event stream never ends: it is not something to wait for
	const counted = (req) => req.resourceType() !== "eventsource";
	page.on("request", (req) => counted(req) && open.set(req, Date.now()));
	page.on("requestfinished", (req) => open.delete(req));
	page.on("requestfailed", (req) => open.delete(req));
}

/**
 * Waits until no request has been in flight for 500 ms (10 s at most). Playwright's "networkidle"
 * resolves at once when it was already reached for this navigation, so it misses a fetch started
 * later, such as the next page of a list that growing the viewport brought into view. A request open
 * for more than 3 s is a stream or a long poll, not data the page waits for: it is left out.
 */
async function networkQuiet(page) {
	const open = inFlight.get(page);
	if (!open) return;
	const busy = () => {
		const now = Date.now();
		for (const started of open.values()) if (now - started < 3000) return true;
		return false;
	};
	const end = Date.now() + 10_000;
	let since = Date.now();
	while (Date.now() < end) {
		await page.waitForTimeout(50);
		if (busy()) since = Date.now();
		else if (Date.now() - since >= 500) return;
	}
}

/** Waits until the page is still: network idle, fonts loaded, every image loaded. */
async function settle(page) {
	await page.waitForLoadState("networkidle");
	await networkQuiet(page);
	await page.evaluate(async () => {
		await document.fonts.ready;
		// a lazy image below the fold never loads by itself: the full page capture would show it
		// empty, or not, depending on timing
		await Promise.all(
			[...document.images].map((img) => {
				if (img.complete) return Promise.resolve();
				img.loading = "eager";
				return new Promise((done) => {
					img.addEventListener("load", done, { once: true });
					img.addEventListener("error", done, { once: true });
					setTimeout(done, 10_000);
				});
			}),
		);
		// loaded is not decoded: an image painted while its decode runs comes out scaled one way, then
		// another (a few hundred pixels apart from one run to the next on a page of photos)
		await Promise.all(
			[...document.images].map((img) => img.decode().catch(() => {})),
		);
	});
	await page.waitForLoadState("networkidle");
	await networkQuiet(page);
	await page.addStyleTag({ content: STILL_CSS });
	// The still stylesheet only reaches transitions that start after it: one already running keeps
	// its duration, and a photo is then caught in the last frames of its fade in.
	await page.evaluate(() => {
		for (const animation of document.getAnimations())
			if (animation instanceof CSSTransition) animation.finish();
	});
	// two frames, so the style above and any late layout are painted
	await page.evaluate(
		() =>
			new Promise((done) =>
				requestAnimationFrame(() => requestAnimationFrame(() => done(null))),
			),
	);
}

/**
 * Waits until every open dialog is at rest: no finite animation still running in the page (3 s at
 * most), then its box and opacity unchanged for 200 ms. ui-sdk's drawer opens with a spring of about
 * half a second run by the Web Animations API, which the still stylesheet does not stop, and whose
 * last subpixel frames would make two captures differ. Growing the viewport in the middle of it also
 * leaves the sheet below the screen (its scroll position starts again from the closed one), so
 * growToContent waits for this first.
 */
async function overlaysAtRest(page) {
	await page
		.waitForFunction(
			() =>
				document.getAnimations().every((a) => {
					const end = a.effect?.getComputedTiming().endTime;
					return (
						a.playState !== "running" ||
						typeof end !== "number" ||
						!Number.isFinite(end)
					);
				}),
			null,
			{ timeout: 3000, polling: 50 },
		)
		.catch(() => {});
	const state = () =>
		page.evaluate(() =>
			[...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')]
				.map((el) => {
					const r = el.getBoundingClientRect();
					return [
						r.left,
						r.top,
						r.width,
						r.height,
						getComputedStyle(el).opacity,
					].join();
				})
				.join("|"),
		);
	const end = Date.now() + 3000;
	let last = await state();
	let since = Date.now();
	while (Date.now() < end) {
		await page.waitForTimeout(50);
		const now = await state();
		if (now !== last) {
			last = now;
			since = Date.now();
		} else if (Date.now() - since >= 200) return;
	}
}

/**
 * An app shell sized to the screen (h-dvh) scrolls inside an element, not the document: a full page
 * capture would stop at the screen's height. The viewport grows by what the tallest scrolling element
 * hides, so the capture shows all of it. The viewport of a ui-sdk drawer is left out: it scrolls to
 * place the sheet, and growing by it would only add empty room under the sheet.
 */
async function growToContent(page, maxHeight = 12_000) {
	const hidden = await page.evaluate(() => {
		const doc = document.scrollingElement ?? document.documentElement;
		if (doc.scrollHeight > window.innerHeight) return 0;
		let most = 0;
		for (const el of document.querySelectorAll("*")) {
			// ui-sdk's drawer scrolls its own viewport to place the sheet: that is position, not content
			if (el.matches("[data-slot=drawer-viewport]")) continue;
			const { overflowY } = getComputedStyle(el);
			if (overflowY !== "auto" && overflowY !== "scroll") continue;
			most = Math.max(most, el.scrollHeight - el.clientHeight);
		}
		return most;
	});
	if (hidden <= 0) return;
	const size = page.viewportSize();
	if (!size) return;
	// The taller screen can bring a "load more" sentinel into view. Its observer reports after a frame,
	// later still on a busy machine, so the fetch it starts may come after settle has seen a quiet
	// network: settle again until the page stops changing (five rounds at most).
	await page.setViewportSize({
		width: size.width,
		height: Math.min(size.height + hidden, maxHeight),
	});
	let before = "";
	for (let round = 0; round < 5; round++) {
		await page.evaluate(
			() =>
				new Promise((done) =>
					requestAnimationFrame(() =>
						requestAnimationFrame(() => setTimeout(done, 100)),
					),
				),
		);
		await settle(page);
		// elements of the body (settle adds a style tag to the head each time) and scroll heights, not
		// text: a running timer changes its text every second
		const now = await page.evaluate(() =>
			[document.body.querySelectorAll("*").length]
				.concat(
					[...document.querySelectorAll("*")]
						.filter((el) => {
							const { overflowY } = getComputedStyle(el);
							return overflowY === "auto" || overflowY === "scroll";
						})
						.map((el) => el.scrollHeight),
				)
				.join(),
		);
		if (now === before) break;
		before = now;
	}
}

/** Signs in through the access-code page; the session cookie stays in the context. */
async function signIn(page) {
	const signin = config.signin ?? {};
	// typed before hydration, the code would be lost or sent by the browser's own form submit
	await page.goto(signin.path ?? "/signin", { waitUntil: "networkidle" });
	await page.locator(signin.code ?? "input[type=password]").fill(args.code);
	await page.keyboard.press("Enter");
	await page.waitForURL(
		(url) => !url.pathname.startsWith(signin.path ?? "/signin"),
	);
	await page.waitForLoadState("networkidle");
}

// the data the pages show, posted before any capture (same data before and after)
for (const seed of config.seed ?? []) {
	if (seed.script) {
		const script = path.resolve(path.dirname(routesFile), seed.script);
		const run = spawnSync(process.execPath, [script, base], {
			stdio: "inherit",
			env: {
				...process.env,
				SCREENS_CODE: args.code,
				...(args.now ? { SCREENS_NOW: args.now } : {}),
			},
		});
		if (run.status !== 0) {
			console.error(`seed ${seed.script}: exit ${run.status}`);
			process.exit(1);
		}
		console.log(`seeded by ${seed.script}`);
		continue;
	}
	const file = path.resolve(path.dirname(routesFile), seed.file);
	const token = process.env.SCREENS_SEED_TOKEN;
	const res = await fetch(base + seed.path, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(token ? { authorization: `Bearer ${token}` } : {}),
		},
		body: readFileSync(file, "utf8"),
	});
	if (!res.ok) {
		console.error(`seed ${seed.path}: ${res.status} ${await res.text()}`);
		process.exit(1);
	}
	console.log(`seeded ${seed.path} from ${seed.file}`);
}

/** A context signed in with the cookies of one person of SCREENS_SESSIONS. */
async function openAs(viewportName, theme, who) {
	const header = sessionCookies?.[who];
	if (!header) throw new Error(`no session for ${who} in SCREENS_SESSIONS`);
	const opened = await open(viewportName, theme);
	await opened.context.addCookies(
		header.split("; ").map((pair) => {
			const i = pair.indexOf("=");
			return { name: pair.slice(0, i), value: pair.slice(i + 1), url: base };
		}),
	);
	return opened;
}

let count = 0;
for (const viewportName of Object.keys(VIEWPORTS))
	for (const theme of THEMES) {
		const contexts = new Map();
		let signedIn = null;
		if (!config.sessions) {
			signedIn = await open(viewportName, theme);
			await signIn(signedIn.page);
		}
		const signedOut = await open(viewportName, theme);
		for (const route of config.routes) {
			if (route.viewports && !route.viewports.includes(viewportName)) continue;
			let opened;
			if (route.signedIn === false) opened = signedOut;
			else if (config.sessions) {
				const who = route.as ?? config.sessions.default;
				if (!contexts.has(who))
					contexts.set(who, await openAs(viewportName, theme, who));
				opened = contexts.get(who);
			} else opened = signedIn;
			const { page } = opened;
			await page.goto(routePath(route.path));
			await settle(page);
			for (const selector of route.click ?? []) {
				await page.locator(selector).first().click();
				await settle(page);
			}
			if (route.wait) {
				await page.locator(route.wait).first().waitFor({ state: "visible" });
				await settle(page);
			}
			const file = `${route.name}.${viewportName}.${theme}.png`;
			const viewport = page.viewportSize();
			await overlaysAtRest(page);
			await growToContent(page, route.maxHeight);
			await page.screenshot({
				path: path.join(out, file),
				fullPage: true,
				animations: "disabled",
				caret: "hide",
			});
			if (viewport) await page.setViewportSize(viewport);
			count++;
			console.log(file);
		}
		await signedIn?.context.close();
		for (const c of contexts.values()) await c.context.close();
		await signedOut.context.close();
	}
await browser.close();
console.log(`${count} captures in ${out}`);
