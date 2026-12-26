// Sending a notification, with the rules every app keeps:
// - the account's choice for that kind first;
// - at most one a day for each person, whatever its kind: the first one wins, the others stay quiet.
//   `urgent` leaves this rule (a timer that ends), for something the person just asked for;
// - the claim is written before the send, so two instances of the server never send twice.
// An app update is only sent when nothing else was that day, and never takes the day of a reminder.

import type { Db, PlatformMeta, Schema } from "@lifewright/platform/db";
import type { AppMetaTable } from "@lifewright/platform/db/schema";
import type { createPush } from "@lifewright/platform/push/server";
import { and, sql } from "drizzle-orm";

import { addDays } from "../dates";
import {
	type DevicePrefs,
	type NotificationChoice,
	type NotificationKind,
	type PushPayload,
	UPDATES,
	updatePayload,
} from "../notifications";

export type NotifyOptions = {
	/** leaves the one a day rule */
	urgent?: boolean;
	/** how long it may wait for a device that is off: 10 minutes when urgent, 12 hours otherwise */
	keepMinutes?: number;
};

export type Notify = (
	owner: string,
	kind: string,
	payload: PushPayload,
	options?: NotifyOptions,
) => Promise<number>;

const CLAIMS_KEPT_DAYS = 30;

export function createNotifications<S extends Schema>(o: {
	kinds: readonly NotificationKind[];
	push: ReturnType<typeof createPush<S, DevicePrefs>>;
	getDb: () => Promise<Db<S>>;
	meta: PlatformMeta;
	appMeta: AppMetaTable;
	/** the day it is for this person */
	today: (owner: string) => string;
}) {
	const kinds = [...o.kinds, UPDATES];
	const ids = new Set(kinds.map((k) => k.id));
	if (ids.size !== kinds.length)
		throw new Error("[push] two notification kinds have the same id");

	const choicesKey = (owner: string) => `notify:${owner}`;
	const claimPrefix = (owner: string) => `push:${owner}:`;

	/** Every kind with the account's choice. */
	async function choices(owner: string): Promise<NotificationChoice[]> {
		const stored = await o.meta.getMeta<Record<string, unknown>>(
			choicesKey(owner),
		);
		return kinds.map(({ id, label, detail, ownCard, defaultOn = true }) => {
			const own = stored?.[id];
			return {
				id,
				label,
				detail,
				...(ownCard ? { ownCard } : {}),
				on: typeof own === "boolean" ? own : defaultOn,
			};
		});
	}

	/** Turns a kind on or off for the account; null for a kind the app does not have. */
	async function choose(owner: string, kind: string, on: boolean) {
		if (!ids.has(kind)) return null;
		const next = (await choices(owner)).map((c) =>
			c.id === kind ? { ...c, on } : c,
		);
		await o.meta.setMeta(
			choicesKey(owner),
			Object.fromEntries(next.map((c) => [c.id, c.on])),
		);
		return next;
	}

	const wants = async (owner: string, kind: string) =>
		(await choices(owner)).some((c) => c.id === kind && c.on);

	/** True for the one caller that takes the day's notification of this owner. */
	async function claimDay(owner: string, kind: string) {
		const db = await o.getDb();
		const day = o.today(owner);
		const prefix = claimPrefix(owner);
		const rows = await db
			.insert(o.appMeta)
			.values({ key: `${prefix}${day}`, value: { kind } })
			.onConflictDoNothing()
			.returning({ key: o.appMeta.key });
		if (rows.length)
			await db
				.delete(o.appMeta)
				.where(
					and(
						sql`starts_with(${o.appMeta.key}, ${prefix})`,
						sql`right(${o.appMeta.key}, 10) < ${addDays(day, -CLAIMS_KEPT_DAYS)}`,
					),
				);
		return rows.length > 0;
	}

	const dayTaken = async (owner: string) =>
		(await o.meta.getMeta(`${claimPrefix(owner)}${o.today(owner)}`)) !== null;

	/**
	 * Tells a person something, on every device they turned on. Returns how many got it: 0 when they
	 * do not want this kind, already got today's notification, or have no device.
	 */
	const notify: Notify = async (owner, kind, payload, options = {}) => {
		if (!ids.has(kind))
			throw new Error(
				`[push] "${kind}" is not one of the app's notifications (createAppServer, notifications)`,
			);
		const urgent = options.urgent === true;
		if (!o.push.vapid() || !(await wants(owner, kind))) return 0;
		// no device: nothing is sent, so the day stays free
		if (!(await o.push.readSubs(owner)).some((s) => s.prefs.on)) return 0;
		if (!urgent && !(await claimDay(owner, kind))) return 0;
		return o.push.pushTo(owner, (s) => s.prefs.on, payload, {
			TTL: (options.keepMinutes ?? (urgent ? 10 : 12 * 60)) * 60,
			urgency: urgent ? "high" : "normal",
			// one with the same tag takes its place, on the device as at the push service
			topic: (payload.tag?.replace(/[^\w-]/g, "") || kind).slice(0, 32),
		});
	};

	/** Announces a build once, whoever restarts; returns the devices reached, or why nothing was sent. */
	async function announce(version: string | null) {
		const decision = await o.push.claimBuild(version);
		if (decision !== "announce") return decision;
		let sent = 0;
		for (const owner of await o.push.owners()) {
			if (!(await wants(owner, UPDATES.id)) || (await dayTaken(owner)))
				continue;
			sent += await o.push.pushTo(owner, (s) => s.prefs.on, updatePayload(), {
				TTL: 24 * 3600,
				urgency: "low",
				topic: "app-update",
			});
		}
		console.log(`[push] build ${version} announced to ${sent} device(s)`);
		return sent;
	}

	return { choices, choose, notify, announce };
}
