// Work done on the person's own computer (`lw work`) arrives here, and what they ask for in the app waits
// here for that computer. Two tables of the frame:
//   computer_runs      what each look at the outside gave, a failed one included
//   computer_requests  what the person asked from their phone
//
// Requests are only written down. Doing one (writing to someone, applying) is the assistant's work, in a
// conversation, with the person's yes: nothing here nor in a run sends anything to anybody.

import { randomBytes } from "node:crypto";

import { issuesOf } from "@lifewright/core/profile/server";
import {
	type LastRun,
	type Now,
	type Request as Asked,
	type Run,
	type WaitingRequest,
	type Taken,
	withoutRefused,
	workSchema,
} from "@lifewright/core/worker";
import type { Db, Schema } from "@lifewright/platform/db";
import { ts } from "@lifewright/platform/db/schema";
import {
	COMPUTER_MAX,
	jsonResponse,
	loggable,
	readJsonBody,
	UserError,
} from "@lifewright/platform/http";
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import {
	boolean,
	index,
	jsonb,
	type PgSchema,
	text,
} from "drizzle-orm/pg-core";
import type { z } from "zod";

import type { Door } from "./door";
import { data, READ } from "./mcp";

const RUNS_KEPT_MS = 90 * 24 * 3_600_000;
const REQUESTS_SHOWN = 200;
const WAITING = ["open", "taken"] as const;

export const computerTables = (schema: PgSchema<string>) => ({
	computerRuns: schema.table(
		"computer_runs",
		{
			id: text("id").primaryKey(),
			owner: text("owner").notNull(),
			lookedAt: ts("looked_at").notNull(),
			endedAt: ts("ended_at").notNull(),
			ok: boolean("ok").notNull(),
			problem: text("problem"),
			sources: jsonb("sources").$type<Run["sources"]>().notNull(),
			counts: jsonb("counts").$type<Run["counts"]>().notNull(),
		},
		(t) => [index("computer_runs_owner_idx").on(t.owner, t.endedAt)],
	),
	computerRequests: schema.table(
		"computer_requests",
		{
			id: text("id").primaryKey(),
			owner: text("owner").notNull(),
			kind: text("kind").notNull(),
			about: text("about"),
			note: text("note"),
			status: text("status").$type<Asked["status"]>().notNull(),
			askedAt: ts("asked_at").notNull().defaultNow(),
			changedAt: ts("changed_at").notNull().defaultNow(),
			result: text("result"),
		},
		(t) => [index("computer_requests_owner_idx").on(t.owner, t.status)],
	),
});
export type ComputerTables = ReturnType<typeof computerTables>;

/** What an app says of the work it takes (createAppServer, `computer`). */
export type ComputerOptions<Me, Item> = {
	/** one thing as the app takes it: every one is checked, a wrong one is left out and counted */
	items: z.ZodType<Item>;
	/**
	 * Keeps what was found, in one transaction: use me.db and nothing else. A thing may come again with
	 * newer facts: update it, and leave alone what the person did to it.
	 */
	take: (me: Me, items: Item[], run: Run) => Promise<unknown>;
	/**
	 * What the person changed or added in the app and that a look needs: an answer that moved since setup,
	 * the pages they follow. Read before each look. Leave it out when the answers of setup are enough.
	 */
	now?: (me: Me) => Promise<Now>;
	/** what the person may ask for, by kind, each with what it means for the assistant who does it */
	requests?: Readonly<Record<string, string>>;
};

type RequestRow = ComputerTables["computerRequests"]["$inferSelect"];
const asked = (r: RequestRow): Asked => ({
	id: r.id,
	kind: r.kind,
	about: r.about,
	note: r.note,
	status: r.status,
	result: r.result,
	askedAt: r.askedAt.toISOString(),
	changedAt: r.changedAt.toISOString(),
});

