// What the screens call about the stylist. An answer is followed at `stylistEventsPath(run.id)`.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { idSchema } from "#/rack/contract";
import { server } from "#/server/app.server";

import {
	noteText,
	SendMessage,
	TryLook,
	TrySeries,
	VoteSeries,
} from "./contract";
import { stylistOf } from "./stylist.server";

const mine = async () => stylistOf(await server.as(currentOwner()));
const one = z.object({ id: idSchema });

export const getStylist = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).home(),
);

/** null: not theirs, or removed. */
export const getThread = createServerFn({ method: "GET" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).thread(data.id));

/** Starts the answer at once and gives the thread with its run. */
export const sendToStylist = createServerFn({ method: "POST" })
	.validator(SendMessage)
	.handler(async ({ data }) => (await mine()).send(data));

/** What was written stays. */
export const stopStylist = createServerFn({ method: "POST" })
	.validator(z.object({ runId: idSchema }))
	.handler(async ({ data }) => (await mine()).stop(data.runId));

export const removeConversation = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).remove(data.id));

export const restoreConversation = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).restore(data.id));

/** "Try it on": the outfit of a look, with its picture. */
export const tryLook = createServerFn({ method: "POST" })
	.validator(TryLook)
	.handler(async ({ data }) => (await mine()).tryLook(data));

/** The look kept as an outfit laid flat. It costs nothing. */
export const keepLook = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).keepLook(data.id));

export const trySeries = createServerFn({ method: "POST" })
	.validator(TrySeries)
	.handler(async ({ data }) => (await mine()).trySeries(data));

/** "Send my votes": becomes the person's message and starts an answer. Hearts first, the podium among them. */
export const voteSeries = createServerFn({ method: "POST" })
	.validator(VoteSeries)
	.handler(async ({ data }) => (await mine()).voteSeries(data));

/** Thumbs on an answer, for the next ones. null takes it back. */
export const rateAnswer = createServerFn({ method: "POST" })
	.validator(one.extend({ rating: z.enum(["up", "down"]).nullable() }))
	.handler(async ({ data }) => (await mine()).rate(data.id, data.rating));

/** What the stylist knows of their taste: the assistant reads and writes the same notes. */
export const getNotes = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).notes(),
);

export const addNote = createServerFn({ method: "POST" })
	.validator(z.object({ text: noteText }))
	.handler(async ({ data }) => (await mine()).addNote(data.text));

export const removeNote = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).removeNote(data.id));

export const restoreNote = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).restoreNote(data.id));
