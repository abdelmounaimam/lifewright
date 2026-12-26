// What an app may tell a person, for the server and the screens. Two switches decide:
// - each device has one: subscribed or not;
// - the account has one per kind ("Evening reminder", "App updates"): it holds for every device.

import {
	cleanPayload as cleanAnyPayload,
	type PushPayload,
} from "@lifewright/platform/push";

import { APP } from "./identity";

export {
	isPushEndpoint,
	isSubscription,
	type PushPayload,
} from "@lifewright/platform/push";

/** One reason to notify, declared by the app (createAppServer, `notifications`). */
export type NotificationKind = {
	/** snake_case, unique: kept in the database */
	id: string;
	label: string;
	/** when it comes, in a few words */
	detail: string;
	/** on until the person turns it off (default true) */
	defaultOn?: boolean;
	/** the app has its own card for it (a reminder with its time): left out of the list in Settings */
	ownCard?: boolean;
};

/** Every app has this one: a new version is ready. */
export const UPDATES: NotificationKind = {
	id: "updates",
	label: "App updates",
	detail: `When a new version of ${APP.name} is ready`,
};

/** A kind with the account's choice, as Settings shows it. */
export type NotificationChoice = Pick<
	NotificationKind,
	"id" | "label" | "detail" | "ownCard"
> & { on: boolean };

/** What the server stores with a device's subscription. */
export type DevicePrefs = { on: boolean };
export const DEVICE_OFF: DevicePrefs = { on: false };
export const DEVICE_ON: DevicePrefs = { on: true };

/** The switch a request or a stored row holds: off unless it says true, null when it holds none. */
export function readDevicePrefs(x: unknown): DevicePrefs | null {
	if (typeof x !== "object" || x === null) return null;
	return { on: (x as { on?: unknown }).on === true };
}

/** A payload checked before it is sent, named after the app when it has no title. */
export const cleanPayload = (p: PushPayload) =>
	cleanAnyPayload(p, { title: APP.name, tag: APP.id });

export const updatePayload = (): PushPayload => ({
	title: `${APP.name} updated`,
	body: "A new version is ready. Tap to open it.",
	url: "/",
	tag: "app-update",
	inApp: true,
});

export const testPayload = (): PushPayload => ({
	title: APP.name,
	body: "Notifications work on this device.",
	url: "/settings",
	tag: "test",
});
