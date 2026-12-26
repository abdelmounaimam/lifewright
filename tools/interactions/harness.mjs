// Shared pieces of the interaction scripts (an app's interactions.mjs): what a person does on each
// screen of an app, played in a phone browser, with assertions on what the page shows and an ARIA
// snapshot after each step. A script only writes its steps; the browser, the helpers, the run loop and
// what compares two runs live here. How to write and run one: README.md in this folder.
//
// Helpers find things by role, accessible name and visible text only, never by class or DOM structure:
// a change of components that keeps names and content must keep a script passing.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "playwright";

import { appTimezone, DEFAULT_TIMEZONE } from "../screens/apps.mjs";
import { setBrowserClock } from "../screens/browser-clock.mjs";
import { withoutLive } from "../screens/without-live.mjs";

/**
 * Command line of a script: `--url <base> --out <folder> [--code dev] [--theme light|dark] [--now <ISO>]
 * [--shots] [--headed]`, or `--compare <folder A> <folder B>`.
 */
export function parseHarnessArgs({ now }) {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			url: { type: "string" },
			code: { type: "string", default: "dev" },
			out: { type: "string" },
			theme: { type: "string", default: "light" },
			now: { type: "string", default: now },
			compare: { type: "boolean", default: false },
			headed: { type: "boolean", default: false },
			// also save a screenshot of the viewport after each step (<nn>-<step>.png)
			shots: { type: "boolean", default: false },
		},
	});
	return { args: values, positionals };
}

/** Runtime ids (React useId, component libraries) must not make two identical trees differ. */
export function normalize(text) {
	return text
		.replace(/_r_[a-z0-9]+_/gi, "_r_ID_")
		.replace(/«r[a-z0-9]+»/gi, "«rID»")
		.replace(/:r[a-z0-9]+:/gi, ":rID:")
		.replace(/base-ui-[\w:-]+/g, "base-ui-ID")
		.replace(/[ \t]+$/gm, "")
		.trimEnd();
}

/**
 * Prints, snapshot by snapshot, the lines (roles and names) one run has and the other lacks, order
 * apart (a multiset difference). Returns the number of identical snapshots.
 */
export function compareRuns(a, b) {
	const files = readdirSync(a).filter((f) => f.endsWith(".aria.txt"));
	let same = 0;
	const count = (lines) => {
		const m = new Map();
		for (const l of lines) m.set(l.trim(), (m.get(l.trim()) ?? 0) + 1);
		return m;
	};
	for (const f of files) {
		const left = readFileSync(path.join(a, f), "utf8").split("\n");
		let right;
		try {
			right = readFileSync(path.join(b, f), "utf8").split("\n");
		} catch {
			console.log(`\n## ${f}: missing in ${b}`);
			continue;
		}
		const ca = count(left);
		const cb = count(right);
		const gone = [];
		const added = [];
		for (const [l, n] of ca)
			for (let i = 0; i < n - (cb.get(l) ?? 0); i++) gone.push(l);
		for (const [l, n] of cb)
			for (let i = 0; i < n - (ca.get(l) ?? 0); i++) added.push(l);
		if (gone.length === 0 && added.length === 0) {
			same++;
			continue;
		}
		console.log(`\n## ${f}`);
		for (const l of gone) console.log(`- ${l}`);
		for (const l of added) console.log(`+ ${l}`);
	}
	console.log(`\n${same} of ${files.length} snapshots identical`);
	return same;
}

/** The toast region of @lifewright/ui. */
export const TOASTS = 'section[aria-label^="Notifications"]';

/**
 * A phone (390 x 844, touch, en-GB, the given zone, reduced motion, no service worker) with the browser
 * clock started at `now` (it then runs: a frozen clock would keep a keyboard watcher believing the
 * keyboard is always coming up). Only Date moves to `now`, never Playwright's page.clock: it fakes
 * performance.now() and the frame timestamps too, and ui-sdk's drawer then waits below the screen for
 * seconds (tools/screens/browser-clock.mjs says why).
 */
