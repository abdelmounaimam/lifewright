// What the screens call about the person: photos, body, sizes, taste, and what they chose in Settings. A photo is sent
// with `uploadReference` of src/lib/pictures.ts.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { server } from "#/server/app.server";

import { ChoicesChange, ProfileChange, StepPassed } from "./contract";
import { profileOf } from "./profile.server";

const mine = async () => profileOf(await server.as(currentOwner()));
const slot = z.object({ slot: z.int().min(1).max(4) });

export const getProfile = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).read(),
);

export const changeProfile = createServerFn({ method: "POST" })
	.validator(ProfileChange)
	.handler(async ({ data }) => (await mine()).change(data));

/** "I am 18 or over, and the photos I add are of me." (ADULT_WORDS) */
export const confirmAdult = createServerFn({ method: "POST" })
	.validator(z.object({ agreed: z.literal(true) }))
	.handler(async () => (await mine()).confirmAdult());

/** Keeps a photo the check refused. */
export const keepPhoto = createServerFn({ method: "POST" })
	.validator(slot)
	.handler(async ({ data }) => (await mine()).keepPhoto(data.slot));

/** Removes one photo at once and for good, the file too. */
export const removePhoto = createServerFn({ method: "POST" })
	.validator(slot)
	.handler(async ({ data }) => (await mine()).removePhotos([data.slot]));

/** Removes all of them. */
export const removeMyPhotos = createServerFn({ method: "POST" }).handler(
	async () => (await mine()).removePhotos([1, 2, 3, 4]),
);

/** One step of the first visit, with what was said in it. */
export const passStep = createServerFn({ method: "POST" })
	.validator(StepPassed)
	.handler(async ({ data: { step, ...said } }) =>
		(await mine()).pass(step, said),
	);

/** The first visit is over, whatever was passed. */
export const finishOnboarding = createServerFn({ method: "POST" }).handler(
	async () => (await mine()).finish(),
);

export const getChoices = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).choices(),
);

export const changeChoices = createServerFn({ method: "POST" })
	.validator(ChoicesChange)
	.handler(async ({ data }) => (await mine()).changeChoices(data));
