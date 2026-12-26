// Run: pnpm test. What every app's push shares: the announce decision, the push services the server
// ever posts to, the subscription a browser sends, the payload check. Each app's src/lib/push.test.ts
// checks its own kinds, switches and texts.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	announceDecision,
	cleanPayload,
	isPushEndpoint,
	isSubscription,
} from "./push";

test("announce a new build once, never the first or the same one", () => {
	assert.equal(announceDecision(null, "a"), "skip");
	assert.equal(announceDecision(undefined, "a"), "skip");
	assert.equal(announceDecision("a", null), "record");
	assert.equal(announceDecision("a", "a"), "skip");
	assert.equal(announceDecision("b", "a"), "announce");
});

test("subscriptions only point at the browsers' push services", () => {
	for (const ok of [
		"https://fcm.googleapis.com/fcm/send/abc:def",
		"https://web.push.apple.com/QGx1",
		"https://updates.push.services.mozilla.com/wpush/v2/gAAA",
		"https://wns2-am3p.notify.windows.com/w/?token=x",
	])
		assert.ok(isPushEndpoint(ok), ok);
	for (const bad of [
		"http://fcm.googleapis.com/fcm/send/x",
		"https://fcm.googleapis.com:8443/fcm/send/x",
		"https://user@fcm.googleapis.com/x",
		"https://fcm.googleapis.com.evil.example/x",
		"https://169.254.169.254/latest",
		"not a url",
	])
		assert.ok(!isPushEndpoint(bad), bad);
	assert.ok(
		isSubscription({
			endpoint: "https://web.push.apple.com/x",
			keys: { p256dh: "a", auth: "b" },
		}),
	);
	for (const bad of [
		null,
		"x",
		{ endpoint: "https://evil.example/x", keys: { p256dh: "a", auth: "b" } },
		{ endpoint: "https://fcm.googleapis.com/x" },
		{
			endpoint: "https://fcm.googleapis.com/x",
			keys: { p256dh: "a".repeat(300), auth: "b" },
		},
		{
			endpoint: `https://fcm.googleapis.com/${"x".repeat(2000)}`,
			keys: { p256dh: "a", auth: "b" },
		},
	])
		assert.ok(!isSubscription(bad));
});

test("a payload is cleaned before it is sent: same-origin path, short texts, the app's names", () => {
	const fallback = { title: "App", tag: "app" };
	const p = cleanPayload(
		{ title: "", body: "x".repeat(400), url: "//evil.example/x", tag: "" },
		fallback,
	);
	assert.equal(p.title, "App");
	assert.equal(p.tag, "app");
	assert.ok(p.body.length <= 180);
	assert.ok(p.body.endsWith("…"));
	assert.equal(p.url, "/");
	const q = cleanPayload(
		{ title: "  Two   words ", body: "b", url: "/plan", tag: "t" },
		fallback,
	);
	assert.equal(q.title, "Two words");
	assert.equal(q.url, "/plan");
	assert.equal(
		cleanPayload(
			{ title: "a", body: "b", url: "https://x.y/", tag: "t" },
			fallback,
		).url,
		"/",
	);
});