export async function openPhone({
	base,
	theme,
	now,
	headed,
	timezone = DEFAULT_TIMEZONE,
}) {
	// no sound from a test run: an app may beep (a timer), on the computer of whoever runs it
	const browser = await chromium.launch({
		headless: !headed,
		args: ["--mute-audio"],
	});
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
		deviceScaleFactor: 2,
		baseURL: base,
		locale: "en-GB",
		timezoneId: timezone,
		colorScheme: theme === "dark" ? "dark" : "light",
		reducedMotion: "reduce",
		// a service worker would answer from its cache between runs
		serviceWorkers: "block",
	});
	await withoutLive(context);
	const page = await context.newPage();
	// While a modal dialog of ui-sdk is open, the rest of the page is inert (the `inert` attribute and the
	// top layer): Chromium's accessibility tree drops it, but Playwright's role engine and ARIA snapshot
	// ignore `inert` and still list the page behind. aria-hidden is what Playwright does read.
	// So while a modal is open, what lies outside it gets aria-hidden here, and roles and snapshots see
	// what a screen reader sees. The toast region stays, as in the app.
	await page.addInitScript((toasts) => {
		let busy = false;
		const sync = () => {
			if (busy) return;
			busy = true;
			for (const el of document.querySelectorAll("[data-harness-hidden]")) {
				el.removeAttribute("aria-hidden");
				el.removeAttribute("data-harness-hidden");
			}
			const modals = document.querySelectorAll('[aria-modal="true"]');
			const modal = modals[modals.length - 1];
			// every sibling of the modal and of each of its ancestors, but the toasts
			for (
				let node = modal;
				node && node !== document.body;
				node = node.parentElement
			)
				for (const sib of node.parentElement?.children ?? []) {
					if (sib === node || sib.hasAttribute("aria-hidden")) continue;
					if (sib.matches(toasts) || sib.querySelector(toasts)) continue;
					if (sib.matches("script, style, link, meta")) continue;
					sib.setAttribute("aria-hidden", "true");
					sib.setAttribute("data-harness-hidden", "");
				}
			busy = false;
		};
		new MutationObserver(sync).observe(document, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["aria-modal"],
		});
	}, TOASTS);
	await setBrowserClock(page, now);
	const errors = [];
	page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
	return { browser, context, page, errors };
}

/**
 * Swipes the carousel named `label` one page with a real finger (touch events of the browser, so its
 * own scrolling and snapping), `dir` 1 to the next page, -1 to the previous one. Asserts, read in the
 * page on every frame, what a still picture never shows:
 * - the swipe rests on the neighbouring page;
 * - once the finger is up, the pages never go back on their way: no spring pulls them off the page
 *   they reached (measured with motion on, which a person who swipes has);
 * - half way and at rest, no page on screen is cut at its foot by the carousel's box.
 */
