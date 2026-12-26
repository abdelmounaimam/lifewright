// What the screens call. One line per action: who is asking comes from the session, the arguments are
// checked, the work is in log.server.ts. Reads are GET, writes are POST.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { server } from "#/server/app.server";

import { goalSchema, newEntrySchema } from "./contract";
import { logOf } from "./log.server";

const myLog = async () => logOf(await server.as(currentOwner()));
const idSchema = z.object({ id: z.string() });

export const getLog = createServerFn({ method: "GET" }).handler(async () =>
	(await myLog()).read(),
);

export const addEntry = createServerFn({ method: "POST" })
	.validator(newEntrySchema)
	.handler(async ({ data }) => (await myLog()).add(data));

export const removeEntry = createServerFn({ method: "POST" })
	.validator(idSchema)
	.handler(async ({ data }) => (await myLog()).remove(data.id));

export const restoreEntry = createServerFn({ method: "POST" })
	.validator(idSchema)
	.handler(async ({ data }) => (await myLog()).restore(data.id));

export const setGoal = createServerFn({ method: "POST" })
	.validator(z.object({ goal: goalSchema }))
	.handler(async ({ data }) => (await myLog()).setGoal(data.goal));
