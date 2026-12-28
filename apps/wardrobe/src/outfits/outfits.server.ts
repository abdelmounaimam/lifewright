// Outfits: kept flat for nothing, or with a picture of the person wearing them, asked for at a price they agreed to.
// Everything a picture must respect is checked here, for the screens, for the assistant and for the stylist alike.

import { createHash, randomUUID } from "node:crypto";

import { UserError } from "@lifewright/app/server";
import { and, desc, eq, inArray, isNull, lt, ne } from "drizzle-orm";
import type { z } from "zod";

import { outfits, type pieces as piecesTable } from "#/db/schema";
import { picturesAreOn } from "#/env.server";
import { dresses, nameOf, whose } from "#/friends/access.server";
import { isMore, usd } from "#/pictures/contract";
import { FAILURE_TEXT } from "#/pictures/failures";
import { inputOf } from "#/pictures/generation.server";
import { changePrice, moneyOf, NO_KEY, priceOf } from "#/pictures/money.server";
import {
	OUT_OF_THE_QUEUE,
	places,
	startWaiting,
} from "#/pictures/queue.server";
import { refusal } from "#/pictures/refuse";
import { profileOf } from "#/profile/profile.server";
import { SLOT_IDS, SLOTS, type SlotId } from "#/rack/contract";
import { photoIn, rackOf } from "#/rack/rack.server";
import type { Me } from "#/server/me";

import {
	type CreateOutfit,
	type Hotspot,
	isBeingMade,
	type KeepOutfit,
	type MakePicture,
	missingLabel,
	missingSlots,
	type NewTake,
	type Outfit,
	type OutfitPiece,
	type Slots,
} from "./contract";

type Row = typeof outfits.$inferSelect;
type Made = Omit<OutfitPiece, "here">;

export const OUTFIT_GONE = "This outfit is not there any more.";

/** What makes two requests the same one. */
const keyOf = (o: Partial<Row>) =>
	createHash("sha256")
		.update(
			JSON.stringify([
				o.owner,
				SLOT_IDS.map((s) => [
					o.slots?.[s] ?? null,
					o.slots?.colours[s] ?? null,
				]),
				o.slots?.outerOpen,
				o.note,
				o.setting,
				o.angle,
				o.quality,
				o.parentId ?? null,
				o.changedSlot ?? null,
			]),
		)
		.digest("hex");