async function swipes(page, label, dir, what) {
	const root = page
		.locator('[aria-roledescription="carousel"]')
		.and(page.getByRole("region", { name: label, exact: true }));
	await root.waitFor({ state: "visible" });
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await root.evaluate((el) => {
		const scroller = [...el.querySelectorAll("div")].find(
			(d) => d.style.scrollSnapType,
		);
		if (!scroller) throw new Error("no scroller in the carousel");
		const cut = () => {
			// the closest box that clips, the scroller itself included
			let foot = Number.POSITIVE_INFINITY;
			for (let p = scroller; p && el.contains(p); p = p.parentElement)
				if (getComputedStyle(p).overflowY !== "visible")
					foot = Math.min(foot, p.getBoundingClientRect().bottom);
			const view = scroller.getBoundingClientRect();
			let most = 0;
			for (const slide of scroller.querySelectorAll(
				'[aria-roledescription="slide"]',
			)) {
				const r = slide.getBoundingClientRect();
				if (r.right > view.left + 1 && r.left < view.right - 1)
					most = Math.max(most, r.bottom - foot);
			}
			return Math.round(most);
		};
		const state = { up: false, after: [], stop: false, cut };
		window.__swipe = state;
		state.at = () => scroller.scrollLeft;
		state.width = scroller.clientWidth;
		state.from = scroller.scrollLeft;
		scroller.addEventListener("touchend", () => (state.up = true), {
			once: true,
		});
		const frame = () => {
			if (state.up) state.after.push(scroller.scrollLeft);
			if (!state.stop) requestAnimationFrame(frame);
		};
		frame();
	});
	const box = await root.boundingBox();
	const y = Math.min(Math.max(box.y + 40, 180), 620);
	const cdp = await page.context().newCDPSession(page);
	const touch = (type, x) =>
		cdp.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: type === "touchEnd" ? [] : [{ x, y }],
		});
	const x0 = dir > 0 ? 340 : 50;
	await touch("touchStart", x0);
	for (let i = 1; i <= 20; i++) {
		await touch("touchMove", x0 - dir * i * 12);
		await page.evaluate(() => new Promise(requestAnimationFrame));
	}
	// the finger holds: the box has had time to make room for the page coming in
	await page.waitForTimeout(200);
	const cutHalfWay = await page.evaluate(() => window.__swipe.cut());
	await touch("touchEnd");
	// at rest: still for 25 frames
	await page.waitForFunction(() => {
		const a = window.__swipe.after;
		return a.length > 40 && a.slice(-25).every((x) => x === a.at(-1));
	});
	const r = await page.evaluate(() => {
		const s = window.__swipe;
		s.stop = true;
		return { from: s.from, width: s.width, after: s.after, cut: s.cut() };
	});
	await cdp.detach();
	await page.emulateMedia({ reducedMotion: "reduce" });
	const end = r.after.at(-1);
	if (Math.abs(end - (r.from + dir * r.width)) > 2)
		throw new Error(
			`${what}: the swipe rests at ${end}, expected ${r.from + dir * r.width}`,
		);
	let back = 0;
	for (let i = 1; i < r.after.length; i++)
		back = Math.max(back, (r.after[i - 1] - r.after[i]) * dir);
	if (back > 2)
		throw new Error(
			`${what}: the pages go back by ${Math.round(back)} px after the finger is up`,
		);
	if (cutHalfWay > 1 || r.cut > 1)
		throw new Error(
			`${what}: a page is cut at its foot (${cutHalfWay} px half way, ${r.cut} px at rest)`,
		);
}

