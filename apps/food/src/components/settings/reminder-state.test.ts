import assert from "node:assert/strict";
import { test } from "node:test";

import { reminderRow } from "./reminder-state";

test("never on for a device that would get nothing", () => {
	for (const status of [
		"denied",
		"unsupported",
		"install",
		"server-off",
		"loading",
	] as const) {
		const r = reminderRow(status, false);
		assert.equal(r.control, "off", status);
		assert.equal(r.checked, false);
		assert.equal(r.showTime, false);
	}
	assert.equal(
		reminderRow("denied", false).detail,
		"Turn on notifications first",
	);
	assert.equal(
		reminderRow("server-off", false).detail,
		"Notifications aren’t set up yet",
	);
});

test("off this device, the switch subscribes first; it shows on only once subscribed", () => {
	const off = reminderRow("off", true);
	assert.equal(off.control, "switch");
	assert.equal(off.checked, false);
	assert.equal(off.subscribesFirst, true);
	assert.equal(off.showTime, false);
	const on = reminderRow("on", true);
	assert.equal(on.checked, true);
	assert.equal(on.subscribesFirst, false);
	assert.equal(on.showTime, true);
	assert.equal(reminderRow("on", false).checked, false);
});

test("on for the account but blocked here: a switch that can go off, said plainly", () => {
	const r = reminderRow("denied", true);
	assert.equal(r.control, "switch");
	assert.equal(r.checked, true);
	assert.equal(r.detail, "Not on this device");
	assert.equal(r.showTime, false);
});
