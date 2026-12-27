// The list to buy: each piece and colour of the approved outfits once, without what they own, against the budget they
// gave. What was bought keeps its day and what it cost, even when its outfit is not approved any more.

import { UserError } from "@lifewright/app/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { z } from "zod";

import { outfits, purchases } from "#/db/schema";
import { profileOf } from "#/profile/profile.server";
import { photoIn, rackOf } from "#/rack/rack.server";
import type { Me } from "#/server/me";

import type { Bought, ListLine, ShoppingList } from "./contract";

const round = (n: number) => Math.round(n * 100) / 100;

export function listOf(me: Me) {
	const { db } = me;

	async function read(): Promise<ShoppingList> {
		const approved = await db
			.select({ id: outfits.id, pieces: outfits.pieces })
			.from(outfits)
			.where(
				and(
					eq(outfits.owner, me.owner),
					eq(outfits.approved, true),
					isNull(outfits.removedAt),
				),
			)
			.orderBy(asc(outfits.createdAt), outfits.id);
		const bought = await db
			.select()
			.from(purchases)
			.where(eq(purchases.owner, me.owner));

		const wanted = new Map<
			string,
			{ pieceId: string; colour: string; outfitIds: string[] }
		>();
		const key = (pieceId: string, colour: string) =>
			`${pieceId}\u0000${colour}`;
		for (const o of approved)
			for (const p of o.pieces) {
				const k = key(p.pieceId, p.colour.code);
				const known = wanted.get(k);
				if (known) known.outfitIds.push(o.id);
				else
					wanted.set(k, {
						pieceId: p.pieceId,
						colour: p.colour.code,
						outfitIds: [o.id],
					});
			}
		for (const b of bought)
			if (!wanted.has(key(b.pieceId, b.colour)))
				wanted.set(key(b.pieceId, b.colour), { ...b, outfitIds: [] });

		const rows = new Map(
			(
				await rackOf(me).rows(me.owner, [
					...new Set([...wanted.values()].map((w) => w.pieceId)),
				])
			).map((r) => [r.id, r]),
		);
		const lines = [...wanted.values()].flatMap((w): ListLine[] => {
			const r = rows.get(w.pieceId);
			const paid = bought.find(
				(b) => b.pieceId === w.pieceId && b.colour === w.colour,
			);
			// taken off the rack, it is not wanted any more
			if (!r || (!paid && (r.owned || r.removedAt))) return [];
			const c = photoIn(r, w.colour);
			return [
				{
					pieceId: r.id,
					colour: { code: w.colour, name: c.name, hex: c.hex },
					brand: r.brand,
					name: r.name,
					category: r.category,
					price: paid?.price ?? c.price,
					currency: paid?.currency ?? r.currency,
					readDay: r.readDay,
					url: c.url,
					photo: c.photo,
					outfitIds: w.outfitIds,
					boughtDay: paid?.day ?? null,
				},
			];
		});
		lines.sort((a, b) =>
			a.boughtDay || b.boughtDay
				? (a.boughtDay ?? "").localeCompare(b.boughtDay ?? "")
				: 0,
		);

		const { budget, budgetBy } = await profileOf(me).choices();
		const sums = new Map<string, { toBuy: number; bought: number }>();
		for (const l of lines) {
			const s = sums.get(l.currency) ?? { toBuy: 0, bought: 0 };
			s[l.boughtDay ? "bought" : "toBuy"] += l.price ?? 0;
			sums.set(l.currency, s);
		}
		const home = me.subject.currency;
		return {
			lines,
			approvedOutfits: approved.length,
			budget: budget ? { amount: budget, by: budgetBy, currency: home } : null,
			toBuy: round(sums.get(home)?.toBuy ?? 0),
			bought: round(sums.get(home)?.bought ?? 0),
			others: [...sums]
				.filter(([currency, s]) => currency !== home && s.toBuy + s.bought > 0)
				.map(([currency, s]) => ({
					currency,
					toBuy: round(s.toBuy),
					bought: round(s.bought),
				})),
			unpriced: lines.filter((l) => l.price === null).length,
		};
	}

	return {
		read,
		async setBought(b: z.output<typeof Bought>): Promise<ShoppingList> {
			const at = and(
				eq(purchases.owner, me.owner),
				eq(purchases.pieceId, b.pieceId),
				eq(purchases.colour, b.colour),
			);
			if (b.day === null) {
				await db.delete(purchases).where(at);
				return read();
			}
			if (b.day > me.today)
				throw new UserError("invalid", "This day has not come yet.");
			const [r] = await rackOf(me).rows(me.owner, [b.pieceId]);
			if (!r)
				throw new UserError("not_found", "This piece is not on your list.");
			const next = {
				day: b.day,
				price: b.price === undefined ? photoIn(r, b.colour).price : b.price,
				currency: r.currency,
			};
			await db
				.insert(purchases)
				.values({
					owner: me.owner,
					pieceId: b.pieceId,
					colour: b.colour,
					...next,
				})
				.onConflictDoUpdate({
					target: [purchases.owner, purchases.pieceId, purchases.colour],
					set: next,
				});
			return read();
		},
	};
}
