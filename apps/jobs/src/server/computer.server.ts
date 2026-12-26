// The work of the person's own computer, on the side of the app: what a look needs to know, and how the
// app keeps what it found. worker/collect.ts is the other side.

import { randomUUID } from "node:crypto";

import type { ComputerOptions } from "@lifewright/app/server";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { companies, lastLook, offers } from "#/db/schema";
import { backSchema, type FoundOffer, foundOfferSchema } from "#/jobs/contract";
import { nameKey } from "#/jobs/engine/names";

import { jobsOf, type Me, payColumns, PREPARE } from "./jobs.server";

/** What the collect gets: the companies whose board it may read. */
export type Given = {
	companies: {
		id: string;
		name: string;
		board: string;
		/** the ids of its offers that the app shows, for the ones that are gone */
		has: string[];
	}[];
	/** the companies that must not know */
	quiet: string[];
};

export const computer: ComputerOptions<Me, FoundOffer> = {
	items: foundOfferSchema,

	async now(me) {
		const { db, owner } = me;
		const { quiet, silenceDays: _, ...chosen } = await jobsOf(me).search();
		const [followed, found] = await Promise.all([
			db
				.select()
				.from(companies)
				.where(and(eq(companies.owner, owner), eq(companies.followed, true)))
				// one look reads a limited number of boards: first those that waited the longest
				.orderBy(sql`${companies.readAt} asc nulls first`),
			db
				.select({
					id: offers.sourceId,
					companyId: offers.companyId,
					status: offers.status,
					closedOn: offers.closedOn,
				})
				.from(offers)
				.where(
					and(
						eq(offers.owner, owner),
						isNotNull(offers.sourceId),
						isNull(offers.removedAt),
					),
				),
		]);
		return {
			answers: {
				work: chosen.work,
				places: chosen.places,
				remote: chosen.remote,
				payFloor: chosen.payFloor,
				refuse: chosen.refuse,
				// where to begin was a question of setup. The two others change no verdict, and the judge has no
				// need to know who must not know
				companies: null,
				silenceDays: null,
				quiet: null,
			},
			given: {
				companies: followed.flatMap(({ id, name, board }) =>
					board
						? [
								{
									id,
									name,
									board,
									has: found.flatMap((o) =>
										// of a board it had before, this one says nothing
										o.id?.startsWith(`${board}:`) &&
										o.companyId === id &&
										o.status !== "refused" &&
										!o.closedOn
											? [o.id]
											: [],
									),
								},
							]
						: [],
				),
				quiet,
			} satisfies Given,
			decided: found.flatMap((o) =>
				o.id && (o.status === "refused" || o.status === "applied")
					? [o.id]
					: [],
			),
		};
	},

	async take({ db, owner, today }, items, run) {
		const own = new Map(
			(
				await db
					.select({ id: companies.id, name: companies.name })
					.from(companies)
					.where(eq(companies.owner, owner))
			).map((c) => [c.id, c.name]),
		);
		for (const item of items) {
			if (!own.has(item.companyId)) continue;
			const facts = {
				title: item.title,
				url: item.url,
				place: item.place,
				remote: item.remote,
				...payColumns(item.pay),
				postedOn: item.postedOn,
				body: item.text || null,
				why: item.verdict?.why || null,
				// left out by older rules, and kept by the ones of today
				removedAt: null,
				// it is there again
				closedOn: null,
			};
			await db
				.insert(offers)
				.values({
					id: randomUUID(),
					owner,
					companyId: item.companyId,
					sourceId: item.id,
					foundBy: "computer",
					foundOn: today,
					...facts,
				})
				// what the person did to it stays: status, reason, seen
				.onConflictDoUpdate({
					target: [offers.owner, offers.sourceId],
					set: facts,
				});
		}
		const back = run.ok ? backSchema.safeParse(run.back) : null;
		const given = back?.success ? back.data : null;
		// left out by the judge, or by a rule, of today
		const dropped = [...run.dropped, ...(given?.out ?? [])];
		if (dropped.length)
			await db
				.update(offers)
				.set({ removedAt: new Date() })
				.where(
					and(
						eq(offers.owner, owner),
						inArray(offers.sourceId, dropped),
						eq(offers.status, "new"),
						isNull(offers.seenAt),
					),
				);
		if (given) {
			// a board that answered nothing at all may be broken: the run says so of its source
			const read = new Set(
				run.sources.filter((s) => s.ok).map((s) => nameKey(s.name)),
			);
			const answered = [...own]
				.filter(([, name]) => read.has(nameKey(name)))
				.map(([id]) => id);
			if (given.gone.length && answered.length)
				await db
					.update(offers)
					.set({ closedOn: today })
					.where(
						and(
							eq(offers.owner, owner),
							inArray(offers.sourceId, given.gone),
							inArray(offers.companyId, answered),
							isNull(offers.closedOn),
						),
					);
			const leftOut = given.titles.filter((t) => own.has(t.companyId));
			await db
				.insert(lastLook)
				.values({ owner, leftOut })
				.onConflictDoUpdate({ target: lastLook.owner, set: { leftOut } });
		}
		for (const s of run.sources)
			await db
				.update(companies)
				.set(
					s.ok
						? {
								readAt: new Date(run.lookedAt),
								readFound: s.found,
								readProblem: null,
							}
						: { readProblem: s.problem ?? "It gave no reason." },
				)
				.where(and(eq(companies.owner, owner), eq(companies.name, s.name)));
	},

	requests: {
		[PREPARE]:
			"They want to apply. The id is the one of an application: read it with read_application of the app, read read_lessons and read_facts, prepare its texts with prepare_text, and show them the exact words. Nothing leaves without their yes to these words.",
	},
};
