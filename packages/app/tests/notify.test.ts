// When a person is told something, and when the app stays quiet.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

import {
	cleanPayload,
	isSubscription,
	readDevicePrefs,
	updatePayload,
} from "../src/notifications";
import { startBackground } from "../src/server/background";
import { createNotifications } from "../src/server/notify";
import { exampleApp } from "./example";

const server = exampleApp();
after(server.closeDb);

const HELLO = { title: "Hello", body: "One line.", url: "/", tag: "hello" };
let today = "2026-04-09";
let sent: { owner: string; title: string }[] = [];
let how: unknown[] = [];

const make = () =>
	createNotifications({
		kinds: [
			{ id: "evening", label: "Evening", detail: "Each evening" },
			{ id: "tips", label: "Tips", detail: "Now and then", defaultOn: false },
		],
		push: {
			...server.push,
			vapid: () => ({ publicKey: "p", privateKey: "p", subject: "s" }),
			pushTo: async (owner, _to, payload, options) => {
				sent.push({ owner, title: payload.title });
				how.push(options);
				return 1;
			},
		},
		getDb: server.getDb,
		meta: server.meta,
		appMeta: server.tables.appMeta,
		today: () => today,
	});

beforeEach(async () => {
	sent = [];
	how = [];
	await server.closeDb();
	for (const owner of ["alex", "sam"])
		await server.push.saveSub(
			owner,
			{
				endpoint: `https://fcm.googleapis.com/fcm/send/${owner}`,
				keys: { p256dh: "p", auth: "a" },
			},
			{ on: true },
		);
});

test("one a day for each person: the first wins, urgent ones always pass", async () => {
	const { notify } = make();
	assert.equal(await notify("alex", "evening", HELLO), 1);
	assert.equal(await notify("alex", "evening", HELLO), 0);
	assert.equal(await notify("sam", "evening", HELLO), 1);
	assert.equal(await notify("alex", "evening", HELLO, { urgent: true }), 1);
	today = "2026-04-10";
	assert.equal(await notify("alex", "evening", HELLO), 1);
	assert.equal(sent.length, 4);
});

test("one with the same tag takes its place, and waits as long as it is worth", async () => {
	const { notify } = make();
	const urgent = { urgent: true };
	await notify("alex", "evening", HELLO);
	await notify("alex", "evening", { ...HELLO, tag: "a tag/of 2026" }, urgent);
	await notify("alex", "evening", HELLO, { ...urgent, keepMinutes: 90 });
	assert.deepEqual(how, [
		{ TTL: 12 * 3600, urgency: "normal", topic: "hello" },
		{ TTL: 600, urgency: "high", topic: "atagof2026" },
		{ TTL: 5400, urgency: "high", topic: "hello" },
	]);
});

test("two servers at once send it once", async () => {
	const both = await Promise.all(
		[make(), make()].map((n) => n.notify("alex", "evening", HELLO)),
	);
	assert.equal(both[0] + both[1], 1);
});

test("the kind that has the day speaks again when what it says changed", async () => {
	const { notify, choose } = make();
	const later = { ...HELLO, body: "Another line." };
	const corrects = { corrects: true } as const;
	const only = { corrects: "only" } as const;
	assert.equal(await notify("alex", "evening", HELLO, only), 0, "nothing said");
	assert.equal(await notify("alex", "evening", HELLO, corrects), 1);
	assert.equal(await notify("alex", "evening", HELLO, corrects), 0);
	const both = await Promise.all(
		[make(), make()].map((n) => n.notify("alex", "evening", later, corrects)),
	);
	assert.equal(both[0] + both[1], 1);
	assert.equal(await notify("alex", "evening", HELLO), 0, "it did not ask to");
	assert.equal(await notify("alex", "evening", HELLO, only), 1);
	// the day of another kind stays its own
	await choose("sam", "tips", true);
	assert.equal(await notify("sam", "tips", HELLO), 1);
	assert.equal(await notify("sam", "evening", later, corrects), 0);
});

test("a kind turned off stays quiet and leaves the day free", async () => {
	const { notify, choose, choices } = make();
	assert.equal(await notify("alex", "tips", HELLO), 0, "off by default");
	await choose("alex", "evening", false);
	assert.equal(await notify("alex", "evening", HELLO), 0);
	await choose("alex", "tips", true);
	assert.equal(await notify("alex", "tips", HELLO), 1);
	assert.deepEqual(
		(await choices("sam")).map((c) => [c.id, c.on]),
		[
			["evening", true],
			["tips", false],
			["updates", true],
		],
	);
	assert.equal(await choose("alex", "nope", true), null);
	await assert.rejects(notify("alex", "nope", HELLO), /nope/);
});

test("nobody without a device is told, and their day stays free", async () => {
	const { notify } = make();
	assert.equal(await notify("guest", "evening", HELLO), 0);
	assert.equal(await server.meta.getMeta(`push:guest:${today}`), null);
});

test("a build is announced once, to those who heard nothing that day, and takes no day", async () => {
	const { notify, announce, choose } = make();
	assert.equal(await announce("b1"), "record", "the first build is no update");
	assert.equal(await announce("b1"), "skip");
	await notify("alex", "evening", HELLO);
	assert.equal(await announce("b2"), 1);
	assert.deepEqual(sent.at(-1), { owner: "sam", title: "Example updated" });
	assert.equal(await notify("sam", "evening", HELLO), 1);
	today = "2026-04-11";
	await choose("sam", "updates", false);
	assert.equal(await announce("b3"), 1);
	assert.equal(sent.at(-1)?.owner, "alex");
	today = "2026-04-09";
});

test("what a browser sends is checked, and so is what is sent to it", () => {
	const sub = (endpoint: string) => ({
		endpoint,
		keys: { p256dh: "a", auth: "b" },
	});
	assert.ok(isSubscription(sub("https://web.push.apple.com/x")));
	assert.ok(!isSubscription(sub("https://evil.example/fcm.googleapis.com")));
	assert.ok(!isSubscription(sub("https://169.254.169.254/latest")));
	assert.deepEqual(readDevicePrefs({ on: "yes" }), { on: false });
	assert.equal(readDevicePrefs(null), null);
	const p = cleanPayload({
		title: "  Evening   reminder ",
		body: "x".repeat(400),
		url: "//evil.example/x",
		tag: "",
	});
	assert.equal(p.title, "Evening reminder");
	assert.ok(p.body.length <= 180);
	assert.equal(p.url, "/");
	assert.equal(p.tag, "example");
	assert.equal(updatePayload().title, "Example updated");
});

test("background jobs: a failure is logged and stops nobody, stop() ends them", async () => {
	const ran: string[] = [];
	const errors: unknown[] = [];
	const { error, log } = console;
	console.error = (...a: unknown[]) => errors.push(a[0]);
	console.log = () => {};
	const every = { everyMinutes: 0.0001 };
	const stop = startBackground<string>({
		context: "ctx",
		firstRunMs: 1,
		ready: async () => {},
		jobs: [
			{
				...every,
				name: "bad",
				run: async () => {
					throw new Error("no");
				},
			},
			{ ...every, name: "good", run: async (ctx) => ran.push(ctx) },
		],
	});
	// the timers do not keep a process alive by themselves
	await new Promise((r) => setTimeout(r, 80));
	stop();
	const n = ran.length;
	await new Promise((r) => setTimeout(r, 40));
	Object.assign(console, { error, log });
	assert.ok(n >= 2, `${n} runs`);
	assert.equal(ran.length, n);
	assert.ok(errors.includes("[background] bad failed"));
});
