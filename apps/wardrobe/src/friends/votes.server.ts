// The links to vote, for the person who makes them. What a visitor gets is in visitor.server.ts.

import { randomBytes, randomUUID } from "node:crypto";

import { UserError } from "@lifewright/app/server";
import { and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { z } from "zod";

import { outfits, voteLinks, voteVisits } from "#/db/schema";
import { server } from "#/server/app.server";
import type { Me } from "#/server/me";

import {
	type NewVoteLink,
	scoreVotes,
	type Vote,
	VOTE_LIMITS,
	type VoteLink,
	type VoteLinkChange,
	type VoteLinks,
	votePath,
} from "./contract";

export type LinkRow = typeof voteLinks.$inferSelect;
type VisitRow = typeof voteVisits.$inferSelect;

const DAY = 86_400_000;
const LINK_GONE = "This link is not there any more.";

export const isOpen = (l: LinkRow, now = new Date()) =>
	!l.removedAt && !l.revokedAt && l.endsAt > now;

export const voteOf = (v: VisitRow): Vote | null =>
	v.votedAt && {
		liked: v.liked ?? [],
		disliked: v.disliked ?? [],
		podium: v.podium ?? [],
	};

/** The outfits of a link that can be shown: its owner's, there, with a picture. In the order of the link. */
export async function shownOn(db: Me["db"], links: readonly LinkRow[]) {
	const ids = [...new Set(links.flatMap((l) => l.outfitIds))];
	const rows = ids.length
		? await db
				.select()
				.from(outfits)
				.where(
					and(
						inArray(outfits.id, ids),
						isNotNull(outfits.picture),
						isNull(outfits.removedAt),
					),
				)
		: [];
	const byId = new Map(rows.map((r) => [r.id, r]));
	return (l: LinkRow) =>
		l.outfitIds.flatMap((id) => {
			const r = byId.get(id);
			return r?.owner === l.owner && r.picture
				? [{ ...r, picture: r.picture }]
				: [];
		});
}

/** "https://…" when the app has an address on the internet, else null: a link then opens on this computer only. */
export function onlineAt(): string | null {
	const env = server.config.env;
	const url = env("PUBLIC_URL")?.trim().replace(/\/+$/, "");
	if (url)
		return /^https?:\/\/(localhost|127\.|\[::1\])/.test(url) ? null : url;
	const railway = env("RAILWAY_PUBLIC_DOMAIN");
	return railway ? `https://${railway}` : null;
}

export function votesOf(me: Me) {
	const { db } = me;
	const mine = (id: string) =>
		and(eq(voteLinks.owner, me.owner), eq(voteLinks.id, id));

	async function views(links: readonly LinkRow[]): Promise<VoteLink[]> {
		if (!links.length) return [];
		const shown = await shownOn(db, links);
		const visits = await db
			.select()
			.from(voteVisits)
			.where(
				inArray(
					voteVisits.linkId,
					links.map((l) => l.id),
				),
			);
		return links.map((l) => {
			const seen = visits.filter((v) => v.linkId === l.id);
			const votes = seen.flatMap((v) => voteOf(v) ?? []);
			const outfitIds = shown(l).map((o) => o.id);
			return {
				id: l.id,
				token: l.token,
				path: votePath(l.token),
				title: l.title,
				byName: l.byName,
				createdAt: l.createdAt.toISOString(),
				endsAt: l.endsAt.toISOString(),
				revokedAt: l.revokedAt?.toISOString() ?? null,
				open: isOpen(l),
				outfitIds,
				views: seen.length,
				voters: votes.length,
				scores: scoreVotes(outfitIds, votes),
			};
		});
	}

	async function set(id: string, change: Partial<LinkRow>): Promise<VoteLink> {
		const [r] = await db
			.update(voteLinks)
			.set(change)
			.where(mine(id))
			.returning();
		if (!r) throw new UserError("not_found", LINK_GONE);
		return (await views([r]))[0] as VoteLink;
	}

	/** Refuses what a visitor could not see: someone else's outfit, or one without its picture. */
	async function mustShow(ids: readonly string[]) {
		const probe = { owner: me.owner, outfitIds: [...ids] } as LinkRow;
		if ((await shownOn(db, [probe]))(probe).length !== ids.length)
			throw new UserError(
				"invalid",
				"Only your outfits that have their picture go on a link.",
			);
	}

	return {
		async list(): Promise<VoteLinks> {
			const origin = onlineAt();
			return {
				links: await views(
					await db
						.select()
						.from(voteLinks)
						.where(
							and(eq(voteLinks.owner, me.owner), isNull(voteLinks.removedAt)),
						)
						.orderBy(desc(voteLinks.createdAt), voteLinks.id),
				),
				online: origin !== null,
				origin,
			};
		},

		async create(l: z.output<typeof NewVoteLink>): Promise<VoteLink> {
			const outfitIds = [...new Set(l.outfitIds)];
			await mustShow(outfitIds);
			const [r] = await db
				.insert(voteLinks)
				.values({
					id: randomUUID(),
					owner: me.owner,
					// 128 bits: nobody finds one by trying
					token: randomBytes(16).toString("base64url"),
					title: l.title || null,
					byName: l.byName,
					outfitIds,
					endsAt: new Date(Date.now() + l.days * DAY),
				})
				.returning();
			return (await views([r as LinkRow]))[0] as VoteLink;
		},

		async change(l: z.output<typeof VoteLinkChange>): Promise<VoteLink> {
			const add = [...new Set(l.add)];
			await mustShow(add);
			return db.transaction(async (tx) => {
				const [before] = await tx
					.select()
					.from(voteLinks)
					.where(and(mine(l.id), isNull(voteLinks.removedAt)))
					.for("update");
				if (!before) throw new UserError("not_found", LINK_GONE);
				const out = new Set(l.remove);
				const outfitIds = [...new Set([...before.outfitIds, ...add])].filter(
					(id) => !out.has(id),
				);
				if (!outfitIds.length)
					throw new UserError(
						"invalid",
						"A link shows one outfit at least. Close it instead.",
					);
				if (outfitIds.length > VOTE_LIMITS.outfits)
					throw new UserError(
						"invalid",
						`A link shows ${VOTE_LIMITS.outfits} outfits at most.`,
					);
				return votesOf(me.within(tx)).set(l.id, {
					outfitIds,
					...(l.title !== undefined ? { title: l.title || null } : {}),
					...(l.byName !== undefined ? { byName: l.byName } : {}),
					...(l.days ? { endsAt: new Date(Date.now() + l.days * DAY) } : {}),
				});
			});
		},
		set,

		async revoke(id: string, revoked: boolean): Promise<VoteLink> {
			return set(id, { revokedAt: revoked ? new Date() : null });
		},

		/** Closed at once; its votes go with it after 30 days. */
		async remove(id: string): Promise<void> {
			await set(id, { removedAt: new Date() });
		},

		async restore(id: string): Promise<VoteLink> {
			return set(id, { removedAt: null });
		},
	};
}

export async function purgeVotes(db: Me["db"], now = new Date()) {
	await db
		.delete(voteLinks)
		.where(lt(voteLinks.removedAt, new Date(now.getTime() - 30 * DAY)));
	// the network of a vote serves one day, against a robot
	await db
		.update(voteVisits)
		.set({ network: null })
		.where(
			and(
				isNotNull(voteVisits.network),
				lt(voteVisits.votedAt, new Date(now.getTime() - DAY)),
			),
		);
}