/** `me.computer`: the last run and the requests of one person. */
export function computerOf(
	db: Db<Schema>,
	{ computerRuns: runs, computerRequests: requests }: ComputerTables,
	owner: string,
	o: { kinds: Readonly<Record<string, string>>; staleAfterHours: number },
) {
	const mine = eq(requests.owner, owner);
	return {
		/** Writes down what the person asks for. One request waits for each thing: a new one takes the
		 * place of the one that was open, and the same one again changes nothing. */
		ask: async ({
			kind,
			about = null,
			note = null,
		}: {
			kind: string;
			about?: string | null;
			note?: string | null;
		}): Promise<Asked> => {
			if (!Object.hasOwn(o.kinds, kind))
				throw new Error(
					`"${kind}" is not one of the app's requests (createAppServer, computer)`,
				);
			return db.transaction(async (tx) => {
				const open = await tx
					.select()
					.from(requests)
					.where(
						and(
							mine,
							eq(requests.status, "open"),
							about === null
								? and(isNull(requests.about), eq(requests.kind, kind))
								: eq(requests.about, about),
						),
					);
				const same = open.find((r) => r.kind === kind && r.note === note);
				if (same) return asked(same);
				if (open.length)
					await tx
						.update(requests)
						.set({ status: "withdrawn", changedAt: new Date() })
						.where(
							inArray(
								requests.id,
								open.map((r) => r.id),
							),
						);
				const [row] = await tx
					.insert(requests)
					.values({
						id: randomBytes(5).toString("hex"),
						owner,
						kind,
						about,
						note,
						status: "open",
					})
					.returning();
				return asked(row);
			});
		},

		/**
		 * Takes a request back, as long as nobody is on it. `taken`: one that the assistant took too, for a
		 * wish that must not stay stuck when that conversation stopped on the way.
		 */
		async withdraw(
			id: string,
			{ taken = false }: { taken?: boolean } = {},
		): Promise<Asked> {
			const [row] = await db
				.update(requests)
				.set({ status: "withdrawn", changedAt: new Date() })
				.where(
					and(
						mine,
						eq(requests.id, id),
						inArray(requests.status, taken ? WAITING : ["open"]),
					),
				)
				.returning();
			if (!row)
				throw new UserError("conflict", "Too late: it is already dealt with.");
			return asked(row);
		},

		/** What they asked for, the newest first, with where each one stands. */
		requests: async (): Promise<Asked[]> =>
			(
				await db
					.select()
					.from(requests)
					.where(mine)
					.orderBy(desc(requests.askedAt))
					.limit(REQUESTS_SHOWN)
			).map(asked),

		/** What the last run gave, for ComputerCard; null: there was none yet. */
		async lastRun(): Promise<LastRun | null> {
			const last = async (ok?: true) => {
				const [row] = await db
					.select()
					.from(runs)
					.where(and(eq(runs.owner, owner), ok && eq(runs.ok, ok)))
					.orderBy(desc(runs.endedAt))
					.limit(1);
				return row;
			};
			const row = await last();
			if (!row) return null;
			const good = row.ok ? row : await last(true);
			return {
				id: row.id,
				ok: row.ok,
				problem: row.problem,
				sources: row.sources,
				counts: row.counts,
				lookedAt: row.lookedAt.toISOString(),
				endedAt: row.endedAt.toISOString(),
				lastGoodAt: good?.lookedAt.toISOString() ?? null,
				staleAfterHours: o.staleAfterHours,
			};
		},
	};
}
export type Computer = ReturnType<typeof computerOf>;

/** The tool every app with a computer door gives to the assistant. */
export const computerTool = {
	name: "computer_work",
	title: "What the computer did",
	description:
		"What the last look by the person's own computer gave (when, which sources answered or not, how many new things were kept and why the others were left out), and what the person asked for that still waits. Use it when they ask if the list is up to date, or before you say that there is nothing new. Requests are done from a conversation on that computer (pnpm lw requests), not from here.",
	inputSchema: {},
	annotations: READ,
	run: async (_args: unknown, me: { computer: Computer }) => {
		const run = await me.computer.lastRun();
		const waiting = (await me.computer.requests()).filter((r) =>
			(WAITING as readonly string[]).includes(r.status),
		);
		const silent = run?.sources.filter((s) => !s.ok).map((s) => s.name) ?? [];
		const said = !run
			? "Their computer has not looked yet."
			: run.ok
				? `Looked at ${run.lookedAt}: ${run.counts.seen} seen, ${run.counts.kept} new and kept.${silent.length ? ` No answer from ${silent.join(", ")}.` : ""}`
				: "The last look failed: run.problem says why.";
		return data(`${said} ${waiting.length} requests wait.`, { run, waiting });
	},
};

/** /api/computer. GET: the requests that wait, everyone's; with ?person=, what a look for them needs
 * (`now`). POST: a run and what it found. PATCH: a
 * request is taken, or done. */
export function createComputerDoor<
	S extends Schema,
	Me extends { db: Db<S> },
	Item,
