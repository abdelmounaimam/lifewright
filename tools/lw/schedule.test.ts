// The timers, by their text: what the system reads must hold with a space, a quote or a percent sign in a
// path. Nothing is installed here.

import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { test } from "node:test";

import {
	lastDue,
	launchdFile,
	pathForTimer,
	systemdFiles,
	type Timer,
	timerFor,
	timerName,
	timesOf,
} from "./schedule.ts";

const timer: Timer = {
	name: "lifewright-my_homes-abc123",
	title: "Homes & more (Lifewright)",
	command: ["/opt/no de/node", '/home/sam/100% "me"/lw.ts', "$HOME"],
	folder: "/home/sam/100% me",
	times: ["07:30", "19:30"],
	variables: { PATH: "/opt/no de:/usr/bin" },
};

test("when it runs: a time of the day, or hours that divide a day", () => {
	assert.deepEqual(timesOf("07:30", "x"), ["07:30"]);
	const six = timesOf("6", "x");
	assert.deepEqual(
		six.map((t) => t.slice(0, 2)),
		["00", "06", "12", "18"],
	);
	assert.equal(new Set(six.map((t) => t.slice(3))).size, 1);
	assert.equal(timesOf("24", "x").length, 1);
	for (const wrong of ["", "0", "5", "48", "7:30", "24:00", "daily", "-6"])
		assert.throws(() => timesOf(wrong, "x"), /divides a day/, wrong);
});

test("what was missed: the last time it should have run", () => {
	const at = (hour: number, minute = 0) => new Date(2026, 3, 9, hour, minute);
	const due = (now: Date) => lastDue(timer.times, now);
	assert.deepEqual(due(at(8)), at(7, 30));
	assert.deepEqual(due(at(7, 30)), at(7, 30));
	assert.deepEqual(due(at(23)), at(19, 30));
	assert.deepEqual(due(at(6)), new Date(2026, 3, 8, 19, 30));
});

test("systemd", () => {
	const files = systemdFiles(timer);
	const service = files["lifewright-my_homes-abc123.service"];
	assert.ok(
		service.includes(
			'ExecStart="/opt/no de/node" "/home/sam/100%% \\"me\\"/lw.ts" "$$HOME"',
		),
		service,
	);
	assert.ok(service.includes("WorkingDirectory=/home/sam/100%% me\n"));
	assert.ok(service.includes('Environment="PATH=/opt/no de:/usr/bin"'));
	const when = files["lifewright-my_homes-abc123.timer"];
	assert.match(when, /OnCalendar=\*-\*-\* 07:30:00\nOnCalendar=.*19:30:00/);
	assert.match(when, /Persistent=true/);
});

test("launchd", () => {
	const text = launchdFile(timer);
	assert.ok(text.includes("<string>/opt/no de/node</string>"));
	assert.match(
		text,
		/<key>Hour<\/key>\s*<integer>7<\/integer>\s*<key>Minute<\/key>\s*<integer>30<\/integer>/,
	);
	assert.ok(!launchdFile({ ...timer, folder: "a & b" }).includes("a & b"));
});

test("a timer has whole paths, its own PATH, and a name for this copy alone", () => {
	const t = timerFor("my_homes", "Homes", "07:30", "/home/sam/life");
	assert.ok(t.command.slice(0, 2).every((part) => isAbsolute(part)));
	assert.deepEqual(t.command.slice(2), [
		"work",
		"my_homes",
		"--scheduled",
		"07:30",
	]);
	assert.ok(pathForTimer().split(":").includes("/usr/bin"));
	assert.notEqual(timerName("my_homes", "/a"), timerName("my_homes", "/b"));
	assert.equal(t.name, timerName("my_homes", "/home/sam/life"));
});
