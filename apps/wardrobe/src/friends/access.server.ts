// Who may work on whose rack: oneself, and someone of the same copy who asked to be dressed. What the one who dresses
// sees of them is their side, their sizes, their rack and the pictures; never their photos or their measurements.

import { UserError } from "@lifewright/app/server";
import { and, eq, sql } from "drizzle-orm";

import { outfits, pieces, referencePhotos, stylings } from "#/db/schema";
import { FILE_ID } from "#/pictures/files.server";
import { server } from "#/server/app.server";
import type { Me } from "#/server/me";

/** The name to show for someone of this copy. */
export const nameOf = (label: string) => server.subject(label).name ?? label;

export async function dresses(me: Me, owner: string): Promise<boolean> {
	const [row] = await me.db
		.select({ id: stylings.id })
		.from(stylings)
		.where(
			and(
				eq(stylings.owner, owner),
				eq(stylings.stylist, me.owner),
				eq(stylings.status, "accepted"),
			),
		);
	return Boolean(row);
}

/** The person whose rack is worked on: me, or someone I dress. Anyone else is refused, and not told apart from nobody. */
export async function whose(me: Me, forOwner?: string | null): Promise<Me> {
	if (!forOwner || forOwner === me.owner) return me;
	if (!(await dresses(me, forOwner)))
		throw new UserError("not_found", "You do not dress this person.");
	return server.as(forOwner);
}

/**
 * Whose files a picture is read from, for someone who dresses `of`: only a photo of a piece on that rack, or the picture
 * of an outfit they made there. A photo of the person has the same kind of address, and answers as if it did not exist.
 */
export async function mayPicture(
	me: Me,
	of: string,
	id: string,
): Promise<Me | null> {
	if (of === me.owner) return me;
	if (!FILE_ID.test(id) || !(await dresses(me, of))) return null;
	const [own] = await me.db
		.select({ slot: referencePhotos.slot })
		.from(referencePhotos)
		.where(
			and(
				eq(referencePhotos.owner, of),
				sql`${referencePhotos.picture}->>'id' = ${id}`,
			),
		);
	if (own) return null;
	const [piece] = await me.db
		.select({ id: pieces.id })
		.from(pieces)
		.where(
			and(
				eq(pieces.owner, of),
				sql`${pieces.colours} @> ${JSON.stringify([{ photos: [{ id }] }])}::jsonb`,
			),
		)
		.limit(1);
	const [outfit] = piece
		? [piece]
		: await me.db
				.select({ id: outfits.id })
				.from(outfits)
				.where(
					and(
						eq(outfits.owner, of),
						eq(outfits.madeBy, me.owner),
						sql`(${outfits.picture}->>'id' = ${id} or ${outfits.pieces} @> ${JSON.stringify([{ photo: { id } }])}::jsonb)`,
					),
				)
				.limit(1);
	return outfit ? server.as(of) : null;
}
