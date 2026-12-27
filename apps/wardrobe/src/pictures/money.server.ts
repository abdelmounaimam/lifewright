// What the pictures of a person cost, on their own key: said before, held while it waits, counted from what the service
// says after. Nothing starts that could go past the limit they set for the month, whatever the number of taps.

import { randomUUID } from "node:crypto";

import { UserError } from "@lifewright/app/server";
import { loggable } from "@lifewright/platform/http";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";

import { outfits, spending } from "#/db/schema";
import { mockPictures, pictureProvider, picturesAreOn } from "#/env.server";
import { NO_LIMIT, profileOf } from "#/profile/profile.server";
import type { Me } from "#/server/me";

import { type Money, QUALITIES, type Quality, usd, usdLeft } from "./contract";
import { FAILURE_TEXT, failureOf } from "./failures";
import { expectedUsd } from "./prices";
import {
	type Bytes,
	look,
	ProviderError,
	type Seen,
	visionModel,
} from "./providers.server";

/** The most pictures given for one: the outfit seen from elsewhere, four photos of the person, five pieces. */
const PHOTOS_MAX = 10;
/** Reading one picture, on the high side. */
export const LOOK_USD = 0.01;

export const priceOf = (quality: Quality) =>
	expectedUsd(pictureProvider(), quality, PHOTOS_MAX);
/** All that was counted for an outfit, whoever paid: its pictures, and the readings of them. */
export const costOf = (outfitId: string) =>
	sql<number>`(select coalesce(sum(${spending.usd}), 0)::float8 from ${spending} where ${spending.about} = ${outfitId} and ${spending.what} in ('picture', 'markers'))`;
/** One piece changed: the picture and one photo go in, and the place of the piece is looked for first. */
export const changePrice = () =>
	pictureProvider() === "google"
		? expectedUsd("google", "medium", 2) + LOOK_USD
		: null;

export const NO_KEY =
	"There is no key for pictures: the outfit stays laid flat. Settings says how to add one.";

/** Readings on their way in this process, and one of them at a time through the count of a person. */
const held = new Map<string, number>();
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(owner: string, work: () => Promise<T>): Promise<T> {
	const next = (turns.get(owner) ?? Promise.resolve()).then(work, work);
	turns.set(owner, next);
	const done = () => {
		if (turns.get(owner) === next) turns.delete(owner);
	};
	next.then(done, done);
	return next;
}

export function moneyOf(me: Me) {
	const { db } = me;
	const month = me.today.slice(0, 7);

	async function sums() {
		const [spent] = await db
			.select({ usd: sql<number>`coalesce(sum(${spending.usd}), 0)::float8` })
			.from(spending)
			.where(and(eq(spending.owner, me.owner), eq(spending.month, month)));
		const [waiting] = await db
			.select({
				usd: sql<number>`coalesce(sum(${outfits.expectedUsd}), 0)::float8`,
			})
			.from(outfits)
			.where(
				and(
					eq(outfits.madeBy, me.owner),
					inArray(outfits.status, ["queued", "running"]),
				),
			);
		const { monthlyLimitUsd } = await profileOf(me).choices();
		const waitingUsd = (waiting?.usd ?? 0) + (held.get(me.owner) ?? 0);
		const spentUsd = spent?.usd ?? 0;
		return {
			limitUsd: monthlyLimitUsd,
			spentUsd,
			waitingUsd,
			// a sum of cents in floating point: a hair under is not under
			leftUsd:
				monthlyLimitUsd === null
					? null
					: Math.max(
							0,
							Math.round((monthlyLimitUsd - spentUsd - waitingUsd) * 1e6) / 1e6,
						),
		};
	}

	return {
		async read(): Promise<Money> {
			return {
				on: picturesAreOn(),
				mock: mockPictures(),
				month,
				...(await sums()),
				priceUsd: Object.fromEntries(
					QUALITIES.map((q) => [q, priceOf(q)]),
				) as Money["priceUsd"],
				changeUsd: changePrice(),
			};
		},
		sums,

		/** Inside a transaction: whoever asks for this person waits here, so the sum that is read next is the sum there is. */
		async lock() {
			await db.execute(
				sql`select pg_advisory_xact_lock(hashtext('wardrobe money'), hashtext(${me.owner}))`,
			);
		},

		/** After `lock`: refuses what the month has no room for. */
		async hasRoom(price: number) {
			const { limitUsd, leftUsd, waitingUsd } = await sums();
			if (limitUsd === null || leftUsd === null)
				throw new UserError(
					"conflict",
					`${NO_LIMIT} A picture costs about ${usd(priceOf("medium"))}.`,
				);
			if (price > leftUsd + 1e-6)
				throw new UserError(
					"conflict",
					limitUsd === 0
						? "Your limit for pictures is 0: no picture is made. You can raise it in Settings."
						: `Your limit for this month is ${usd(limitUsd)}, and ${usdLeft(leftUsd)} is left${waitingUsd ? " with what is waiting" : ""}: this costs about ${usd(price)}. You can raise it in Settings.`,
				);
		},

		/**
		 * What was billed, in dollars; null: nothing says how much, and `expected` is counted. Zero is not written. Gives what
		 * was counted.
		 */
		async spent(o: {
			what: (typeof spending.$inferInsert)["what"];
			about: string | null;
			model: string;
			usd: number | null;
			expected?: number;
		}): Promise<number> {
			const { usd: billed, expected = 0, ...of } = o;
			const usd = billed ?? expected;
			if (usd > 0)
				await db.insert(spending).values({
					id: randomUUID(),
					owner: me.owner,
					month,
					...of,
					usd,
					uncertain: billed === null,
				});
			return usd;
		},
	};
}

