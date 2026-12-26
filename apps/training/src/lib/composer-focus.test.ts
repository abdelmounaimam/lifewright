import assert from "node:assert/strict";
import { test } from "node:test";

import {
	FOCUS_TTL,
	focusRequests,
	isChatPath,
	isCoachPath,
	leftThread,
	threadOf,
} from "./composer-focus.ts";

const clock = () => {
	let t = 1_000_000;
	return {
		now: () => t,
		wait: (ms: number) => {
			t += ms;
		},
	};
};

test("nothing asked: the chat screen does not force the focus", () => {
	const c = clock();
	const f = focusRequests(c.now);
	assert.equal(f.pending(), false);
	assert.equal(f.take(), false);
});

test("a request is taken once, by the first chat screen that shows", () => {
	const c = clock();
	const f = focusRequests(c.now);
	f.request();
	assert.equal(f.pending(), true);
	assert.equal(f.take(), true);
	assert.equal(f.take(), false);
	assert.equal(f.pending(), false);
});

test("a request nobody took in time is stale: it never pops the keyboard later", () => {
	const c = clock();
	const f = focusRequests(c.now);
	f.request();
	c.wait(FOCUS_TTL + 1);
	assert.equal(f.pending(), false);
	assert.equal(f.take(), false);
});

test("a request taken just within the delay still counts", () => {
	const c = clock();
	const f = focusRequests(c.now);
	f.request();
	c.wait(FOCUS_TTL);
	assert.equal(f.take(), true);
});

test("a cleared request (the navigation landed elsewhere) is not taken", () => {
	const c = clock();
	const f = focusRequests(c.now);
	f.request();
	f.clear();
	assert.equal(f.take(), false);
});

test("a new request restarts the delay", () => {
	const c = clock();
	const f = focusRequests(c.now);
	f.request();
	c.wait(FOCUS_TTL - 100);
	f.request();
	c.wait(FOCUS_TTL - 100);
	assert.equal(f.take(), true);
});

test("composer screens: a new chat and a conversation, not the home", () => {
	assert.equal(isChatPath("/coach/new"), true);
	assert.equal(isChatPath("/coach/c/abc"), true);
	assert.equal(isChatPath("/coach"), false);
	assert.equal(isChatPath("/coach/c/"), false);
	assert.equal(isChatPath("/plan"), false);
	assert.equal(isCoachPath("/coach"), true);
	assert.equal(isCoachPath("/coach/new"), true);
	assert.equal(isCoachPath("/coachx"), false);
	assert.equal(isCoachPath("/"), false);
});

test("the conversation a path shows", () => {
	assert.equal(threadOf("/coach/c/abc"), "abc");
	assert.equal(threadOf("/coach/c/a%20b"), "a b");
	assert.equal(threadOf("/coach/new"), null);
	assert.equal(threadOf("/coach"), null);
});

test("back on the home from a conversation: that conversation's row takes focus", () => {
	assert.equal(leftThread("/coach/c/abc", "/coach"), "abc");
	assert.equal(leftThread("/coach/new", "/coach"), null);
	assert.equal(leftThread(null, "/coach"), null);
	// not the home: nothing to bring back
	assert.equal(leftThread("/coach/c/abc", "/coach/new"), null);
});
