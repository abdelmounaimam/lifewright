// What the screens call about the rack. Who is asking comes from the session, never from an argument: `forOwner` names
// someone they dress, and the service checks that they do.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { server } from "#/server/app.server";

import {
	idSchema,
	KeepDraft,
	PieceChange,
	PieceFields,
	WebAddress,
} from "./contract";
import { rackOf } from "./rack.server";

const mine = async () => rackOf(await server.as(currentOwner()));
const whose = z.object({ forOwner: idSchema.optional() }).default({});
const some = z.object({ ids: z.array(idSchema).min(1).max(200) });

/** The whole rack: a few pieces, chosen. The filters run in the browser (search.ts). */
export const getRack = createServerFn({ method: "GET" })
	.validator(whose)
	.handler(async ({ data }) => (await mine()).read(data.forOwner));

/** One piece, put away or not; null: not theirs, or removed. */
export const getPiece = createServerFn({ method: "GET" })
	.validator(z.object({ id: idSchema, forOwner: idSchema.optional() }))
	.handler(async ({ data }) => (await mine()).piece(data.id, data.forOwner));

/** Reads one page, once. A refusal comes back as a draft with its `problem`, not as an error. */
export const draftFromLink = createServerFn({ method: "POST" })
	.validator(z.object({ url: WebAddress }))
	.handler(async ({ data }) => (await mine()).draftFromLink(data.url));

/** A draft being corrected, after a reload; null once kept or gone. */
export const getDraft = createServerFn({ method: "GET" })
	.validator(z.object({ id: idSchema }))
	.handler(async ({ data }) => (await mine()).draft(data.id));

export const keepDraft = createServerFn({ method: "POST" })
	.validator(KeepDraft)
	.handler(async ({ data }) => (await mine()).keepDraft(data));

export const dropDraft = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema }))
	.handler(async ({ data }) => (await mine()).dropDraft(data.id));

/** A piece typed by hand, with no link and no picture. */
export const addPiece = createServerFn({ method: "POST" })
	.validator(z.object({ piece: PieceFields, forOwner: idSchema.optional() }))
	.handler(async ({ data }) =>
		(await mine()).add(data.piece, "typed", data.forOwner),
	);

/** Undo: `changePiece` with the fields as they were. */
export const changePiece = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema, change: PieceChange }))
	.handler(async ({ data }) => (await mine()).change(data.id, data.change));

/** Reads the page of a piece again, when they ask: price and sizes. Gives what changed, or the problem. */
export const readPieceAgain = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema }))
	.handler(async ({ data }) => (await mine()).readAgain(data.id));

/** Put away, or back on the rack: one piece, several, or a whole group. */
export const putAway = createServerFn({ method: "POST" })
	.validator(some.extend({ away: z.boolean() }))
	.handler(async ({ data }) => (await mine()).putAway(data.ids, data.away));

export const removePiece = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema }))
	.handler(async ({ data }) => (await mine()).remove(data.id));

export const restorePiece = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema }))
	.handler(async ({ data }) => (await mine()).restore(data.id));

/** Puts a copy of one of my pieces on the rack of someone I dress. */
export const givePiece = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema, to: idSchema }))
	.handler(async ({ data }) => (await mine()).give(data.id, data.to));
