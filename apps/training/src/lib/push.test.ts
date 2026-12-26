import assert from "node:assert/strict";
import { test } from "node:test";

import {
	createScheduler,
	type Job,
	MAX_SEQS,
	type Saved,
} from "./push-schedule.ts";
import {
	coachPayload,
	restBody,
	restPayload,
	restRequest,
	shouldPushAnswer,
	validId,
} from "./push.ts";

test("the rest label reads as the next set", () => {
	assert.equal(restBody("Squat · set 2 of 3"), "Next: Squat, set 2 of 3");
	assert.equal(restBody("Next: Bench press"), "Next: Bench press");
	assert.equal(restBody(""), "Time for the next set.");
	const p = restPayload("Squat · set 2 of 3", "w1");
	assert.equal(p.title, "Rest over");
	assert.equal(p.url, "/workout/w1");
	assert.equal(p.tag, "rest");
	assert.equal(restPayload("x").url, "/");
});

test("an answer notification opens its conversation", () => {
	const p = coachPayload("abc123", "Squats after a run");
	assert.equal(p.title, "Answer ready");
	assert.equal(p.body, "Squats after a run");
	assert.equal(p.url, "/coach/c/abc123");
	assert.equal(p.tag, "coach-abc123");
	assert.ok(coachPayload("a", "x".repeat(200)).body.length <= 90);
});

test("push an answer only when nobody watched it end", () => {
	assert.equal(shouldPushAnswer({ attached: true, visible: true }), false);
	assert.equal(shouldPushAnswer({ attached: false, visible: true }), true);
	assert.equal(shouldPushAnswer({ attached: true, visible: false }), true);
	// cut, then the app came back on screen and fetches it: it shows the end itself
	assert.equal(
		shouldPushAnswer({ attached: false, visible: true, followed: true }),
		false,
	);
	// came back, then left again
	assert.equal(
		shouldPushAnswer({ attached: false, visible: false, followed: true }),
		true,
	);
});

test("an id from the browser is short and plain", () => {
	assert.ok(validId("abc_DEF-123"));
	assert.ok(!validId("../etc"));
	assert.ok(!validId(""));
});

// a fake clock: timers run when `advance` passes them
function harness() {
	let now = 1000;
	let timers: { at: number; fn: () => void; id: number }[] = [];
	let id = 0;
	const fired: Job[] = [];
	let saved: Saved | null = null;
	const s = createScheduler<number>({
		now: () => now,
		setTimer: (fn, ms) => {
			timers.push({ at: now + ms, fn, id: ++id });
			return id;
		},
		clearTimer: (h) => {
			timers = timers.filter((t) => t.id !== h);
		},
		save: (x) => {
			saved = structuredClone(x);
		},
		fire: (j) => fired.push(j),
	});
	const advance = (ms: number) => {
		now += ms;
		const due = timers.filter((t) => t.at <= now);
		timers = timers.filter((t) => t.at > now);
		for (const t of due) t.fn();
	};
	return { s, fired, advance, saved: () => saved, now: () => now };
}
const job = (at: number, seq: number, body = "x"): Job => ({
	key: "rest:me",
	owner: "me",
	endpoint: "https://push/1",
	at,
	seq,
	payload: { title: "Rest over", body, url: "/", tag: "rest" },
});

test("a scheduled rest fires once, at its time", () => {
	const h = harness();
	assert.equal(h.s.schedule(job(4000, 1)), "scheduled");
	h.advance(2000);
	assert.equal(h.fired.length, 0);
	h.advance(1000);
	assert.equal(h.fired.length, 1);
	h.advance(10000);
	assert.equal(h.fired.length, 1);
	assert.equal(h.s.pending().length, 0);
	assert.deepEqual(h.saved()?.jobs, []);
});