export function outfitsOf(me: Me) {
	const { db } = me;

	async function views(rows: readonly Row[]): Promise<Outfit[]> {
		if (!rows.length) return [];
		const place = rows.some((r) => r.status === "queued")
			? await places(db)
			: new Map<string, number>();
		const now = new Map<string, typeof piecesTable.$inferSelect>();
		for (const owner of new Set(rows.map((r) => r.owner))) {
			const ids = rows
				.filter((r) => r.owner === owner)
				.flatMap((r) => r.pieces.map((p) => p.pieceId));
			for (const p of await rackOf(me).rows(owner, [...new Set(ids)]))
				now.set(p.id, p);
		}
		return rows.map((r) => {
			const mine = r.owner === me.owner;
			return {
				id: r.id,
				createdAt: r.createdAt.toISOString(),
				status: r.status,
				slots: r.slots,
				pieces: r.pieces.map((p) => {
					const row = now.get(p.pieceId);
					const theirs =
						!mine && p.owned && row?.addedBy !== me.owner
							? { price: null, url: null }
							: {};
					return { ...p, ...theirs, here: Boolean(row && !row.removedAt) };
				}),
				note: r.note,
				setting: r.setting,
				angle: r.angle,
				quality: r.quality,
				parentId: r.parentId,
				changedSlot: r.changedSlot,
				picture: r.picture,
				hotspots: r.hotspots,
				approved: r.approved,
				liked: r.liked,
				// how the picture was drawn says which photos there are: theirs to know
				mode: mine ? r.mode : null,
				place: place.get(r.id) ?? null,
				startedAt: r.startedAt?.toISOString() ?? null,
				failure: failureOfRow(r),
				expectedUsd: r.madeBy === me.owner ? r.expectedUsd : null,
				costUsd: r.madeBy === me.owner ? r.costUsd : 0,
				styledBy: r.madeBy === r.owner ? null : nameOf(r.madeBy),
				styledFor: mine ? null : { id: r.owner, name: nameOf(r.owner) },
				mayRemove: mine || !r.approved,
				conversationId: r.madeBy === me.owner ? r.conversationId : null,
			};
		});
	}
	/** Why there is no picture; whoever pays hears what it cost all the same. */
	function failureOfRow(r: Row): Outfit["failure"] {
		if (!r.failure) return null;
		const { title, message } = FAILURE_TEXT[r.failure];
		const billed =
			r.madeBy === me.owner &&
			r.costUsd >= 0.001 &&
			!["cut", "uncertain"].includes(r.failure);
		return {
			kind: r.failure,
			title,
			message: billed
				? `${message} The service billed ${usd(r.costUsd)} for this outfit so far.`
				: message,
		};
	}
	const view = async (r: Row) => (await views([r]))[0] as Outfit;

	/** One of mine, or one I made for someone I still dress. */
	async function row(id: string, { gone = false } = {}): Promise<Row> {
		const [r] = await db.select().from(outfits).where(eq(outfits.id, id));
		const seen =
			r &&
			Boolean(r.removedAt) === gone &&
			(r.owner === me.owner ||
				(r.madeBy === me.owner && (await dresses(me, r.owner))));
		if (!r || !seen) throw new UserError("not_found", OUTFIT_GONE);
		return r;
	}
	/** What only its owner decides: approve, like, share. */
	async function own(id: string): Promise<Row> {
		const r = await row(id);
		if (r.owner !== me.owner) throw new UserError("not_found", OUTFIT_GONE);
		return r;
	}
	async function set(id: string, change: Partial<Row>): Promise<Outfit> {
		const [r] = await db
			.update(outfits)
			.set(change)
			.where(eq(outfits.id, id))
			.returning();
		return view(r as Row);
	}

	/** The pieces of an outfit as they are now, each in a place it fits. Refuses what is missing or misplaced. */
	async function dress(owner: Me, slots: Slots): Promise<Made[]> {
		const ids = SLOT_IDS.flatMap((s) => slots[s] ?? []);
		const rows = (await rackOf(owner).rows(owner.owner, ids)).filter(
			(r) => !r.removedAt,
		);
		const byId = new Map(rows.map((r) => [r.id, r]));
		if (ids.some((id) => !byId.has(id)))
			throw new UserError(
				"not_found",
				"A piece of this outfit is not on the rack any more.",
			);
		const missing = missingSlots(slots, (id) => byId.get(id)?.category);
		if (missing.length)
			throw new UserError(
				"invalid",
				`An outfit also needs ${missing.map(missingLabel).join(" and ")}.`,
			);
		return SLOT_IDS.flatMap((slot): Made[] => {
			const r = byId.get(slots[slot] ?? "");
			if (!r) return [];
			if (!(SLOTS[slot].categories as readonly string[]).includes(r.category))
				throw new UserError(
					"invalid",
					`${r.name} does not go under ${SLOTS[slot].label.toLowerCase()}.`,
				);
			const c = photoIn(r, slots.colours[slot]);
			return [
				{
					slot,
					pieceId: r.id,
					category: r.category,
					brand: r.brand,
					name: r.name,
					colour: { code: c.code, name: c.name, hex: c.hex },
					price: c.price,
					currency: r.currency,
					url: c.url,
					photo: c.photo,
					ownPhoto: c.ownPhotos,
					owned: r.owned,
				},
			];
		});
	}

	/** Everything that stands before a picture, the key and the price included. Nothing was sent anywhere yet. */
	async function mayDraw(
		owner: Me,
		o: Parameters<typeof inputOf>[1],
		price: number | null,
		agreed: number,
	): Promise<number> {
		if (!picturesAreOn()) throw new UserError("conflict", NO_KEY);
		if (price === null)
			throw new UserError(
				"invalid",
				"Changing one piece in a picture needs a Google key.",
			);
		const { adultDay } = await profileOf(owner).read();
		if (!adultDay) {
			if (owner.owner !== me.owner)
				throw new UserError(
					"conflict",
					`${nameOf(owner.owner)} has not said yet that they are 18 or over, and that their photos are theirs.`,
				);
			await profileOf(owner).mustBeAdult();
		}
		// said here so that nobody waits for a refusal; `makePicture` asks again, on what is sent
		const against = refusal(await inputOf(owner, o));
		if (against)
			throw new UserError(
				"invalid",
				against.private && owner.owner !== me.owner
					? `What ${nameOf(owner.owner)} wrote about themselves stops this picture: only they can read it, and change it.`
					: against.say,
			);
		if (isMore(price, agreed))
			throw new UserError(
				"conflict",
				`This picture costs about ${usd(price)}, more than the ${usd(agreed)} that was agreed.`,
			);
		return price;
	}

	/**
	 * Puts one picture in the queue, once: the same request while the first one waits finds it. `into`: an outfit that is
	 * there already and has no picture.
	 */
	async function ask(
		o: Pick<
			Row,
			"owner" | "slots" | "pieces" | "note" | "setting" | "angle" | "quality"
		> &
			Partial<Row>,
		price: number,
		into?: string,
	): Promise<Outfit> {
		const requestKey = keyOf(o);
		const r = await db.transaction(async (tx) => {
			const on = me.within(tx);
			// from here on, one request at a time for this person: the second tap sees what the first one wrote
			await moneyOf(on).lock();
			const [same] = await tx
				.select()
				.from(outfits)
				.where(
					and(
						eq(outfits.madeBy, me.owner),
						eq(outfits.requestKey, requestKey),
						inArray(outfits.status, ["queued", "running"]),
					),
				);
			if (same?.removedAt) {
				if (same.owner !== me.owner && same.removedBy !== me.owner)
					throw new UserError(
						"conflict",
						`${nameOf(same.owner)} removed this outfit while it was being made.`,
					);
				await tx
					.update(outfits)
					.set({ removedAt: null, removedBy: null })
					.where(eq(outfits.id, same.id));
			}
			if (same) return same;
			if (into) {
				const [now] = await tx
					.select()
					.from(outfits)
					.where(eq(outfits.id, into));
				if (now && (isBeingMade(now) || now.picture)) return now;
			}
			await moneyOf(on).hasRoom(price);
			const next = {
				...o,
				madeBy: me.owner,
				status: "queued" as const,
				requestKey,
				queuedAt: new Date(),
				startedAt: null,
				failure: null,
				expectedUsd: price,
			};
			const [written] = into
				? await tx
						.update(outfits)
						.set(next)
						.where(eq(outfits.id, into))
						.returning()
				: await tx
						.insert(outfits)
						.values({ id: randomUUID(), hotspots: [], ...next })
						.returning();
			return written as Row;
		});
		void startWaiting();
		return view(r);
	}

	return {
		row,
		views,

		async list(): Promise<Outfit[]> {
			return views(
				await db
					.select()
					.from(outfits)
					.where(and(eq(outfits.owner, me.owner), isNull(outfits.removedAt)))
					.orderBy(desc(outfits.createdAt), outfits.id),
			);
		},

		/** What I made for the people I dress. */
		async madeForOthers(people: readonly string[]): Promise<Outfit[]> {
			if (!people.length) return [];
			return views(
				await db
					.select()
					.from(outfits)
					.where(
						and(
							eq(outfits.madeBy, me.owner),
							ne(outfits.owner, me.owner),
							inArray(outfits.owner, [...people]),
							isNull(outfits.removedAt),
						),
					)
					.orderBy(desc(outfits.createdAt), outfits.id),
			);
		},

		async one(id: string): Promise<Outfit | null> {
			try {
				return await view(await row(id));
			} catch (err) {
				if (err instanceof UserError) return null;
				throw err;
			}
		},

		/** Kept as it is laid out, for nothing. */
		async keep(
			o: z.output<typeof KeepOutfit>,
			conversationId: string | null = null,
		): Promise<Outfit> {
			const owner = await whose(me, o.forOwner);
			const pieces = await dress(owner, o.slots);
			const values = {
				id: randomUUID(),
				owner: owner.owner,
				madeBy: me.owner,
				status: "flat" as const,
				slots: o.slots,
				pieces,
				note: o.note,
				setting: o.setting,
				angle: "front" as const,
				quality: "medium" as const,
				hotspots: [],
				conversationId,
			};
			const [r] = await db
				.insert(outfits)
				.values({ ...values, requestKey: keyOf(values) })
				.returning();
			return view(r as Row);
		},

		async create(
			o: z.output<typeof CreateOutfit>,
			conversationId: string | null = null,
		): Promise<Outfit> {
			const owner = await whose(me, o.forOwner);
			const pieces = await dress(owner, o.slots);
			const next = {
				owner: owner.owner,
				slots: o.slots,
				pieces,
				note: o.note,
				setting: o.setting,
				angle: "front" as const,
				usesParent: false,
				quality: o.quality,
				conversationId,
			};
			return ask(
				next,
				await mayDraw(owner, next, priceOf(o.quality), o.agreedUsd),
			);
		},

		/** The picture of an outfit kept flat, or one more try after a failure. */
		async makePicture(o: z.output<typeof MakePicture>): Promise<Outfit> {
			const r = await row(o.id);
			if (isBeingMade(r) || r.picture) return view(r);
			const quality = o.quality ?? r.quality;
			const price = await mayDraw(
				await whose(me, r.owner),
				r,
				r.changedSlot ? changePrice() : priceOf(quality),
				o.agreedUsd,
			);
			const { id: _, removedAt: __, ...same } = r;
			return ask({ ...same, quality }, price, r.id);
		},

		/** From an outfit that has its picture: another side, once more, or with one piece changed. */
		async newTake(o: z.output<typeof NewTake>): Promise<Outfit> {
			const from = await row(o.id);
			if (!from.picture)
				throw new UserError("conflict", "This outfit has no picture yet.");
			const owner = await whose(me, from.owner);
			const next = {
				owner: from.owner,
				slots: from.slots,
				pieces: from.pieces,
				note: from.note,
				setting: from.setting,
				angle: from.angle,
				quality: from.quality,
				parentId: from.id,
				usesParent: false,
				changedSlot: null as SlotId | null,
				conversationId: from.conversationId,
			};
			let price: number | null;
			if (o.kind === "change") {
				next.slots = {
					...from.slots,
					[o.slot]: o.pieceId,
					colours: { ...from.slots.colours, [o.slot]: o.colour },
				};
				const made = await dress(owner, next.slots);
				// the other pieces are the ones of the picture, as they were
				next.pieces = made.map(
					(p) =>
						(p.slot !== o.slot && from.pieces.find((x) => x.slot === p.slot)) ||
						p,
				);
				next.changedSlot = o.slot;
				next.usesParent = true;
				next.quality = "medium";
				price = changePrice();
			} else {
				next.quality = o.quality ?? from.quality;
				if (o.kind === "angle") {
					if (o.angle === from.angle)
						throw new UserError(
							"invalid",
							"This picture is already that view.",
						);
					next.angle = o.angle;
					next.usesParent = true;
				} else if (o.note !== undefined) next.note = o.note;
				price = priceOf(next.quality);
			}
			return ask(next, await mayDraw(owner, next, price, o.agreedUsd));
		},

		/** Out of the queue, flat again. One that started cannot be stopped: it is paid already. */
		async cancel(id: string): Promise<Outfit> {
			await row(id);
			const [r] = await db
				.update(outfits)
				.set(OUT_OF_THE_QUEUE)
				.where(and(eq(outfits.id, id), eq(outfits.status, "queued")))
				.returning();
			if (!r)
				throw new UserError(
					"conflict",
					"This picture is being made: it cannot be stopped any more.",
				);
			return view(r);
		},

		async like(id: string, liked: boolean): Promise<Outfit> {
			await own(id);
			return set(id, { liked });
		},

		async approve(id: string, approved: boolean): Promise<Outfit> {
			await own(id);
			return set(id, { approved });
		},

		async setHotspots(
			id: string,
			hotspots: readonly Hotspot[],
		): Promise<Outfit> {
			const r = await row(id);
			const known = new Set(r.pieces.map((p) => p.pieceId));
			return set(id, {
				hotspots: hotspots.filter((h) => known.has(h.pieceId)),
			});
		},

		async remove(id: string): Promise<void> {
			const r = await row(id);
			if (r.owner !== me.owner && r.approved)
				throw new UserError(
					"conflict",
					`${nameOf(r.owner)} approved this outfit: only they remove it.`,
				);
			if (r.status === "queued") await this.cancel(id).catch(() => {});
			await set(id, { removedAt: new Date(), removedBy: me.owner });
		},

		async restore(id: string): Promise<Outfit> {
			const r = await row(id, { gone: true });
			if (r.owner !== me.owner && r.removedBy !== me.owner)
				throw new UserError("not_found", OUTFIT_GONE);
			return set(id, { removedAt: null, removedBy: null });
		},
	};
}

export async function purgeOutfits(db: Me["db"], now = new Date()) {
	await db
		.delete(outfits)
		.where(lt(outfits.removedAt, new Date(now.getTime() - 30 * 86_400_000)));
}
