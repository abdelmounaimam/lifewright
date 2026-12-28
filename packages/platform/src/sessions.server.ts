// The end of every access of one person: their cookies on every device, the tokens of the assistant, the phones
// that get their notifications. Two things ask for it: "Sign out everywhere" in Settings (`endAll`), and
// a new access code, seen when the server starts (`ready`).
//
// Cookies hold no row anywhere, so what is kept is when they ended, in app_meta, and under which code
// (`mark` of access.server.ts, which tells nothing of the code). access.server.ts reads it in memory, at
// each request: `ready` must have been awaited before the first one.

import { and, eq } from "drizzle-orm";

import type { PlatformAccess } from "./access.server";
import type { Db, Schema } from "./db/client.server";
import type { PlatformMeta } from "./db/meta.server";
import type { OAuthTables, PushSubscriptionsTable } from "./db/schema";

const KEY = "access_ended";
/** In the order the database gives back, so that comparing the text is enough. */
type Kept = Record<string, { at: number; mark: string }>;

export type SessionsOptions<S extends Schema> = {
	/** the app's folder name: one state per process, as for the database */
	app: string;
	access: Pick<
		PlatformAccess,
		| "accountDirectory"
		| "endedAt"
		| "isRenewed"
		| "labelList"
		| "mark"
		| "setEnded"
	>;
	getDb: () => Promise<Db<S>>;
	meta: PlatformMeta;
	tables: Pick<OAuthTables, "oauthTokens" | "oauthCodes"> & {
		pushSubscriptions: PushSubscriptionsTable;
	};
	/** what else is open for this person: their live screens */
	onEnd?: (label: string) => void;
};

export function createSessions<S extends Schema>(o: SessionsOptions<S>) {
	const { access, meta } = o;
	const { oauthCodes, oauthTokens, pushSubscriptions } = o.tables;
	const G = globalThis as typeof globalThis &
		Record<string, Promise<Set<string>> | undefined>;
	const loading = `__${o.app}Sessions`;

	const kept = async () => (await meta.getMeta<Kept>(KEY)) ?? {};

	async function endTokens(label: string) {
		const db = await o.getDb();
		await db.delete(oauthCodes).where(eq(oauthCodes.label, label));
		await db.delete(oauthTokens).where(eq(oauthTokens.label, label));
	}

	/** The devices of this person get no notification any more, but for one of them. */
	async function endDevices(label: string, but?: string) {
		const db = await o.getDb();
		const mine = await db
			.select({ endpoint: pushSubscriptions.endpoint })
			.from(pushSubscriptions)
			.where(eq(pushSubscriptions.owner, label));
		for (const { endpoint } of mine)
			if (endpoint !== but)
				await db
					.delete(pushSubscriptions)
					.where(
						and(
							eq(pushSubscriptions.owner, label),
							eq(pushSubscriptions.endpoint, endpoint),
						),
					);
	}

	/**
	 * Ends every access of `label`. Whoever asks is given a new cookie by the caller, and keeps the
	 * notifications of the device they hold (`but`, its address).
	 */
	async function endAll(label: string, but?: string) {
		const at = Date.now();
		await endTokens(label);
		await endDevices(label, but);
		await meta.setMeta(KEY, {
			...(await kept()),
			[label]: { at, mark: access.mark(label) },
		} satisfies Kept);
		access.setEnded(label, at);
		// a token given while the lines above ran
		await endTokens(label);
		o.onEnd?.(label);
	}

	/**
	 * Reads what was ended before this start, and ends what an older code opened. `restored`: a backup has just
	 * replaced the database. What this server knows stays true, whatever the day of the backup.
	 *
	 * What is restored is then read again and compared with what was sent (tools/lw/move.ts): nothing is
	 * written after a restore but an end that the backup does not know.
	 */
	async function load({ restored = false } = {}) {
		const before = await kept();
		const after: Kept = { ...before };
		/** those who had a new code before this database said anything of codes */
		const early = new Set<string>();
		const wereEarly = restored ? await G[loading] : undefined;
		// the accounts of a directory have no code that changes
		for (const label of access.accountDirectory ? [] : access.labelList()) {
			const was = before[label];
			const mark = access.mark(label);
			// an empty database that is being filled has ended nothing itself: the backup knows
			let at =
				was?.mark === mark && wereEarly?.has(label)
					? was.at
					: Math.max(was?.at ?? 0, access.endedAt(label));
			if (restored && !was && !at) continue;
			// the first start with this file knows of no code: only lw can say that it has just changed
			const changed = was ? was.mark !== mark : access.isRenewed(label);
			if (changed && !restored) {
				at = Date.now();
				if (!was) early.add(label);
				await endTokens(label);
				await endDevices(label);
				console.log(
					`[access] the code of ${label} is a new one: what the old one opened is closed`,
				);
			}
			after[label] = { at, mark };
		}
		for (const [label, { at }] of Object.entries(after))
			access.setEnded(label, at);
		if (JSON.stringify(after) !== JSON.stringify(before))
			await meta.setMeta(KEY, after);
		return early;
	}

	/** Once per process. A failure (the database does not answer yet) is tried again by the next call. */
	const ready = (): Promise<unknown> =>
		(G[loading] ??= load().catch((err: unknown) => {
			G[loading] = undefined;
			throw err;
		}));

	return { endAll, load, ready };
}

export type PlatformSessions = ReturnType<typeof createSessions>;
