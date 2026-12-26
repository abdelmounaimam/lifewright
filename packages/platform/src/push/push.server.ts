// Web push, the server side: the subscriptions (Postgres push_subscriptions, one row per device of an
// owner), the sending, and the one-time "<app> updated" after a new build. VAPID keys come from the
// environment (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT; node scripts/vapid-keys.mjs makes a
// pair); without them push is off and every send resolves to 0. Each app builds it once:
//
//   export const push = createPush({ config, getDb, table: pushSubscriptions, meta, readPrefs, prefsOff: PREFS_OFF, cleanPayload });
//
// A sender checks the account's choice first (the app's own setting), then calls sendPush. Each device
// has one switch (subscribed or not) and gets every push the account sends.

import { and, asc, eq, ne, notInArray } from "drizzle-orm";
import { sendNotification, WebPushError } from "web-push";

import type { PlatformConfig } from "../config.server";
import type { Db, Schema } from "../db/client.server";
import type { PushSubscriptionsTable } from "../db/schema";
import {
	announceDecision,
	type PushPayload,
	type SubscriptionJson,
} from "./push";

/** Devices kept per owner: the oldest goes past this. */
const MAX_DEVICES = 10;
/** The app_meta key of the last build announced. */
export const ANNOUNCED_KEY = "push.last_announced_build";

/** The switches a device stores with its subscription: the app's own keys, each on or off. */
export type Prefs = Record<string, boolean>;

export type StoredSub<P extends Prefs> = SubscriptionJson & {
	prefs: P;
	createdAt: number;
	updatedAt: number;
};

export type SendOptions = {
	/** seconds the push service keeps it for an offline device */
	TTL: number;
	urgency?: "very-low" | "low" | "normal" | "high";
	/** a newer push with the same topic replaces one still waiting at the push service */
	topic?: string;
};

type Vapid = { publicKey: string; privateKey: string; subject: string };

/** `K`: what a push may be about (the app's kinds), told by the sender for the reader. */
export function createPush<
	S extends Schema,
	P extends Prefs,
	K extends string = string,