/**
 * One question about a picture, when there is a key and the month has room. It never throws for the service: `problem` says
 * in a sentence why there is no answer. `drawn`: the answer when pictures are drawn by the app.
 */
export async function lookAt<T>(
	me: Me,
	o: {
		what: "photo" | "piece" | "markers";
		about: string | null;
		ask: string;
		picture: Bytes;
		answer: z.ZodType<T>;
		drawn: T;
		/** already counted in the price of a picture that is being made */
		counted?: boolean;
	},
): Promise<{ value: T | null; usd: number; problem: string | null }> {
	const no = (problem: string, usd = 0) => ({ value: null, usd, problem });
	if (mockPictures()) return { value: o.drawn, usd: 0, problem: null };
	if (!picturesAreOn()) return no("there is no key for pictures.");
	const money = moneyOf(me);
	const against = o.counted
		? null
		: await inTurn(me.owner, async () => {
				const { leftUsd } = await money.sums();
				if (leftUsd === null)
					return "you have not said yet how much pictures may cost in a month, and reading one is paid too. Settings asks it.";
				if (leftUsd < LOOK_USD)
					return "this month has reached your limit for pictures.";
				held.set(me.owner, (held.get(me.owner) ?? 0) + LOOK_USD);
				return null;
			});
	if (against) return no(against);
	const pay = (usd: number | null) =>
		inTurn(me.owner, async () => {
			try {
				return await money.spent({
					what: o.what,
					about: o.about,
					model: visionModel(),
					usd,
					expected: LOOK_USD,
				});
			} finally {
				if (!o.counted)
					held.set(me.owner, Math.max(0, (held.get(me.owner) ?? 0) - LOOK_USD));
			}
		});
	let seen: Seen<T>;
	try {
		seen = await look({ ask: o.ask, picture: o.picture, answer: o.answer });
	} catch (err) {
		const billed = err instanceof ProviderError ? err.usd : 0;
		const counted = await pay(billed);
		console.error(`[pictures] ${o.what} not read`, loggable(err));
		const why = failureOf(err);
		return no(
			why === "key" || why === "busy"
				? `${FAILURE_TEXT[why].title.toLowerCase()}.`
				: billed === null
					? `the service did not answer in full. It may have billed the reading, so ${usd(counted)} is counted.`
					: counted >= 0.001
						? `the service gave no answer that can be used, and billed ${usd(counted)}.`
						: "the service did not answer.",
			counted,
		);
	}
	return { value: seen.value, usd: await pay(seen.usd), problem: null };
}
