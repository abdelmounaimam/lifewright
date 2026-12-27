// What the screens call about outfits, their pictures, the collections and the list to buy. Everything that makes a
// picture takes `agreedUsd`, the price that was on the button.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { moneyOf } from "#/pictures/money.server";
import { idSchema } from "#/rack/contract";
import { server } from "#/server/app.server";

import { collectionsOf } from "./collections.server";
import {
	Bought,
	CollectionChange,
	CreateOutfit,
	Hotspot,
	KeepOutfit,
	MakePicture,
	NewCollection,
	NewTake,
} from "./contract";
import { listOf } from "./list.server";
import { outfitsOf } from "./outfits.server";

const me = () => server.as(currentOwner());
const mine = async () => outfitsOf(await me());
const one = z.object({ id: idSchema });

/** What a picture costs, what was spent this month, what is left. */
export const getMoney = createServerFn({ method: "GET" }).handler(async () =>
	moneyOf(await me()).read(),
);

/** All of them, newest first: flat, on their way, done, failed. Live: a picture that is ready changes the list. */
export const getOutfits = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).list(),
);

/** One of mine, or one I made for someone I dress; null: neither. */
export const getOutfit = createServerFn({ method: "GET" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).one(data.id));

export const keepOutfit = createServerFn({ method: "POST" })
	.validator(KeepOutfit)
	.handler(async ({ data }) => (await mine()).keep(data));

export const createOutfit = createServerFn({ method: "POST" })
	.validator(CreateOutfit)
	.handler(async ({ data }) => (await mine()).create(data));

export const makePicture = createServerFn({ method: "POST" })
	.validator(MakePicture)
	.handler(async ({ data }) => (await mine()).makePicture(data));

export const newTake = createServerFn({ method: "POST" })
	.validator(NewTake)
	.handler(async ({ data }) => (await mine()).newTake(data));

/** Takes a waiting picture out of the queue: it costs nothing. One already being made cannot be stopped. */
export const cancelPicture = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).cancel(data.id));

/** The heart: on or off, as said. */
export const likeOutfit = createServerFn({ method: "POST" })
	.validator(one.extend({ liked: z.boolean() }))
	.handler(async ({ data }) => (await mine()).like(data.id, data.liked));

/** Approved: its pieces enter the list to buy. */
export const approveOutfit = createServerFn({ method: "POST" })
	.validator(one.extend({ approved: z.boolean() }))
	.handler(async ({ data }) => (await mine()).approve(data.id, data.approved));

export const setHotspots = createServerFn({ method: "POST" })
	.validator(one.extend({ hotspots: z.array(Hotspot).max(5) }))
	.handler(async ({ data }) =>
		(await mine()).setHotspots(data.id, data.hotspots),
	);

export const removeOutfit = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).remove(data.id));

export const restoreOutfit = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await mine()).restore(data.id));

// ---------- Collections ----------

const collections = async () => collectionsOf(await me());

export const getCollections = createServerFn({ method: "GET" }).handler(
	async () => (await collections()).list(),
);

export const createCollection = createServerFn({ method: "POST" })
	.validator(NewCollection)
	.handler(async ({ data }) => (await collections()).create(data));

/** Renames it, puts outfits in, takes some out. */
export const changeCollection = createServerFn({ method: "POST" })
	.validator(CollectionChange)
	.handler(async ({ data }) => (await collections()).change(data));

/** The outfits stay. */
export const removeCollection = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await collections()).remove(data.id));

export const restoreCollection = createServerFn({ method: "POST" })
	.validator(one)
	.handler(async ({ data }) => (await collections()).restore(data.id));

// ---------- The list to buy ----------

export const getShoppingList = createServerFn({ method: "GET" }).handler(
	async () => listOf(await me()).read(),
);

export const setBought = createServerFn({ method: "POST" })
	.validator(Bought)
	.handler(async ({ data }) => listOf(await me()).setBought(data));