test("adjusting reschedules, skipping cancels", () => {
	const h = harness();
	h.s.schedule(job(4000, 1, "first"));
	h.s.schedule(job(6000, 2, "second")); // +15 s
	h.advance(3500);
	assert.equal(h.fired.length, 0);
	h.advance(2000);
	assert.deepEqual(
		h.fired.map((j) => j.payload.body),
		["second"],
	);
	h.s.schedule(job(20000, 3));
	assert.equal(h.s.cancel("rest:me", 4), true);
	h.advance(30000);
	assert.equal(h.fired.length, 1);
});

test("a late request never brings back an older rest", () => {
	const h = harness();
	h.s.schedule(job(9000, 5));
	assert.equal(h.s.cancel("rest:me", 6), true);
	// the schedule sent before the cancel arrives after it
	assert.equal(h.s.schedule(job(9000, 5)), "stale");
	assert.equal(h.s.cancel("rest:me", 4), false);
	h.advance(20000);
	assert.equal(h.fired.length, 0);
});

test("a rest already over is not scheduled", () => {
	const h = harness();
	h.s.schedule(job(5000, 1));
	assert.equal(h.s.schedule(job(500, 2)), "expired");
	h.advance(10000);
	assert.equal(h.fired.length, 0);
});

test("a restart rearms future jobs and drops past ones", () => {
	const h = harness();
	const saved: Saved = {
		jobs: [job(5000, 3), { ...job(500, 1), key: "rest:old" }],
		seqs: { "rest:me": 3, "rest:old": 1 },
	};
	assert.equal(h.s.restore(saved), 1);
	assert.equal(h.saved()?.jobs.length, 1);
	// the seqs survive the restart: an old request is still refused
	assert.equal(h.s.schedule(job(8000, 2)), "stale");
	h.advance(5000);
	assert.equal(h.fired.length, 1);
});

test("a rest request counts the time left when it is sent", () => {
	const want = {
		seq: 7,
		rest: { endsAt: 100_000, label: "Squat · set 2 of 3", workoutId: "w1" },
	};
	const put = restRequest(want, "https://push/1", 40_000);
	assert.equal(put.method, "PUT");
	assert.equal(put.body.seq, 7);
	assert.equal("inMs" in put.body && put.body.inMs, 60_000);
	// sent again after the rest ended (offline until then): a cancel, never a late rest
	const del = restRequest(want, "https://push/1", 99_500);
	assert.equal(del.method, "DELETE");
	// the cancel names its device: another phone's rest stays
	assert.equal(del.body.endpoint, "https://push/1");
	assert.equal(
		restRequest({ seq: 8, rest: null }, "https://push/1", 0).method,
		"DELETE",
	);
});

test("each device has its own rest: a Skip on one leaves the other", () => {
	const h = harness();
	const a = job(5000, 1, "phone");
	const b = {
		...job(6000, 1, "tablet"),
		key: "rest:me|2",
		endpoint: "https://push/2",
	};
	h.s.schedule(a);
	h.s.schedule(b);
	assert.equal(h.s.cancel(a.key, 2), true);
	h.advance(10_000);
	assert.deepEqual(
		h.fired.map((j) => j.payload.body),
		["tablet"],
	);
});

test("forgetting a device drops its rest and its numbering", () => {
	const h = harness();
	h.s.schedule(job(5000, 9));
	assert.equal(h.s.forget("rest:me"), true);
	assert.equal(h.s.pending().length, 0);
	assert.deepEqual(h.saved(), { jobs: [], seqs: {} });
	// subscribed again later, its numbering starts over
	assert.equal(h.s.schedule(job(8000, 1)), "scheduled");
	assert.equal(h.s.forget("rest:other"), false);
});

test("the numbering kept is bounded, pending rests keep theirs", () => {
	const h = harness();
	h.s.schedule({ ...job(1_000_000, 1), key: "keep" });
	for (let i = 0; i < MAX_SEQS + 50; i++) h.s.cancel(`k${i}`, 1);
	const seqs = h.saved()?.seqs ?? {};
	assert.equal(Object.keys(seqs).length, MAX_SEQS);
	assert.equal(seqs.keep, 1);
	assert.equal(seqs.k0, undefined);
	assert.equal(seqs[`k${MAX_SEQS + 49}`], 1);
});
