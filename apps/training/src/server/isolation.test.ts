// Two people (alice and bob) on one server: every read and write is keyed by the signed in label (the
// cookie on the web, the token of the connector), never by an id the client sends. Logbook rows, the
// owner check on writes, stored answers, conversations, drafts, rests, and the tools, each checked with
// both owners. (Whose device a notification goes to, and whose token a call carries: the frame's tests.)

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";

import { bodyLogs, chatRuns } from "#/db/schema";
import { addDays } from "#/gym/logic";
import { testPlan, withPlan } from "#/gym/plan.test-util";
import { emptyLogbook } from "#/gym/types";

import { claimedOwnerMatches } from "./owner-header.server";
import { people } from "./people.test-util";

const { server, db, read, write, call, cookie, close } = await people(
	"alice",
	"bob",
	"a.b",
	"a_b",
);
after(close);
const runs = await import("./chat-runs.server");
const sessions = await import("./sessions.server");
const drafts = await import("./drafts.server");
const push = await import("./rest-push.server");

const withBody = (id: string, date: string, weight: number) => ({
	...emptyLogbook(),
	body: { [id]: { id, date, weight, updatedAt: Date.now() } },
});
const bodyIds = async (label: string) => Object.keys((await read(label)).body);

test("logbook: rows per label, a write for alice never reaches bob", async () => {
	await write("alice", withBody("a1", "2025-01-01", 59));
	await write("bob", withBody("b1", "2025-01-02", 96));
	assert.deepEqual(await bodyIds("alice"), ["a1"]);
	assert.deepEqual(await bodyIds("bob"), ["b1"]);
	// labels that used to share a file name stay apart
	await write("a.b", withBody("ab1", "2025-01-03", 60));
	assert.deepEqual(await bodyIds("a.b"), ["ab1"]);
	assert.deepEqual(await bodyIds("a_b"), []);
	// in the table, each row carries its owner: the one who wrote it
	const rows = await db
		.select({ owner: bodyLogs.owner, id: bodyLogs.id })
		.from(bodyLogs)
		.orderBy(bodyLogs.id);
	assert.deepEqual(rows, [
		{ owner: "alice", id: "a1" },
		{ owner: "a.b", id: "ab1" },
		{ owner: "bob", id: "b1" },
	]);
});

test("a write carrying another owner's copy is refused (the header names the device copy's owner)", () => {
	const req = (h?: string) =>
		new Request("http://localhost/api/logbook", {
			method: "PUT",
			headers: h ? { "x-book-owner": h } : {},
		});
	assert.equal(claimedOwnerMatches(req("alice"), "alice"), true);
	assert.equal(claimedOwnerMatches(req("alice"), "bob"), false);
	assert.equal(claimedOwnerMatches(req(), "bob"), null);
	assert.equal(
		claimedOwnerMatches(req(encodeURIComponent("Zoé")), "Zoé"),
		true,
	);
	assert.equal(claimedOwnerMatches(req("%E0%A4%A"), "bob"), false);
});

test("the session cookie names its label, and only a configured one", () => {
	const alice = cookie("alice");
	assert.equal(server.access.readAccess(alice)?.label, "alice");
	assert.equal(server.access.readAccess(alice.replace(/.$/, "x")), null);
	assert.equal(server.access.issue("nope"), null);
});

test("coach answers: stored and found per owner; bob cannot read or stop alice's run", async () => {
	const run = runs.beginRun({
		owner: "alice",
		threadId: "thread-1",
		msgId: "msg-1",
		title: "squat depth",
		visible: true,
	});
	assert.equal(runs.liveRun("bob", "thread-1", "msg-1"), null);
	assert.equal(await runs.findRun("bob", "thread-1"), null);
	assert.ok(runs.liveRun("alice", "thread-1", "msg-1"));
	runs.recordEvent(run, { type: "text_delta", text: "Go deep." } as never);
	runs.recordEvent(run, {
		type: "done",
		stats: { ms: 1, costUsd: 0, turns: 1, tools: 0 },
	} as never);
	runs.endRun(run);
	assert.equal((await runs.findRun("alice", "thread-1"))?.status, "done");
	assert.equal(await runs.findRun("bob", "thread-1"), null);
	const stored = await db
		.select({ owner: chatRuns.owner, threadId: chatRuns.threadId })
		.from(chatRuns);
	assert.deepEqual(stored, [{ owner: "alice", threadId: "thread-1" }]);
});