/** The helpers a step uses, bound to a page. */
export function helpers(page) {
	const T = 10_000;
	/** What opens() and closes() measured, for <out>/timings.json. */
	const timings = [];
	/** Visible text, whatever space the number format put between the digits: several locales use a
	 *  narrow no break space ("1 511 kcal"), which looks like a space and is not one. */
	const loose = (t) =>
		new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*"));
	const role = (r, name, exact = false) =>
		page
			.getByRole(r, {
				name: typeof name === "string" && !exact ? loose(name) : name,
				exact,
			})
			.first();
	const dialog = (name) => page.getByRole("dialog", { name });
	/**
	 * Waits until the element stops moving (two looks 120 ms apart, to the half pixel; 5 s at most).
	 * ui-sdk's drawer opens with a spring of about half a second whose last frames still move by a
	 * subpixel, and Playwright's own "stable" check then refuses every click inside the sheet.
	 */
	async function still(locator) {
		const box = async () => {
			const b = await locator.boundingBox().catch(() => null);
			return b
				? [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 2)).join()
				: "";
		};
		const end = Date.now() + 5000;
		let last = await box();
		while (Date.now() < end) {
			await page.waitForTimeout(120);
			const now = await box();
			if (now === last) return;
			last = now;
		}
	}
	async function see(locator, what) {
		try {
			await locator.waitFor({ state: "visible", timeout: T });
		} catch {
			throw new Error(`not visible: ${what}`);
		}
		await still(locator);
	}
	async function gone(locator, what) {
		try {
			await locator.waitFor({ state: "hidden", timeout: T });
		} catch {
			throw new Error(`still visible: ${what}`);
		}
	}
	const text = (t) => page.getByText(loose(t)).first();
	async function seeText(t) {
		await see(text(t), `text ${t}`);
	}
	async function check(cond, what) {
		if (!(await cond())) throw new Error(`failed: ${what}`);
	}
	async function checked(locator) {
		return (
			(await locator.getAttribute("aria-checked")) === "true" ||
			(await locator.isChecked().catch(() => false))
		);
	}
	async function waitFor(fn, what) {
		const end = Date.now() + T;
		while (Date.now() < end) {
			if (await fn().catch(() => false)) return;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`timed out: ${what}`);
	}
	/** Chooses a radio. Some are a visually hidden input inside a label, which a pointer cannot reach:
	 *  the element's own click() works on those and on a radio drawn as a button alike. */
	async function pick(name) {
		await role("radio", name).evaluate((el) => el.click());
	}
	/** After typing in a field on a phone: the keyboard watcher (@lifewright/ui/keyboard) treats
	 *  the first second after a field gets focus as "the keyboard is coming" (the sheet resizes), and a
	 *  tap during that second can land on a moving target. A person types for longer than that. */
	async function doneTyping() {
		await page.waitForTimeout(1100);
	}
	/** The pointer leaves the toasts (a tap leaves it where it was, and toasts under the pointer stay),
	 *  then every toast times out. */
	async function toastsGone() {
		// the left edge, outside the toasts wherever they stack (top over a sheet, bottom otherwise)
		await page.mouse.move(1, 422);
		// ui-sdk's toasts pause while focus is in their region, and pressing Undo leaves focus on the next
		// toast: someone moving on taps elsewhere, which takes focus out
		await page.evaluate(() => {
			const el = document.activeElement;
			if (
				el instanceof HTMLElement &&
				el.closest('[aria-label^="Notifications"]')
			)
				el.blur();
		});
		const toasts = page
			.getByRole("region", { name: /^Notifications/ })
			.getByRole("listitem");
		const end = Date.now() + 20_000;
		while ((await toasts.count()) > 0) {
			if (Date.now() > end) throw new Error("toasts never went away");
			await page.waitForTimeout(250);
		}
	}
	/** Waits for the page to be still enough to read: network idle and a pause. */
	async function settle(ms = 300) {
		await page.waitForLoadState("networkidle").catch(() => {});
		await page.waitForTimeout(ms);
	}
	/**
	 * Runs `action` (the tap or key that opens an overlay) and asserts, measured in the page on every
	 * frame of the document timeline, that the overlay it adds (a dialog, an alert, a listbox, a menu) is
	 * visibly on screen (a pixel inside the viewport, opacity above 5 %) within `first` ms of the input,
	 * and at rest (within 1 px and 2 % of opacity of where it ends) within `rest` ms. The accessibility
	 * tree cannot tell: a sheet stuck under the screen is in it from the first frame.
	 * Budgets: Chromium shows ui-sdk's drawer in about 100 ms and rests it in about 500; 300 and 700
	 * leave room for a loaded machine, not for a sheet that waits.
	 */
	async function opens(action, what, { first = 300, rest = 700 } = {}) {
		await page.evaluate(armOverlayWatch, { mode: "open", limit: rest + 1500 });
		await action();
		const r = await overlayResult(what, rest + 4000);
		const box = (s) => s.slice(1, 5);
		const shown = (s) => s.length > 1 && s[6];
		const samples = r.samples;
		const last = samples.at(-1);
		const firstAt = samples.find(shown)?.[0] ?? null;
		let restAt = null;
		if (last && shown(last)) {
			restAt = last[0];
			for (let i = samples.length - 1; i >= 0; i--) {
				const s = samples[i];
				const near =
					shown(s) &&
					box(s).every((v, k) => Math.abs(v - box(last)[k]) <= 1) &&
					Math.abs(s[5] - last[5]) <= 0.02;
				if (!near) break;
				restAt = s[0];
			}
		}
		timings.push({ what, kind: "open", first: firstAt, rest: restAt });
		console.log(
			`       ${what}: on screen ${firstAt ?? "never"} ms, at rest ${restAt ?? "never"} ms`,
		);
		if (firstAt === null || firstAt > first || restAt === null || restAt > rest)
			throw new Error(
				`${what} opens late: on screen ${firstAt ?? "never"} ms (at most ${first}), at rest ${restAt ?? "never"} ms (at most ${rest})`,
			);
	}
	/**
	 * Runs `action` (Escape, a Close button, a save) and asserts that the overlay on top before it is
	 * off the screen within `hidden` ms and out of the tree (or hidden) within `removed` ms.
	 */
	async function closes(action, what, { hidden = 500, removed = 1500 } = {}) {
		await page.evaluate(armOverlayWatch, { mode: "close", limit: removed });
		await action();
		const r = await overlayResult(what, removed + 4000);
		timings.push({
			what,
			kind: "close",
			hidden: r.hiddenAt,
			removed: r.removedAt,
		});
		console.log(
			`       ${what}: off screen ${r.hiddenAt ?? "never"} ms, out of the tree ${r.removedAt ?? "never"} ms`,
		);
		if (
			r.hiddenAt === null ||
			r.hiddenAt > hidden ||
			r.removedAt === null ||
			r.removedAt > removed
		)
			throw new Error(
				`${what} closes late: off screen ${r.hiddenAt ?? "never"} ms (at most ${hidden}), out of the tree ${r.removedAt ?? "never"} ms (at most ${removed})`,
			);
	}
	async function overlayResult(what, timeout) {
		try {
			await page.waitForFunction(() => window.__overlayWatch?.done, null, {
				timeout,
				polling: 50,
			});
		} catch {
			throw new Error(`${what}: no input reached the page`);
		}
		const r = await page.evaluate(() => window.__overlayWatch);
		if (r.error) throw new Error(`${what}: ${r.error}`);
		return r;
	}
	/** Closes a dialog by its Close button. */
	async function closeDialog(name) {
		await closes(
			() => dialog(name).getByRole("button", { name: "Close" }).first().click(),
			`${name} dialog`,
		);
		await gone(dialog(name), `${name} dialog`);
	}
	return {
		loose,
		role,
		dialog,
		still,
		see,
		gone,
		text,
		seeText,
		check,
		checked,
		waitFor,
		pick,
		doneTyping,
		toastsGone,
		settle,
		opens,
		closes,
		swipes: (label, dir, what) => swipes(page, label, dir, what),
		closeDialog,
		timings,
	};
}

