// What a device keeps for a start without a signal: when it answers, when it must not, and one browser
// used by two people (alex, then sam, then alex again).

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import {
	claimDevice,
	forgetViewer,
	lastViewer,
	rememberViewer,
} from "../src/client/device";
import {
	cachedAt,
	cachedRead,
	clearPageCaches,
	OWNER_MARK_KEY,
	READS_CACHE,
	readOwnerMark,
	readsOwner,
	readsToDrop,
	rememberRead,
	setReadsOwner,
} from "../src/client/reads";
import { NOBODY } from "../src/viewer";
import { fakeBrowser, offline, settle } from "./browser";

const PAGES = "example-pages-v1";
let browser: ReturnType<typeof fakeBrowser>;
let pushDrops = 0;
/** The real wipe, a counted push drop. */
const signIn = (label: string) =>
	claimDevice(label, {
		clearPages: clearPageCaches,
		dropPush: async () => {
			pushDrops++;
		},
	});
/** A wipe that misses, to test the filing alone. */
const signInNoWipe = (label: string) =>
	claimDevice(label, { clearPages: async () => {}, dropPush: async () => {} });
const read = (key: string, who: string) =>
	cachedRead(key, async () => ({ who }));
const kept = () => browser.caches.paths(READS_CACHE);

beforeEach(() => {
	browser = fakeBrowser();
	pushDrops = 0;
	// as on a fresh page load
	setReadsOwner(undefined as unknown as null);
});
afterEach(() => {
	browser.close();
	setReadsOwner(null);
});

describe("a read without a signal", () => {
	beforeEach(() => setReadsOwner("alex"));

	test("answers with the last copy, and says when it was kept", async () => {
		const fresh = await read("log", "alex");
		assert.equal(cachedAt(fresh), undefined);
		await settle();
		const before = Date.now();
		const copy = await cachedRead("log", offline);
		assert.deepEqual(copy, { who: "alex" });
		const at = cachedAt(copy);
		assert.ok(at !== undefined && at <= before && at > before - 5000);
		// each key has its own
		await assert.rejects(cachedRead("other", offline), TypeError);
	});

	test("a refusal of the server is never hidden behind the copy", async () => {
		await read("log", "alex");
		await settle();
		await assert.rejects(
			cachedRead("log", async () => {
				throw new Error("This line was removed.");
			}),
			/removed/,
		);
	});

	test("a fallback key answers when the exact one was never kept", async () => {
		await cachedRead("day:2026-04-09", async () => 9, "day:last");
		await settle();
		assert.equal(await cachedRead("day:2026-04-10", offline, "day:last"), 9);
		await assert.rejects(cachedRead("day:2026-04-10", offline));
	});

	test("an older copy never replaces a newer one", async () => {
		rememberRead("log", "new", { at: 2000 });
		await settle();
		rememberRead("log", "old", { at: 1000 });
		await settle();
		assert.equal(await cachedRead("log", offline), "new");
	});

	test("an answer that comes back after signing out is kept nowhere", async () => {
		let answer: (v: number) => void = () => {};
		const pending = cachedRead(
			"log",
			() => new Promise<number>((r) => (answer = r)),
		);
		await clearPageCaches();
		answer(1);
		assert.equal(await pending, 1, "the screen still gets it");
		await settle();
		assert.deepEqual(kept(), []);
		await read("log", "alex");
		await settle();
		assert.equal(kept().length, 1, "a read started after is kept again");
	});

	test("the old copies go, then the oldest beyond the cap", () => {
		const day = 86_400_000;
		const now = 100 * day;
		const entries = [0, 1, 2, 31].map((d) => ({
			id: `d${d}`,
			at: now - d * day,
		}));
		assert.deepEqual(readsToDrop(entries, now), ["d31"]);
		assert.deepEqual(readsToDrop(entries, now, 2), ["d2", "d31"]);
	});
});

describe("whose device it is", () => {
	test("the first sign in: marked, copies nobody owns go, notifications stay", async () => {
		await browser.caches.api
			.open(PAGES)
			.then((c) => c.put("/", new Response("someone's page")));
		assert.equal(await signIn("alex"), "first");
		assert.equal(readOwnerMark(), "alex");
		assert.equal(readsOwner(), "alex");
		assert.ok(!browser.caches.named.has(PAGES));
		assert.equal(pushDrops, 0);
		assert.deepEqual([...browser.storage.keys()], [OWNER_MARK_KEY]);
	});

	test("the same person again: nothing is wiped", async () => {
		await signIn("alex");
		await read("log", "alex");
		await settle();
		assert.equal(await signIn("alex"), "same");
		assert.equal(kept().length, 1);
	});

	test("someone else: none of the previous person's copies, their notifications leave", async () => {
		await signIn("alex");
		await read("log", "alex");
		await settle();
		assert.equal(await signIn("sam"), "switched");
		assert.deepEqual(kept(), []);
		assert.equal(pushDrops, 1);
		await assert.rejects(cachedRead("log", offline), TypeError);
		await read("log", "sam");
		await settle();
		assert.deepEqual(await cachedRead("log", offline), { who: "sam" });
		assert.equal(await signIn("alex"), "switched");
		await assert.rejects(cachedRead("log", offline), TypeError);
	});

	test("even when the wipe misses, a copy answers only its owner", async () => {
		await signInNoWipe("alex");
		await read("log", "alex");
		await settle();
		await signInNoWipe("sam");
		await assert.rejects(cachedRead("log", offline), TypeError);
		await read("log", "sam");
		await settle();
		await signInNoWipe("alex");
		assert.deepEqual(await cachedRead("log", offline), { who: "alex" });
	});

	test("a read still on its way when the person changes is kept for nobody, nor answered", async () => {
		await signIn("alex");
		let answer: (v: unknown) => void = () => {};
		const late = cachedRead("log", () => new Promise((r) => (answer = r)));
		await signIn("sam");
		answer({ who: "alex" });
		await late;
		await settle();
		assert.deepEqual(kept(), []);

		await signInNoWipe("alex");
		await read("log", "alex");
		await settle();
		let fail: (e: unknown) => void = () => {};
		const failing = cachedRead(
			"log",
			() => new Promise((_, no) => (fail = no)),
		);
		await signInNoWipe("sam");
		fail(new TypeError("Failed to fetch"));
		await assert.rejects(failing, TypeError);
	});

	test("signed out: nothing is kept, nothing is answered", async () => {
		await signIn("alex");
		await read("log", "alex");
		await settle();
		forgetViewer();
		await assert.rejects(cachedRead("log", offline), TypeError);
		await read("other", "?");
		await settle();
		assert.equal(kept().length, 1);
	});

	test("the shell opens offline with the formats of the device's owner, and nobody else's", async () => {
		assert.equal(lastViewer(), NOBODY);
		await signIn("alex");
		const viewer = { ...NOBODY, label: "alex", locale: "pt-BR" };
		rememberViewer(viewer);
		assert.deepEqual(lastViewer(), { ...viewer, label: null });
		await signIn("sam");
		assert.equal(lastViewer(), NOBODY);
	});
});
