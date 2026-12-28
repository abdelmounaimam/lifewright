// Two people on one browser (alice and bob): the logbook store on the device never shows, merges or
// sends one person's data for the other. A fake browser (localStorage, window, document) and a fake
// server (one logbook per label, the signed in label from a "cookie") stand in for the real ones.

import assert from "node:assert/strict";
import { test } from "node:test";

import { storageKey } from "@lifewright/app/identity";

import type { Logbook } from "./types";
import { emptyLogbook, mergeLogbooks } from "./types";

// ---- fake browser ----
class MemoryStorage {
	m = new Map<string, string>();
	get length() {
		return this.m.size;
	}
	key(i: number) {
		return [...this.m.keys()][i] ?? null;
	}
	getItem(k: string) {
		return this.m.has(k) ? (this.m.get(k) as string) : null;
	}
	setItem(k: string, v: string) {
		this.m.set(k, String(v));
	}
	removeItem(k: string) {
		this.m.delete(k);
	}
}
const local = new MemoryStorage();
const g = globalThis as Record<string, unknown>;
g.localStorage = local;
g.sessionStorage = new MemoryStorage();
g.window = {
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent() {
		return true;
	},
	matchMedia: () => ({ matches: false }),
};
g.document = { visibilityState: "visible", addEventListener() {} };
Object.defineProperty(globalThis, "navigator", {
	value: { onLine: true },
	configurable: true,
});

// ---- fake server ----
const server = {
	files: new Map<string, Logbook>(),
	signedIn: null as string | null,
	online: true,
	puts: [] as { owner: string; claimed: string | null }[],
};
const book = (label: string) => server.files.get(label) ?? emptyLogbook();
const respond = (status: number, body: unknown, owner?: string) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json",
			...(owner ? { "x-book-owner": encodeURIComponent(owner) } : {}),
		},
	});
g.fetch = async (url: string, init: RequestInit = {}) => {
	if (!server.online) throw new TypeError("Failed to fetch");
	const label = server.signedIn;
	if (url === "/api/session") return respond(200, { label });
	if (url === "/api/push") return respond(label ? 200 : 401, {});
	if (url !== "/api/logbook") return respond(404, {});
	if (!label) return respond(401, { error: "Sign in again." });
	if ((init.method ?? "GET") === "GET") return respond(200, book(label), label);
	const headers = new Headers(init.headers);
	const claimed = headers.get("x-book-owner");
	server.puts.push({
		owner: label,
		claimed: claimed && decodeURIComponent(claimed),
	});
	if (claimed == null) return respond(428, {}, label);
	if (decodeURIComponent(claimed) !== label) return respond(409, {}, label);
	// oxlint-disable-next-line typescript/no-base-to-string -- the test fetch always sends a JSON string body
	const merged = mergeLogbooks(book(label), JSON.parse(String(init.body)));
	server.files.set(label, merged);
	return respond(200, merged, label);
};

