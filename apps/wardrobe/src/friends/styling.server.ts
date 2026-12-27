// Someone of the same copy who dresses someone else. The one who is dressed asks, the other says yes, and either of
// the two ends it. What the stylist sees is decided by access.server.ts.

import { randomUUID } from "node:crypto";

import { UserError } from "@lifewright/app/server";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";

import { outfits, stylings, suggestions } from "#/db/schema";
import { outfitsOf } from "#/outfits/outfits.server";
import { OUT_OF_THE_QUEUE } from "#/pictures/queue.server";
import { profileOf } from "#/profile/profile.server";
import { server } from "#/server/app.server";
import type { Me } from "#/server/me";

import { dresses, nameOf } from "./access.server";
import {
	type DressedPerson,
	type NewSuggestion,
	type Person,
	type Styling,
	type Suggestion,
	VOTE_LIMITS,
	type VoteLink,
} from "./contract";
import { votesOf } from "./votes.server";

const person = (id: string): Person => ({ id, name: nameOf(id) });
const others = (me: Me) =>
	server.access.labelList().filter((label) => label !== me.owner);
const LIVE = ["waiting", "accepted"] as const;

export function stylingOf(me: Me) {
	const { db } = me;

	async function suggestionViews(
		rows: readonly (typeof suggestions.$inferSelect)[],
	): Promise<Suggestion[]> {
		const ids = [...new Set(rows.flatMap((r) => r.outfitIds))];
		const found = ids.length
			? await db
					.select()
					.from(outfits)
					.where(and(inArray(outfits.id, ids), isNull(outfits.removedAt)))
			: [];
		const byId = new Map(
			(await outfitsOf(me).views(found)).map((o) => [o.id, o]),
		);
		return rows.map((r) => ({
			id: r.id,
			person: person(r.owner === me.owner ? r.stylist : r.owner),
			title: r.title,
			outfits: r.outfitIds.flatMap((id) => byId.get(id) ?? []),
			status: r.status,
			createdAt: r.createdAt.toISOString(),
		}));
	}

	return {
		async read(): Promise<Styling> {
			const here = new Set(others(me));
			const links = (
				await db
					.select()
					.from(stylings)
					.where(
						and(
							or(eq(stylings.owner, me.owner), eq(stylings.stylist, me.owner)),
							inArray(stylings.status, [...LIVE]),
						),
					)
					.orderBy(desc(stylings.createdAt))
			).filter((l) => here.has(l.owner === me.owner ? l.stylist : l.owner));
			const asked = links.filter((l) => l.owner === me.owner);
			const askedMe = links.filter((l) => l.stylist === me.owner);
			const invitation = (l: (typeof links)[number], other: string) => ({
				...person(other),
				linkId: l.id,
				createdAt: l.createdAt.toISOString(),
			});
			const dressing = await Promise.all(
				askedMe
					.filter((l) => l.status === "accepted")
					.map(async (l): Promise<DressedPerson> => {
						const them = profileOf(await server.as(l.owner));
						return {
							...person(l.owner),
							linkId: l.id,
							side: (await them.choices()).side,
							sizes: (await them.read()).sizes,
						};
					}),
			);
			const said = await db
				.select()
				.from(suggestions)
				.where(
					or(
						eq(suggestions.owner, me.owner),
						eq(suggestions.stylist, me.owner),
					),
				)
				.orderBy(desc(suggestions.createdAt));
			const myStylists = asked
				.filter((l) => l.status === "accepted")
				.map((l) => l.stylist);
			const myPeople = dressing.map((p) => p.id);
			return {
				people: others(me).map(person),
				stylists: asked
					.filter((l) => l.status === "accepted")
					.map((l) => ({
						...person(l.stylist),
						linkId: l.id,
						since: (l.answeredAt ?? l.createdAt).toISOString(),
					})),
				dressing,
				received: askedMe
					.filter((l) => l.status === "waiting")
					.map((l) => invitation(l, l.owner)),
				sent: asked
					.filter((l) => l.status === "waiting")
					.map((l) => invitation(l, l.stylist)),
				suggestions: await suggestionViews(
					said.filter(
						(s) =>
							s.owner === me.owner &&
							s.status === "waiting" &&
							myStylists.includes(s.stylist),
					),
				),
				suggested: await suggestionViews(
					said.filter(
						(s) => s.stylist === me.owner && myPeople.includes(s.owner),
					),
				),
				outfits: await outfitsOf(me).madeForOthers(myPeople),
			};
		},

		/** Asked twice, it is one question. */
		async ask(other: string): Promise<void> {
			if (!others(me).includes(other))
				throw new UserError("not_found", "Nobody of this name uses this app.");
			await db.transaction(async (tx) => {
				await tx.execute(lockPair(me.owner, other));
				const [live] = await tx
					.select({ id: stylings.id })
					.from(stylings)
					.where(
						and(
							eq(stylings.owner, me.owner),
							eq(stylings.stylist, other),
							inArray(stylings.status, [...LIVE]),
						),
					);
				if (!live)
					await tx.insert(stylings).values({
						id: randomUUID(),
						owner: me.owner,
						stylist: other,
						status: "waiting",
					});
			});
		},

		/** Only the one who was asked answers. */
		async answer(linkId: string, accept: boolean): Promise<void> {
			const done = await db
				.update(stylings)
				.set({
					status: accept ? "accepted" : "declined",
					answeredAt: new Date(),
				})
				.where(
					and(
						eq(stylings.id, linkId),
						eq(stylings.stylist, me.owner),
						eq(stylings.status, "waiting"),
					),
				)
				.returning({ id: stylings.id });
			if (!done.length)
				throw new UserError(
					"not_found",
					"This question is not there any more.",
				);
		},

		/** The pictures that still wait for this pair are not made: their price is given back. */
		async end(linkId: string): Promise<void> {
			await db.transaction(async (tx) => {
				const [pair] = await tx
					.update(stylings)
					.set({ status: "ended", answeredAt: new Date() })
					.where(
						and(
							eq(stylings.id, linkId),
							or(eq(stylings.owner, me.owner), eq(stylings.stylist, me.owner)),
							inArray(stylings.status, [...LIVE]),
						),
					)
					.returning();
				if (pair)
					await tx
						.update(outfits)
						.set(OUT_OF_THE_QUEUE)
						.where(
							and(
								eq(outfits.owner, pair.owner),
								eq(outfits.madeBy, pair.stylist),
								eq(outfits.status, "queued"),
							),
						);
			});
		},

		async suggest(s: z.output<typeof NewSuggestion>): Promise<void> {
			if (!(await dresses(me, s.forOwner)))
				throw new UserError("not_found", "You do not dress this person.");
			const ids = [...new Set(s.outfitIds)];
			const made = await db
				.select({ id: outfits.id })
				.from(outfits)
				.where(
					and(
						inArray(outfits.id, ids),
						eq(outfits.owner, s.forOwner),
						eq(outfits.madeBy, me.owner),
						eq(outfits.status, "done"),
						isNull(outfits.removedAt),
					),
				);
			if (made.length !== ids.length)
				throw new UserError(
					"invalid",
					"Only outfits you made for them, with their picture.",
				);
			await db.insert(suggestions).values({
				id: randomUUID(),
				owner: s.forOwner,
				stylist: me.owner,
				title: s.title,
				outfitIds: ids,
				status: "waiting",
			});
		},

		async answerSuggestion(
			id: string,
			accept: boolean,
		): Promise<{ link: VoteLink | null }> {
			return db.transaction(async (tx) => {
				const [s] = await tx
					.update(suggestions)
					.set({ status: accept ? "accepted" : "declined" })
					.where(
						and(
							eq(suggestions.id, id),
							eq(suggestions.owner, me.owner),
							eq(suggestions.status, "waiting"),
						),
					)
					.returning();
				if (!s)
					throw new UserError(
						"not_found",
						"This suggestion is not there any more.",
					);
				if (!accept) return { link: null };
				return {
					link: await votesOf(me.within(tx)).create({
						outfitIds: s.outfitIds,
						title: s.title,
						byName: "",
						days: VOTE_LIMITS.days,
					}),
				};
			});
		},
	};
}

const lockPair = (owner: string, stylist: string) =>
	sql`select pg_advisory_xact_lock(hashtext('wardrobe styling'), hashtext(${`${owner} ${stylist}`}))`;
