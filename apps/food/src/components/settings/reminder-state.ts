// The evening reminder row, from the account's switch and this device's notifications. A reminder
// reaches only a device with notifications on, so the row never shows "on" for a device that would
// get nothing: off this device, turning it on subscribes first; on a device that cannot subscribe
// (blocked, unsupported, outside the Home Screen, not set up on the server) it is locked "Off".

import type { Notifications } from "@lifewright/app/settings";

type NotificationsStatus = Notifications["status"];

export interface ReminderRow {
	/** "switch": a switch; "off": a muted "Off" (it cannot be turned on here) */
	control: "switch" | "off";
	checked: boolean;
	/** the switch turns notifications on for this device first */
	subscribesFirst: boolean;
	/** the time row shows */
	showTime: boolean;
	detail: string;
	footer: string;
}

const RULE = "Only when nothing was logged since 15:00.";
const SAMPLE = "“Nothing logged since lunch. Add dinner?”";

function lockedBecause(status: NotificationsStatus): string | null {
	switch (status) {
		case "on":
		case "off":
			return null;
		case "loading":
			return "Checking this device…";
		case "server-off":
			return "Notifications aren’t set up yet";
		default:
			return "Turn on notifications first";
	}
}

export function reminderRow(
	status: NotificationsStatus,
	daily: boolean,
): ReminderRow {
	const locked = lockedBecause(status);
	if (locked !== null)
		// still a switch while the account has it on, so it can be turned off
		return daily
			? {
					control: "switch",
					checked: true,
					subscribesFirst: false,
					showTime: false,
					detail: status === "loading" ? locked : "Not on this device",
					footer:
						"On for your account: only devices with notifications on get it.",
				}
			: {
					control: "off",
					checked: false,
					subscribesFirst: false,
					showTime: false,
					detail: locked,
					footer: `${RULE} It needs notifications on this device.`,
				};
	const on = daily && status === "on";
	return {
		control: "switch",
		checked: on,
		subscribesFirst: status === "off",
		showTime: on,
		detail: SAMPLE,
		footer:
			status === "off"
				? `${RULE} Turning it on also turns on notifications here.`
				: `${RULE} Off by default.`,
	};
}