>(o: {
	config: PlatformConfig;
	getDb: () => Promise<Db<S>>;
	/** the app's push_subscriptions (infraTables of @lifewright/platform/db/schema) */
	table: PushSubscriptionsTable;
	/** app_meta, where the last build announced is kept */
	meta: {
		getMeta<T>(key: string): Promise<T | null>;
		setMeta(key: string, value: unknown): Promise<void>;
	};
	/** the switches a request or a stored row holds, null when it holds none */
	readPrefs: (x: unknown) => P | null;
	/** every switch off: a stored row whose switches cannot be read */
	prefsOff: P;
	/** the app's payload check (cleanPayload of @lifewright/platform/push with its name and tag) */
	cleanPayload: (p: PushPayload) => PushPayload;
}) {
	const env = o.config.env;
	const pushSubscriptions = o.table;

	// ---- config ----

	let warned = false;
	function vapid(): Vapid | null {
		const publicKey = env("VAPID_PUBLIC_KEY")?.trim();
		const privateKey = env("VAPID_PRIVATE_KEY")?.trim();
		const subject = env("VAPID_SUBJECT")?.trim();
		if (
			publicKey &&
			privateKey &&
			subject &&
			/^(mailto:|https:\/\/)/.test(subject)
		)
			return { publicKey, privateKey, subject };
		if (!warned) {
			warned = true;
			console.warn(
				"[push] notifications off: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (mailto: or https: URL). Keys: node packages/app/scripts/vapid-keys.mjs",
			);
		}
		return null;
	}

	// ---- subscriptions ----

	async function readSubs(owner: string): Promise<StoredSub<P>[]> {
		const db = await o.getDb();
		const rows = await db
			.select()
			.from(pushSubscriptions)
			.where(eq(pushSubscriptions.owner, owner))
			.orderBy(asc(pushSubscriptions.updatedAt));
		return rows.map((r) => ({
			endpoint: r.endpoint,
			keys: { p256dh: r.p256dh, auth: r.auth },
			prefs: o.readPrefs(r.prefs) ?? o.prefsOff,
			createdAt: r.createdAt.getTime(),
			updatedAt: r.updatedAt.getTime(),
		}));
	}

	/**
	 * Takes a device's subscription back from every owner but `owner` (another person signed in on this
	 * device before). The endpoint is a secret only the device and this server know: presenting it is
	 * proof of holding the device. Returns how many rows of other owners went.
	 */
	async function releaseEndpoint(owner: string, endpoint: string) {
		const db = await o.getDb();
		const gone = await db
			.delete(pushSubscriptions)
			.where(
				and(
					eq(pushSubscriptions.endpoint, endpoint),
					ne(pushSubscriptions.owner, owner),
				),
			)
			.returning({ owner: pushSubscriptions.owner });
		if (gone.length)
			console.log(
				`[push] ${owner}: a device signed in by another owner is now theirs only`,
			);
		return gone.length;
	}

	/**
	 * Subscribe a device, or change its switches (the first subscription date is kept). A browser has
	 * one push address: subscribed now for `owner`, it is nobody else's (someone else signed in
	 * on the same browser), so the rows of other owners with this endpoint go. Without that, the device
	 * would get the previous person's pushes (their numbers) too.
	 */
	async function saveSub(
		owner: string,
		sub: SubscriptionJson,
		prefs: P,
	): Promise<StoredSub<P>> {
		const db = await o.getDb();
		const now = new Date();
		await releaseEndpoint(owner, sub.endpoint);
		const [row] = await db
			.insert(pushSubscriptions)
			.values({
				owner,
				endpoint: sub.endpoint,
				p256dh: sub.keys.p256dh,
				auth: sub.keys.auth,
				prefs,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [pushSubscriptions.owner, pushSubscriptions.endpoint],
				set: {
					p256dh: sub.keys.p256dh,
					auth: sub.keys.auth,
					prefs,
					updatedAt: now,
				},
			})
			.returning();
		// a handful of devices at most: the least recently updated go past MAX_DEVICES
		const keep = await db
			.select({ endpoint: pushSubscriptions.endpoint })
			.from(pushSubscriptions)
			.where(eq(pushSubscriptions.owner, owner))
			.orderBy(asc(pushSubscriptions.updatedAt));
		const extra = keep.slice(0, Math.max(0, keep.length - MAX_DEVICES));
		if (extra.length)
			await db.delete(pushSubscriptions).where(
				and(
					eq(pushSubscriptions.owner, owner),
					notInArray(
						pushSubscriptions.endpoint,
						keep.slice(extra.length).map((k) => k.endpoint),
					),
				),
			);
		return {
			endpoint: row.endpoint,
			keys: { p256dh: row.p256dh, auth: row.auth },
			prefs,
			createdAt: row.createdAt.getTime(),
			updatedAt: row.updatedAt.getTime(),
		};
	}

	/** Forget a device. True when there was one. */
	async function removeSub(owner: string, endpoint: string) {
		const db = await o.getDb();
		const gone = await db
			.delete(pushSubscriptions)
			.where(
				and(
					eq(pushSubscriptions.owner, owner),
					eq(pushSubscriptions.endpoint, endpoint),
				),
			)
			.returning({ endpoint: pushSubscriptions.endpoint });
		return gone.length > 0;
	}

	/** Everyone with at least one device subscribed. */
	async function owners(): Promise<string[]> {
		const db = await o.getDb();
		const rows = await db
			.selectDistinct({ owner: pushSubscriptions.owner })
			.from(pushSubscriptions);
		return rows.map((r) => r.owner);
	}

	// ---- sending ----

	/** Push to the owner's subscriptions that `pick` keeps. Gone subscriptions (404, 410) are removed. */
	async function pushTo(
		owner: string,
		pick: (s: StoredSub<P>) => boolean,
		payload: PushPayload,
		opts: SendOptions,
	) {
		const keys = vapid();
		if (!keys) return 0;
		const body = JSON.stringify(o.cleanPayload(payload));
		let sent = 0;
		for (const s of (await readSubs(owner)).filter(pick)) {
			try {
				await sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, {
					TTL: opts.TTL,
					urgency: opts.urgency ?? "normal",
					topic: opts.topic,
					vapidDetails: {
						subject: keys.subject,
						publicKey: keys.publicKey,
						privateKey: keys.privateKey,
					},
				});
				sent++;
			} catch (err) {
				const status = err instanceof WebPushError ? err.statusCode : 0;
				if (status === 404 || status === 410) {
					await removeSub(owner, s.endpoint);
					console.log(
						`[push] ${owner}: a subscription is gone (${status}), removed`,
					);
				} else
					console.error(
						`[push] ${owner}: send failed (${status || "network"})`,
						err instanceof Error ? err.message : err,
					);
			}
		}
		if (sent)
			console.log(
				`[push] ${owner}: “${payload.title}” sent to ${sent} device(s)`,
			);
		return sent;
	}

	/**
	 * The one call a sender needs: notify every device of `owner` with notifications on. `kind` says
	 * what it is about: the caller has already checked the account's setting for it, and the switches
	 * stored with a device do not filter. Resolves to the number of devices reached (0 when push is off
	 * or nobody subscribed); never throws.
	 */
	async function sendPush(
		owner: string,
		payload: Pick<PushPayload, "title" | "body" | "url" | "tag"> &
			Partial<PushPayload>,
		opts: {
			/** what it is about, for the reader: every subscribed device gets it */
			kind?: K | "any";
			ttl?: number;
			urgency?: SendOptions["urgency"];
		} = {},
	): Promise<number> {
		try {
			return await pushTo(
				owner,
				// a stored subscription is a device with its switch on
				() => true,
				payload,
				{
					TTL: opts.ttl ?? 24 * 3600,
					urgency: opts.urgency ?? "normal",
					topic:
						payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) ||
						undefined,
				},
			);
		} catch (err) {
			console.error(
				"[push] sendPush failed",
				err instanceof Error ? err.message : err,
			);
			return 0;
		}
	}

	// ---- app updates ----

	/**
	 * Whether `version` is news (announceDecision against the last build announced, kept in app_meta),
	 * recorded at once unless it is a skip: a restart or a second instance stays quiet. The app sends
	 * the announcement itself on "announce", with its own rules (who, how often).
	 */
	async function claimBuild(
		version: string | null,
	): Promise<"announce" | "record" | "skip"> {
		const last =
			(await o.meta.getMeta<{ version?: string }>(ANNOUNCED_KEY))?.version ??
			null;
		const decision = announceDecision(version, last);
		if (decision === "skip") return "skip";
		await o.meta.setMeta(ANNOUNCED_KEY, { version, at: Date.now() });
		if (decision === "record")
			console.log(
				`[push] build ${version} recorded (first start with update notifications)`,
			);
		return decision;
	}

	/**
	 * Called once at boot. After `delayMs` (the old instance may still serve during the switch, and a
	 * newer deploy restarts the wait), runs the app's announcement; a failure is logged, never thrown.
	 */
	function announceLater(delayMs: number, announce: () => Promise<unknown>) {
		setTimeout(async () => {
			try {
				await announce();
			} catch (err) {
				console.error(
					"[push] announce failed",
					err instanceof Error ? err.message : err,
				);
			}
		}, delayMs).unref?.();
	}

	return {
		vapid,
		readSubs,
		releaseEndpoint,
		saveSub,
		removeSub,
		owners,
		pushTo,
		sendPush,
		claimBuild,
		announceLater,
	};
}

export type PlatformPush<
	S extends Schema,
	P extends Prefs,
	K extends string = string,
> = ReturnType<typeof createPush<S, P, K>>;
