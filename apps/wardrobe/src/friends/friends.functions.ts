// What the screens of the owner call about friends. The page of a visitor uses /api/s/<token> and nothing here.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { idSchema } from "#/rack/contract";
import { server } from "#/server/app.server";

import { NewSuggestion, NewVoteLink, VoteLinkChange } from "./contract";
import { stylingOf } from "./styling.server";
import { votesOf } from "./votes.server";

const votes = async () => votesOf(await server.as(currentOwner()));
const styling = async () => stylingOf(await server.as(currentOwner()));
const one = z.object({ id: idSchema });

export const getVoteLinks = createServerFn({ method: "GET" }).handler(
	async () => (await votes()).list(),
);

/** Only outfits that have their picture. */
export const createVoteLink = createServerFn({ method: "POST" })
	.validator(NewVoteLink)
	.handler(async ({ data }) => (await votes()).create(data));

export const changeVoteLink = createServerFn({ method: "POST" })
	.validator(VoteLinkChange)
	.handler(async ({ data }) => (await votes()).change(data));

/** Closed at once for everyone, or open again. The votes stay. */
export const revokeVoteLink = createServerFn({ method: "POST" })
	.validator(one.extend({ revoked: z.boolean() }))
	.handler(async ({ data }) => (await votes()).revoke(data.id, data.revoked));

export const removeVoteLink = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await votes()).remove(data.id));

export const restoreVoteLink = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await votes()).restore(data.id));

// ---------- Someone who dresses someone ----------

/** Both ways: who dresses me, whom I dress, what waits for an answer. */
export const getStyling = createServerFn({ method: "GET" }).handler(async () =>
	(await styling()).read(),
);

/** Asks someone of this copy to dress me. */
export const askStylist = createServerFn({ method: "POST" })
	.validator(z.object({ person: idSchema }))
	.handler(async ({ data }) => (await styling()).ask(data.person));

export const answerInvitation = createServerFn({ method: "POST" })
	.validator(z.object({ linkId: idSchema, accept: z.boolean() }))
	.handler(async ({ data }) =>
		(await styling()).answer(data.linkId, data.accept),
	);

/** Either of the two ends it, at once. */
export const endStyling = createServerFn({ method: "POST" })
	.validator(z.object({ linkId: idSchema }))
	.handler(async ({ data }) => (await styling()).end(data.linkId));

/** As their stylist: shows them outfits I made for them, to share with their friends. */
export const suggestOutfits = createServerFn({ method: "POST" })
	.validator(NewSuggestion)
	.handler(async ({ data }) => (await styling()).suggest(data));

/** Accepting makes a link to vote, mine; it comes back with the answer. */
export const answerSuggestion = createServerFn({ method: "POST" })
	.validator(z.object({ id: idSchema, accept: z.boolean() }))
	.handler(async ({ data }) =>
		(await styling()).answerSuggestion(data.id, data.accept),
	);