>(o: {
	door: Door;
	work: ComputerOptions<Me, Item> | undefined;
	tables: ComputerTables;
	getDb: () => Promise<Db<S>>;
	isPerson: (label: string) => boolean;
	as: (owner: string) => Promise<Me>;
	/** the same person, inside a transaction */
	within: (me: Me, tx: Db<S>) => Me;
}) {
	const { computerRuns: runs, computerRequests: requests } = o.tables;

	/** The body of a request that may come in, or the answer that refuses it. */
	async function enter(request: Request) {
		const refused = o.door(request);
		if (refused) return refused;
		if (!o.work)
			return jsonResponse(404, {
				error: "This app takes no work from a computer.",
			});
		if (request.method === "GET") return { work: o.work, body: null };
		const body = await readJsonBody(request, COMPUTER_MAX);
		return body
			? { work: o.work, body }
			: jsonResponse(413, { error: "Too big, or not JSON." });
	}
	const refuse = (error: string, status = 422) =>
		jsonResponse(status, { error });

	return {
		async waiting(request: Request): Promise<Response> {
			const entered = await enter(request);
			if (entered instanceof Response) return entered;
			const person = new URL(request.url).searchParams.get("person");
			if (person !== null) {
				if (!o.isPerson(person)) return refuse(`Nobody here is "${person}".`);
				return jsonResponse(
					200,
					(await entered.work.now?.(await o.as(person))) ?? {},
				);
			}
			const rows = await (
				await o.getDb()
			)
				.select()
				.from(requests)
				.where(inArray(requests.status, WAITING))
				.orderBy(requests.askedAt);
			return jsonResponse(200, {
				requests: rows.map((r): WaitingRequest => ({
					...asked(r),
					person: r.owner,
					means: entered.work.requests?.[r.kind] ?? "",
				})),
			});
		},

		async take(request: Request): Promise<Response> {
			const entered = await enter(request);
			if (entered instanceof Response) return entered;
			const { work } = entered;
			const parsed = workSchema.safeParse(entered.body);
			if (!parsed.success) return refuse(issuesOf(parsed.error).join("; "));
			const { person } = parsed.data;
			if (!o.isPerson(person)) return refuse(`Nobody here is "${person}".`);
			const items: Item[] = [];
			const refused: Taken["refused"] = [];
			for (const [i, raw] of parsed.data.items.entries()) {
				const item = work.items.safeParse(raw);
				if (item.success) items.push(item.data);
				// by its place: its id is a text of a stranger, and this is read by an assistant that has tools
				else refused.push({ n: i, why: issuesOf(item.error).join("; ") });
			}
			// one is a strange thing; all of them is a worker and an app that do not agree
			if (refused.length && !items.length)
				return refuse(
					`Nothing was taken: none of the ${refused.length} things is in a shape the app takes. The first one: ${refused[0].why}`,
				);
			const run = withoutRefused(parsed.data.run, refused.length);
			const me = await o.as(person);
			try {
				await me.db.transaction(async (tx) => {
					const added = await tx
						.insert(runs)
						.values({
							id: run.id,
							owner: person,
							lookedAt: new Date(run.lookedAt),
							endedAt: new Date(run.endedAt),
							ok: run.ok,
							problem: run.problem,
							sources: run.sources,
							counts: run.counts,
						})
						.onConflictDoNothing()
						.returning({ id: runs.id });
					// sent again because the first answer was lost
					if (!added.length) return;
					await tx
						.delete(runs)
						.where(
							and(
								eq(runs.owner, person),
								lt(runs.endedAt, new Date(Date.now() - RUNS_KEPT_MS)),
							),
						);
					if (run.ok) await work.take(o.within(me, tx), items, run);
				});
			} catch (err) {
				console.error("[computer] not taken", loggable(err));
				const [why] = loggable(err).split("\n");
				return refuse(`The app could not keep it. ${why}`, 500);
			}
			return jsonResponse(200, {
				taken: items.length,
				refused,
			} satisfies Taken);
		},

		async change(request: Request): Promise<Response> {
			const entered = await enter(request);
			if (entered instanceof Response) return entered;
			const { id, status, result } = entered.body ?? {};
			if (
				typeof id !== "string" ||
				(status !== "taken" && status !== "done") ||
				(status === "done" && (typeof result !== "string" || !result.trim()))
			)
				return refuse("A request is taken, or done with what was done.", 400);
			const db = await o.getDb();
			const [row] = await db
				.update(requests)
				.set({
					status,
					changedAt: new Date(),
					result: typeof result === "string" ? result.trim() : null,
				})
				.where(
					and(
						eq(requests.id, id),
						// taken once: two conversations never do the same thing
						inArray(requests.status, status === "taken" ? ["open"] : WAITING),
					),
				)
				.returning();
			if (row) return jsonResponse(200, { request: asked(row) });
			const [now] = await db.select().from(requests).where(eq(requests.id, id));
			return now
				? refuse(
						`This request is ${now.status} since ${now.changedAt.toISOString()}.`,
						409,
					)
				: refuse("No request has this id.", 404);
		},
	};
}