/**
 * Runs in the page before the action: from the first input (pointer, key or click), samples on every
 * frame, by the document timeline (never faked, unlike performance.now under a fake clock), the overlay
 * that appeared since (open) or the one on top before (close). Results in window.__overlayWatch.
 */
function armOverlayWatch({ mode, limit }) {
	const sel =
		'[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]';
	const now = () => Number(document.timeline.currentTime);
	const visible = (el) => {
		if (!el.isConnected) return false;
		const r = el.getBoundingClientRect();
		let opacity = 1;
		for (let n = el; n; n = n.parentElement) {
			const cs = getComputedStyle(n);
			if (cs.visibility === "hidden") return false;
			opacity *= Number(cs.opacity);
		}
		const inside =
			r.width > 0 &&
			r.height > 0 &&
			r.top < innerHeight &&
			r.bottom > 0 &&
			r.left < innerWidth &&
			r.right > 0;
		return { r, opacity, shown: inside && opacity > 0.05 };
	};
	const before = [...document.querySelectorAll(sel)];
	const top = before.filter((el) => visible(el).shown).at(-1) ?? null;
	const w = {
		mode,
		t0: null,
		armed: now(),
		samples: [],
		hiddenAt: null,
		removedAt: null,
		done: false,
		error: null,
	};
	window.__overlayWatch = w;
	const mark = () => {
		w.t0 ??= now();
	};
	const types = ["pointerdown", "keydown", "click"];
	for (const t of types) addEventListener(t, mark, { capture: true });
	const finish = (error = null) => {
		w.error = error;
		w.done = true;
		for (const t of types) removeEventListener(t, mark, { capture: true });
	};
	if (mode === "close" && !top) return finish("no overlay on screen to close");
	let still = 0;
	const tick = () => {
		const t = now();
		if (w.t0 === null) {
			if (t - w.armed > 10_000) return finish("no input reached the page");
			return requestAnimationFrame(tick);
		}
		const at = Math.round(t - w.t0);
		if (mode === "open") {
			const el = [...document.querySelectorAll(sel)]
				.filter((e) => !before.includes(e))
				.at(-1);
			const v = el && visible(el);
			const s = v
				? [at, v.r.left, v.r.top, v.r.width, v.r.height, v.opacity, v.shown]
				: [at];
			const prev = w.samples.at(-1);
			const same =
				prev &&
				prev.length === s.length &&
				s.length > 1 &&
				s.slice(1, 6).every((x, k) => Math.abs(x - prev[k + 1]) <= 0.5);
			w.samples.push(s);
			// done once on screen and still for 250 ms, or at the limit
			still = same && v.shown ? still + (at - prev[0]) : 0;
			if (still >= 250 || at > limit) return finish();
		} else {
			const v = visible(top);
			const inTree = top.isConnected && top.getClientRects().length > 0;
			if (w.hiddenAt === null && !(v && v.shown)) w.hiddenAt = at;
			if (w.removedAt === null && !inTree) w.removedAt = at;
			if ((w.hiddenAt !== null && w.removedAt !== null) || at > limit)
				return finish();
		}
		requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
}

/**
 * Runs the steps in order. Each step writes <out>/<nn>-<step>.aria.txt (and <nn>-<step>.png with
 * shots); <out>/result.json lists the steps and their failures, <out>/timings.json what opens() and
 * closes() measured. Stops at the first failed step (the
 * page is then somewhere unknown). Closes the browser and returns the exit code (1 if a step failed).
 */
export async function runSteps({
	browser,
	page,
	errors,
	steps,
	out,
	shots,
	timings = [],
}) {
	mkdirSync(out, { recursive: true });
	const results = [];
	let failed = 0;
	for (const [i, s] of steps.entries()) {
		const id = `${String(i + 1).padStart(2, "0")}-${s.name}`;
		const t0 = Date.now();
		let error = null;
		try {
			await s.run();
		} catch (e) {
			error = e instanceof Error ? e.message.split("\n")[0] : String(e);
			failed++;
			await page.screenshot({ path: path.join(out, `${id}.error.png`) });
		}
		const aria = normalize(await page.locator("body").ariaSnapshot());
		writeFileSync(path.join(out, `${id}.aria.txt`), `${aria}\n`);
		if (shots)
			await page
				.screenshot({ path: path.join(out, `${id}.png`) })
				.catch(() => {});
		results.push({ step: id, ok: !error, error, ms: Date.now() - t0 });
		console.log(`${error ? "FAIL" : "ok  "} ${id}${error ? `: ${error}` : ""}`);
		if (error) break;
	}
	results.push({ pageErrors: errors });
	writeFileSync(
		path.join(out, "result.json"),
		JSON.stringify(results, null, 2),
	);
	writeFileSync(
		path.join(out, "timings.json"),
		JSON.stringify(timings, null, 2),
	);
	await browser.close();
	console.log(
		`${results.length - 1 - failed} of ${steps.length} steps passed${errors.length ? `, ${errors.length} page errors` : ""}`,
	);
	return failed ? 1 : 0;
}

/**
 * The whole command line of a script: `--compare`, or open the phone, let `define` register the steps
 * with the helpers, run them and exit. The phone's zone is `timezone`, else the one of the screens.json
 * next to the script, else UTC: the same as the captures of the same app.
 */
export async function main({
	now,
	timezone = appTimezone(path.dirname(path.resolve(process.argv[1] ?? "."))),
	define,
}) {
	const { args, positionals } = parseHarnessArgs({ now });
	if (args.compare) {
		const [a, b] = positionals;
		if (!a || !b) {
			console.error("usage: --compare <folder A> <folder B>");
			process.exit(2);
		}
		compareRuns(a, b);
		process.exit(0);
	}
	if (!args.url || !args.out) {
		console.error(
			"usage: --url <base url> --out <folder> [--code dev] [--theme light|dark] [--shots]",
		);
		process.exit(2);
	}
	const base = args.url.replace(/\/+$/, "");
	const { browser, page, errors } = await openPhone({
		base,
		theme: args.theme,
		now: args.now,
		headed: args.headed,
		timezone,
	});
	const steps = [];
	const step = (name, run) => steps.push({ name, run });
	const h = helpers(page);
	define({ page, base, args, step, ...h });
	process.exit(
		await runSteps({
			browser,
			page,
			errors,
			steps,
			out: path.resolve(args.out),
			shots: args.shots,
			timings: h.timings,
		}),
	);
}
