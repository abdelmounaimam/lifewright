// The queue of pictures. The database is the queue: a request writes its outfit as "queued" and answers at once, and
// this worker, in the same process, makes a few at a time, the oldest first.
//
// Two servers may share a database while one takes the place of the other: they take turns to pick, and each says that
// it is alive on what it is making. A picture whose maker stopped was cut in the middle. Nobody knows if it was
// billed, so its price is counted, it is said, and only the person asks for it again.

import { randomUUID } from "node:crypto";

import { loggable } from "@lifewright/platform/http";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { outfits, spending } from "#/db/schema";
import { appEnv, mockPictures } from "#/env.server";
import { server } from "#/server/app.server";
import type { Me } from "#/server/me";

import { failureOf } from "./failures";
import { type Job, makePicture, NoLongerDressed } from "./generation.server";
import { costOf } from "./money.server";
import { imageModel } from "./providers.server";

const BEAT_MS = 15_000;
const CUT_AFTER_SECONDS = 60;
const TURN = sql`select pg_advisory_xact_lock(hashtext('wardrobe queue'))`;

/** Flat again: nothing is made of it, and the price that was held is given back. */
export const OUT_OF_THE_QUEUE = {
	status: "flat",
	queuedAt: null,
	expectedUsd: null,
} as const;

/** What this process is making now. */
const making = new Set<string>();

/** Marks as running what there is room for, and gives it. Exported for the test of two servers. */
export async function claim(room: number): Promise<Job[]> {
	const db = await server.getDb();
	return db.transaction(async (tx) => {
		await tx.execute(TURN);
		const [{ n }] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(outfits)
			.where(eq(outfits.status, "running"));
		if (n >= room) return [];
		const next = await tx
			.select({ id: outfits.id })
			.from(outfits)
			.where(eq(outfits.status, "queued"))
			.orderBy(asc(outfits.queuedAt), asc(outfits.id))
			.limit(room - n);
		if (!next.length) return [];
		return tx
			.update(outfits)
			.set({
				status: "running",
				startedAt: sql`now()`,
				beatAt: sql`now()`,
				failure: null,
			})
			.where(
				and(
					inArray(
						outfits.id,
						next.map((r) => r.id),
					),
					// one that was taken out of the queue a moment ago stays out
					eq(outfits.status, "queued"),
				),
			)
			.returning();
	});
}

let starting: Promise<void> | null = null;
let again = false;

/** Starts what waits while there is room. Asked after each request, each end, and every half minute. */
export function startWaiting(): Promise<void> {
	again = true;
	starting ??= (async () => {
		try {
			while (again) {
				again = false;
				for (const job of await claim(appEnv.get("PICTURES_AT_ONCE"))) {
					making.add(job.id);
					void make(job).finally(() => {
						making.delete(job.id);
						void startWaiting();
					});
				}
			}
		} catch (err) {
			console.error("[pictures] queue", loggable(err));
		} finally {
			starting = null;
		}
	})();
	return starting;
}

async function make(job: Job) {
	const db = await server.getDb();
	const beat = setInterval(() => {
		db.update(outfits)
			.set({ beatAt: sql`now()` })
			.where(and(eq(outfits.id, job.id), eq(outfits.status, "running")))
			.catch((err: unknown) => console.error("[pictures] beat", loggable(err)));
	}, BEAT_MS);
	beat.unref();
	// one that was called cut meanwhile stays as it was said
	const ours = and(eq(outfits.id, job.id), eq(outfits.status, "running"));
	try {
		const [owner, maker] = [
			await server.as(job.owner),
			await server.as(job.madeBy),
		];
		const made = await makePicture(job, owner, maker);
		await db
			.update(outfits)
			.set({
				status: "done",
				failure: null,
				...made,
				costUsd: costOf(job.id),
			})
			.where(ours);
		await tell(job, true);
	} catch (err) {
		const costUsd = costOf(job.id);
		if (err instanceof NoLongerDressed) {
			await db
				.update(outfits)
				.set({ ...OUT_OF_THE_QUEUE, costUsd })
				.where(ours)
				.catch((e: unknown) =>
					console.error(`[pictures] ${job.id}: not written`, loggable(e)),
				);
			return;
		}
		console.error(`[pictures] ${job.id} failed`, loggable(err));
		try {
			await db
				.update(outfits)
				.set({ status: "failed", failure: failureOf(err), costUsd })
				.where(ours);
			await tell(job, false);
		} catch (e) {
			console.error(`[pictures] ${job.id}: not written`, loggable(e));
		}
	} finally {
		clearInterval(beat);
	}
}

/** "A picture is ready", for those who turned it on in Settings. */
const tell = (job: Job, ready: boolean) =>
	server.notify(
		job.madeBy,
		"picture_ready",
		{
			title: ready ? "Your outfit is ready" : "A picture could not be made",
			body: ready
				? job.pieces
						.map((p) => p.name)
						.join(", ")
						.slice(0, 120)
				: "Open it to see why, and to ask again.",
			url: `/outfits/${job.id}`,
			tag: `picture-${job.id}`,
		},
		{ urgent: true, keepMinutes: 12 * 60 },
	);

/** What another process was making when it stopped: said, its price counted, and left to the person. */
export async function sayCut(): Promise<number> {
	const db = await server.getDb();
	const cut = await db.transaction(async (tx) => {
		const rows = await tx
			.update(outfits)
			.set({ status: "failed", failure: "cut" })
			.where(
				and(
					eq(outfits.status, "running"),
					sql`${outfits.beatAt} < now() - make_interval(secs => ${CUT_AFTER_SECONDS})`,
					making.size ? notInArray(outfits.id, [...making]) : undefined,
				),
			)
			.returning();
		for (const o of rows) {
			// it was billed and written before the cut: not twice
			const [known] = await tx
				.select({ id: spending.id })
				.from(spending)
				.where(
					and(
						eq(spending.about, o.id),
						eq(spending.what, "picture"),
						sql`${spending.spentAt} >= ${outfitsStart(o)}`,
					),
				);
			if (!known && o.expectedUsd)
				await tx.insert(spending).values({
					id: randomUUID(),
					owner: o.madeBy,
					month: (await server.as(o.madeBy)).today.slice(0, 7),
					what: "picture",
					about: o.id,
					model: mockPictures() ? "drawn" : imageModel(),
					usd: o.expectedUsd,
					uncertain: true,
				});
			await tx
				.update(outfits)
				.set({ costUsd: costOf(o.id) })
				.where(eq(outfits.id, o.id));
		}
		return rows;
	});
	for (const job of cut) await tell(job, false);
	return cut.length;
}
const outfitsStart = (o: Job) => (o.startedAt ?? o.createdAt).toISOString();

/** The place of each waiting picture: 1 is the next to start. `db`: the transaction of the caller when it is in one. */
export async function places(db: Me["db"]): Promise<Map<string, number>> {
	const rows = await db
		.select({ id: outfits.id })
		.from(outfits)
		.where(eq(outfits.status, "queued"))
		.orderBy(asc(outfits.queuedAt), asc(outfits.id));
	return new Map(rows.map((r, i) => [r.id, i + 1]));
}