const settle = async () => {
	for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
const bodyDates = (b: Logbook) =>
	Object.values(b.body)
		.filter((x) => !x.deleted)
		.map((x) => x.date)
		.sort();
const keyOf = (label: string) =>
	owner.ownerKey(storageKey("logbook:v1"), label);

const owner = await import("#/lib/device-owner");
const store = await import("./store");
// the store hydrates on first use (a screen subscribing, or the chat reading the book)
store.getBook();
await settle();

test("alice logs, signs out; bob signs in on the same browser and sees nothing of hers", async () => {
	server.signedIn = "alice";
	store.signedIn("alice");
	await settle();
	store.logBody("2027-03-01", { weight: 58 });
	store.syncNow();
	await settle();
	assert.deepEqual(bodyDates(book("alice")), ["2027-03-01"]);
	assert.equal(store.bookOwner(), "alice");

	// sign out (settings): flush, end the session, forget
	assert.equal(await store.flushBeforeSignOut(), true);
	server.signedIn = null;
	store.forgetOwnerOnDevice();
	await settle();
	assert.equal(owner.deviceOwner(), null);
	assert.deepEqual(bodyDates(store.getBook()), []);
	// synced: nothing of hers stays on the device
	assert.equal(local.getItem(keyOf("alice")), null);

	server.signedIn = "bob";
	store.signedIn("bob");
	await settle();
	assert.equal(store.bookOwner(), "bob");
	assert.deepEqual(bodyDates(store.getBook()), []);
	store.logBody("2027-03-02", { weight: 94 });
	store.syncNow();
	await settle();
	assert.deepEqual(bodyDates(book("bob")), ["2027-03-02"]);
	assert.deepEqual(bodyDates(book("alice")), ["2027-03-01"]);
	assert.ok(
		server.puts.every((p) => p.claimed === p.owner),
		"every write named its own owner",
	);
});

test("back to alice: she sees only hers, bob's copy stays bob's", async () => {
	server.signedIn = "alice";
	store.signedIn("alice");
	await settle();
	assert.deepEqual(bodyDates(store.getBook()), ["2027-03-01"]);
	assert.deepEqual(bodyDates(book("bob")), ["2027-03-02"]);
});

test("unsynced sets of alice are never pushed to bob, and alice finds them when she is back", async () => {
	// alice offline at the gym
	server.online = false;
	store.logBody("2027-03-03", { weight: 59 });
	store.syncNow();
	await settle();
	assert.deepEqual(bodyDates(book("alice")), ["2027-03-01"]);
	// her session ends without a sign out (code changed, cookie expired), bob signs in with his code
	server.online = true;
	server.signedIn = "bob";
	store.signedIn("bob");
	await settle();
	assert.equal(store.bookOwner(), "bob");
	assert.deepEqual(bodyDates(store.getBook()), ["2027-03-02"]);
	assert.deepEqual(bodyDates(book("bob")), ["2027-03-02"]);
	// her copy is still on the device, under her key, still unsynced
	const kept = JSON.parse(local.getItem(keyOf("alice")) ?? "null");
	assert.equal(kept.dirty, true);
	assert.ok(
		Object.values(kept.book.body).some(
			(b) => (b as { date: string }).date === "2027-03-03",
		),
	);

	server.signedIn = "alice";
	store.signedIn("alice");
	await settle();
	assert.deepEqual(bodyDates(store.getBook()), ["2027-03-01", "2027-03-03"]);
	assert.deepEqual(bodyDates(book("alice")), ["2027-03-01", "2027-03-03"]);
	assert.deepEqual(bodyDates(book("bob")), ["2027-03-02"]);
});

test("someone else signed in from another tab: a write for alice is refused, the store follows bob", async () => {
	// the cookie is bob's now, but this tab still holds alice's copy
	server.signedIn = "bob";
	store.logBody("2027-03-04", { weight: 60 });
	store.syncNow();
	await settle();
	assert.deepEqual(bodyDates(book("bob")), ["2027-03-02"]);
	assert.equal(store.bookOwner(), "bob");
	assert.deepEqual(bodyDates(store.getBook()), ["2027-03-02"]);
	// alice's unsynced set waits under her key
	const kept = JSON.parse(local.getItem(keyOf("alice")) ?? "null");
	assert.equal(kept.dirty, true);
});

test("a reload opens the copy of the owner signed in on this device, and only that one", async () => {
	server.signedIn = "alice";
	store.signedIn("alice");
	await settle();
	// a second copy of the module: a fresh page on the same device
	const fresh = (await import(
		`./store.ts?reload=${Date.now()}`
	)) as typeof store;
	fresh.getBook();
	await settle();
	assert.equal(fresh.bookOwner(), "alice");
	assert.ok(!bodyDates(fresh.getBook()).includes("2027-03-02"));
	assert.ok(bodyDates(fresh.getBook()).includes("2027-03-01"));
});

test("a server copy named for another owner than the device's switches stores, never merges", async () => {
	// the server says bob (signed in elsewhere), the device says alice: the pull switches to bob
	server.signedIn = "bob";
	store.syncNow();
	await settle();
	assert.equal(owner.deviceOwner(), "bob");
	assert.deepEqual(bodyDates(store.getBook()), ["2027-03-02"]);
	assert.ok(!bodyDates(book("bob")).some((d) => d !== "2027-03-02"));
	// leave nothing running: sign out
	server.signedIn = null;
	store.forgetOwnerOnDevice();
	await settle();
});

test("the server says the data changed: read at once, or after the phone's own changes are sent", async () => {
	server.signedIn = "alice";
	store.signedIn("alice");
	await settle();
	/** The assistant logs a weigh-in on the server. */
	const assistant = (date: string) => {
		const at = Date.now();
		const id = `assistant-${date}`;
		const b = book("alice");
		server.files.set("alice", {
			...b,
			body: { ...b.body, [id]: { id, date, weight: 59, updatedAt: at } },
		});
	};
	assistant("2027-03-20");
	await store.serverChanged();
	assert.ok(bodyDates(store.getBook()).includes("2027-03-20"));

	// a set of the phone's own is still to send: it goes first, nothing is lost on either side
	store.logBody("2027-03-21", { weight: 60 });
	assistant("2027-03-22");
	await store.serverChanged();
	assert.ok(!bodyDates(store.getBook()).includes("2027-03-22"));
	store.syncNow();
	await settle();
	for (const day of ["2027-03-20", "2027-03-21", "2027-03-22"]) {
		assert.ok(bodyDates(store.getBook()).includes(day), `phone ${day}`);
		assert.ok(bodyDates(book("alice")).includes(day), `server ${day}`);
	}
});