test("conversations with the model: resumed for their owner only, never handed over", async () => {
	const id = crypto.randomUUID();
	const said = [{ role: "user" as const, content: "How deep?" }];
	assert.equal(await sessions.saveSession(id, "alice", said), true);
	assert.deepEqual(await sessions.loadSession(id, "alice"), said);
	assert.equal(await sessions.loadSession(id, "bob"), null);
	assert.equal(await sessions.saveSession(id, "bob", []), false);
	assert.deepEqual(await sessions.loadSession(id, "alice"), said);
});

test("the plan being prepared: one a person", async () => {
	const alice = { owner: "alice", db };
	const bob = { owner: "bob", db };
	await drafts.writeDraft(alice, testPlan("hers"));
	assert.equal((await drafts.readDraft(alice))?.plan.id, "hers");
	assert.equal(await drafts.readDraft(bob), null);
	await drafts.writeDraft(bob, null);
	assert.equal((await drafts.readDraft(alice))?.plan.id, "hers");
	await drafts.writeDraft(alice, null);
});

test("rests: one a device and a person, a Skip of bob leaves the one of alice", () => {
	const phone = "https://web.push.apple.com/phone-1";
	const s = push.scheduler();
	for (const owner of ["alice", "bob"])
		s.schedule({
			key: push.restKey(owner, phone),
			owner,
			endpoint: phone,
			at: Date.now() + 60_000,
			seq: 1,
			payload: { title: "Rest over", body: "", url: "/", tag: "rest" },
		});
	assert.equal(s.cancel(push.restKey("bob", phone), 2), true);
	assert.deepEqual(
		s.pending().map((j) => j.owner),
		["alice"],
	);
	s.forget(push.restKey("alice", phone));
});

// ---- the connector, one person per token ----

test("the connector: each token reads and writes its own label's logbook only", async () => {
	const callTool = async (owner: string, tool: string, args = {}) =>
		(await call(owner, tool, args)).text;
	const { today } = await server.as("alice");
	const ta = "alice";
	const tb = "bob";
	await write("alice", withPlan(await read("alice")));
	await callTool(ta, "log_body", { weight: 58.3, date: addDays(today, -9) });
	await callTool(tb, "log_body", { weight: 97.4, date: addDays(today, -8) });
	const aliceBody = await callTool(ta, "show_body_weight", {});
	const bobBody = await callTool(tb, "show_body_weight", {});
	assert.match(aliceBody, /58\.3/);
	assert.doesNotMatch(aliceBody, /97\.4/);
	assert.match(bobBody, /97\.4/);
	assert.doesNotMatch(bobBody, /58\.3/);
	const files = async (label: string) =>
		Object.values((await read(label)).body).map((b) => b.weight);
	const ofAlice = await files("alice");
	const ofBob = await files("bob");
	assert.ok(ofAlice.includes(58.3) && !ofAlice.includes(97.4));
	assert.ok(ofBob.includes(97.4) && !ofBob.includes(58.3));
	// a workout started by alice is not bob's to see
	await callTool(ta, "start_workout", {});
	const bobWorkout = await callTool(tb, "get_workout", {});
	assert.doesNotMatch(bobWorkout, /OPEN/);
	assert.equal(
		Object.keys((await read("bob")).workouts).length,
		0,
		"bob has no workout",
	);
});
