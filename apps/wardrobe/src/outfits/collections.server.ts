// The private collections: a name and outfits, in the order they were put in.

import { randomUUID } from "node:crypto";

import { UserError } from "@lifewright/app/server";
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import type { z } from "zod";

import { collections, outfits } from "#/db/schema";
import type { Me } from "#/server/me";

import type { Collection, CollectionChange, NewCollection } from "./contract";
import { OUTFIT_GONE } from "./outfits.server";

const COLLECTION_GONE = "This collection is gone.";
type Row = typeof collections.$inferSelect;

export function collectionsOf(me: Me) {
	const { db } = me;

	/** The outfits of a list that are mine and there; one that was removed comes back with its Undo. */
	async function there(ids: readonly string[]): Promise<Set<string>> {
		if (!ids.length) return new Set();
		const rows = await db
			.select({ id: outfits.id })
			.from(outfits)
			.where(
				and(
					eq(outfits.owner, me.owner),
					inArray(outfits.id, [...ids]),
					isNull(outfits.removedAt),
				),
			);
		return new Set(rows.map((r) => r.id));
	}
	const view = (r: Row, here: Set<string>): Collection => ({
		id: r.id,
		name: r.name,
		createdAt: r.createdAt.toISOString(),
		updatedAt: r.updatedAt.toISOString(),
		outfitIds: r.outfitIds.filter((id) => here.has(id)),
	});
	const mine = (id: string) =>
		and(eq(collections.owner, me.owner), eq(collections.id, id));
	async function mustHave(ids: readonly string[]) {
		const here = await there(ids);
		if (ids.some((id) => !here.has(id)))
			throw new UserError("not_found", OUTFIT_GONE);
		return here;
	}

	return {
		async list(): Promise<Collection[]> {
			const rows = await db
				.select()
				.from(collections)
				.where(
					and(eq(collections.owner, me.owner), isNull(collections.removedAt)),
				)
				.orderBy(desc(collections.updatedAt), collections.id);
			const here = await there(rows.flatMap((r) => r.outfitIds));
			return rows.map((r) => view(r, here));
		},

		async create(c: z.output<typeof NewCollection>): Promise<Collection> {
			const ids = [...new Set(c.outfitIds)];
			const here = await mustHave(ids);
			const [r] = await db
				.insert(collections)
				.values({
					id: randomUUID(),
					owner: me.owner,
					name: c.name,
					outfitIds: ids,
				})
				.returning();
			return view(r as Row, here);
		},

		async change(c: z.output<typeof CollectionChange>): Promise<Collection> {
			await mustHave(c.add ?? []);
			const r = await db.transaction(async (tx) => {
				const [before] = await tx
					.select()
					.from(collections)
					.where(and(mine(c.id), isNull(collections.removedAt)))
					.for("update");
				if (!before) throw new UserError("not_found", COLLECTION_GONE);
				const out = new Set(c.remove);
				const ids = new Set(before.outfitIds.filter((id) => !out.has(id)));
				for (const id of c.add ?? []) ids.add(id);
				const [next] = await tx
					.update(collections)
					.set({
						...(c.name ? { name: c.name } : {}),
						outfitIds: [...ids],
						updatedAt: new Date(),
					})
					.where(mine(c.id))
					.returning();
				return next as Row;
			});
			return view(r, await there(r.outfitIds));
		},

		async remove(id: string): Promise<void> {
			const [r] = await db
				.update(collections)
				.set({ removedAt: new Date() })
				.where(mine(id))
				.returning({ id: collections.id });
			if (!r) throw new UserError("not_found", COLLECTION_GONE);
		},

		async restore(id: string): Promise<Collection> {
			const [r] = await db
				.update(collections)
				.set({ removedAt: null })
				.where(mine(id))
				.returning();
			if (!r) throw new UserError("not_found", COLLECTION_GONE);
			return view(r, await there(r.outfitIds));
		},
	};
}

export async function purgeCollections(db: Me["db"], now = new Date()) {
	await db
		.delete(collections)
		.where(
			lt(collections.removedAt, new Date(now.getTime() - 30 * 86_400_000)),
		);
}
