// Run: pnpm test. The server side of push on PGlite in memory: subscriptions per owner (capped, a
// device belongs to one owner), sending without VAPID keys, and the build announcement recorded once.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { closeDb, meta, push, withEnv } from "../test-kit";
import { ANNOUNCED_KEY } from "./push.server";

after(closeDb);

const sub = (n: string) => ({
	endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
	keys: { p256dh: "p", auth: "a" },
});
const ON = { alerts: true, updates: true };

test("subscriptions: one owner each, ten devices at most, the switches read back", async () => {
	await push.saveSub("me", sub("a"), { alerts: false, updates: true });
	await push.saveSub("me", sub("a"), ON);
	const mine = await push.readSubs("me");
	assert.equal(mine.length, 1);
	assert.deepEqual(mine[0].prefs, ON);
	assert.deepEqual(await push.readSubs("other"), []);
	// the same browser subscribed by someone else: it is theirs only now
	const log = console.log;
	console.log = () => {};
	try {
		await push.saveSub("other", sub("a"), ON);
	} finally {
		console.log = log;
	}
	assert.deepEqual(await push.readSubs("me"), []);
	assert.equal((await push.readSubs("other")).length, 1);
	assert.deepEqual((await push.owners()).sort(), ["other"]);
	for (let i = 0; i < 12; i++) await push.saveSub("me", sub(`d${i}`), ON);
	const capped = await push.readSubs("me");
	assert.equal(capped.length, 10);
	assert.ok(!capped.some((s) => s.endpoint === sub("d0").endpoint));
	assert.equal(await push.removeSub("me", sub("d11").endpoint), true);
	assert.equal(await push.removeSub("me", sub("d11").endpoint), false);
	// releasing an endpoint never touches the owner presenting it
	assert.equal(await push.releaseEndpoint("me", sub("d10").endpoint), 0);
});

test("without VAPID keys push is off: nothing sent, one warning", async () => {
	await withEnv(
		{ VAPID_PUBLIC_KEY: undefined, VAPID_PRIVATE_KEY: undefined },
		async () => {
			const warn = console.warn;
			const warned: unknown[] = [];
			console.warn = (...a: unknown[]) => warned.push(a);
			try {
				assert.equal(push.vapid(), null);
				assert.equal(
					await push.sendPush("me", {
						title: "t",
						body: "b",
						url: "/",
						tag: "x",
					}),
					0,
				);
			} finally {
				console.warn = warn;
			}
			assert.equal(warned.length, 1);
		},
	);
	await withEnv(
		{
			VAPID_PUBLIC_KEY: "pub",
			VAPID_PRIVATE_KEY: "priv",
			VAPID_SUBJECT: "ftp://not-allowed",
		},
		() => assert.equal(push.vapid(), null),
	);
	await withEnv(
		{
			VAPID_PUBLIC_KEY: " pub ",
			VAPID_PRIVATE_KEY: "priv",
			VAPID_SUBJECT: "mailto:me@example.com",
		},
		() =>
			assert.deepEqual(push.vapid(), {
				publicKey: "pub",
				privateKey: "priv",
				subject: "mailto:me@example.com",
			}),
	);
});

test("a build is recorded first, announced once, never twice", async () => {
	const log = console.log;
	console.log = () => {};
	try {
		assert.equal(await push.claimBuild(null), "skip");
		assert.equal(await push.claimBuild("b1"), "record");
		assert.equal(await push.claimBuild("b1"), "skip");
		assert.equal(await push.claimBuild("b2"), "announce");
		assert.equal(await push.claimBuild("b2"), "skip");
	} finally {
		console.log = log;
	}
	assert.equal(
		(await meta.getMeta<{ version: string }>(ANNOUNCED_KEY))?.version,
		"b2",
	);
});
