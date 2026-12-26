// Two people on one browser: conversations and drafts kept on the device follow the person signed in, and
// one person's never show for the other.

import assert from "node:assert/strict";
import { test } from "node:test";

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
const session = new MemoryStorage();
const g = globalThis as Record<string, unknown>;
g.localStorage = local;
g.sessionStorage = session;
g.window = {
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent() {
		return true;
	},
};
Object.defineProperty(globalThis, "navigator", {
	value: { onLine: true },
	configurable: true,
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const owner = await import("./device-owner");
const threads = await import("./store");
const titles = () =>
	threads.threadIds().map((id) => threads.getThread(id)?.title);

test("alice leaves, bob signs in on the same browser: nothing of hers shows", async () => {
	owner.setDeviceOwner("alice");
	threads.hydrate();
	threads.createThread("alice asks about squats");
	threads.setDraft("new", "alice draft");
	await wait(500);

	session.setItem(owner.visitKey("coach-path"), "/coach/c/alice-thread");
	owner.setDeviceOwner(null);
	assert.deepEqual(titles(), []);
	assert.equal(session.getItem(owner.visitKey("coach-path")), null);

	owner.setDeviceOwner("bob");
	assert.deepEqual(titles(), []);
	assert.equal(threads.getDraft("new"), "");
	threads.createThread("bob asks about rows");
	threads.setDraft("new", "bob draft");
	await wait(500);
});

test("back to alice: her threads and draft, none of bob's", async () => {
	owner.setDeviceOwner("alice");
	assert.deepEqual(titles(), ["alice asks about squats"]);
	assert.equal(threads.getDraft("new"), "alice draft");
	owner.setDeviceOwner("bob");
	assert.deepEqual(titles(), ["bob asks about rows"]);
	assert.equal(threads.getDraft("new"), "bob draft");
});
