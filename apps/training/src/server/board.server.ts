// The leaderboards on the server: who joined them (table board_members), and the boards as one viewer
// may see them, computed at every read from each member's logbook (src/gym/board.ts holds the rules).
// The viewer is the signed in label (the session cookie), never a value of the request. The answer
// carries only display names, ranks, sessions done out of planned, weekly hard sets and integer
// points: never another member's label, body weight, kilos or reps, and another member's row only
// when it is among the top places.

import {
	crossSiteRefusal,
	loggable,
	readJsonBody,
} from "@lifewright/platform/http";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { boardMembers } from "#/db/schema";
import {
	type BoardView,
	cleanBoardName,
	type DisciplineEntry,
	disciplinePage,
	liftBests,
	NAME_MAX,
	type Sex,
	type StrengthEntry,
	type StrengthNeed,
	strengthPages,
	suggestName,
	weekDiscipline,
} from "#/gym/board";
import { withBodyWeights } from "#/gym/body-weight";
import { addDays, weekStart, weightTrend } from "#/gym/logic";
import { type Measure, setMeasure } from "#/gym/measure";
import type { Logbook } from "#/gym/types";

import { server } from "./app.server";
import { bodyWeightSource } from "./body-weight.server";
import { readLogbook } from "./logbook.server";
import { answer } from "./owner-header.server";
import { type Me, measureFor, withBook } from "./person.server";

/** The weeks of the discipline board: the current one and the 7 before it. */
const WEEKS = 8;
/** A weigh-in older than this does not place a member on the strength board. */
const WEIGHT_MAX_AGE_DAYS = 90;

// ---- membership ----

type Member = { owner: string; name: string; sex: Sex | null };

/** Every member whose label still has access (a label removed from the access codes drops out). */
async function members(): Promise<Member[]> {
	const db = await server.getDb();
	const rows = await db.select().from(boardMembers);
	return rows
		.filter((r) => server.access.isAccessLabel(r.owner))
		.map((r) => ({ owner: r.owner, name: r.name, sex: r.sex ?? null }));
}

/** What PUT /api/board takes: the display name and the DOTS curve (null: discipline only). */
export const joinBody = z.object({
	name: z.string().max(200),
	sex: z.enum(["m", "f"]).nullable(),
});

export type JoinResult =
	| { ok: true }
	| { ok: false; status: 400 | 409; error: string };

/** Joins `owner` to the boards, or changes their name and curve. */
export async function joinBoard(
	owner: string,
	input: z.infer<typeof joinBody>,
): Promise<JoinResult> {
	const name = cleanBoardName(input.name);
	if (!name)
		return {
			ok: false,
			status: 400,
			error: `Choose a name of 1 to ${NAME_MAX} characters.`,
		};
	// two members under one name would be told apart by nobody
	const taken = (await members()).some(
		(m) =>
			m.owner !== owner &&
			m.name.toLocaleLowerCase("en") === name.toLocaleLowerCase("en"),
	);
	if (taken)
		return {
			ok: false,
			status: 409,
			error: "Someone on the boards already has that name.",
		};
	const now = Date.now();
	const db = await server.getDb();
	await db
		.insert(boardMembers)
		.values({
			owner,
			name,
			sex: input.sex,
			joinedAtMs: now,
			updatedAtMs: now,
		})
		.onConflictDoUpdate({
			target: boardMembers.owner,
			set: { name, sex: input.sex, updatedAtMs: now },
		});
	return { ok: true };
}

/** Removes `owner` from the boards (their row goes; their logbook is not touched). */
export async function leaveBoard(owner: string) {
	const db = await server.getDb();
	await db.delete(boardMembers).where(eq(boardMembers.owner, owner));
}

// ---- the boards ----

type Loaded = Member & { book: Logbook; measure: Measure };

/** The latest weigh-in's 7-day average, when it is at most 90 days old. */
function bodyweightOf(book: Logbook, today: string): number | null {
	const last = weightTrend(book).at(-1);
	if (!last || last.date < addDays(today, -WEIGHT_MAX_AGE_DAYS)) return null;
	return last.avg;
}

/** The boards for the person asking, who must be a member (null otherwise). */
export async function boardFor(
	person: Me,
	today = person.today,
): Promise<BoardView> {
	const viewer = person.owner;
	const own = measureFor(person);
	const all = await members();
	const me = all.find((m) => m.owner === viewer);
	if (!me)
		return {
			member: null,
			suggestedName: suggestName(person.subject.name ?? viewer),
		};
	// every await first: the pure functions below read a plan and units from module state (withBook),
	// which another request could change during an await
	const loaded: Loaded[] = [];
	for (const m of all) {
		try {
			const them = m.owner === viewer ? person : await server.as(m.owner);
			const book = await readLogbook(them.db, m.owner);
			loaded.push({
				...m,
				measure: measureFor(them),
				book: withBodyWeights(book, await bodyWeightSource(m.owner)),
			});
		} catch (err) {
			// a logbook that cannot be read leaves its member out of this answer only
			console.error("[board] a member's logbook is unavailable", loggable(err));
		}
	}
	// synchronous from here to the answer. The weeks are the viewer's: everyone is counted on the same days
	setMeasure(own);
	const current = weekStart(today);
	const weeks = Array.from({ length: WEEKS }, (_, i) =>
		addDays(current, -7 * (WEEKS - 1 - i)),
	);
	const discipline = weeks.map((week) =>
		disciplinePage(
			week,
			loaded.map((m): DisciplineEntry => {
				withBook(m.book, own);
				return {
					key: m.owner,
					name: m.name,
					...weekDiscipline(m.book, week, today),
				};
			}),
			viewer,
		),
	);
	const strong: StrengthEntry[] = [];
	let needs: StrengthNeed = null;
	for (const m of loaded) {
		const bodyweight = bodyweightOf(m.book, today);
		if (m.owner === viewer)
			needs = !m.sex ? "curve" : bodyweight == null ? "weight" : null;
		if (!m.sex || bodyweight == null) continue;
		withBook(m.book, m.measure);
		strong.push({
			key: m.owner,
			name: m.name,
			sex: m.sex,
			bodyweight,
			lifts: liftBests(m.book, today),
		});
	}
	// the viewer's logbook could not be read: say nothing about what they miss
	if (!loaded.some((m) => m.owner === viewer)) needs = null;
	return {
		member: { name: me.name, sex: me.sex },
		today,
		discipline,
		strength: { needs, pages: strengthPages(strong, viewer) },
	};
}

// ---- the route (src/routes/api/board.ts) ----

/**
 * GET: the viewer's membership and the boards; PUT { name, sex }: join or update; DELETE: leave. The
 * owner is the session cookie's label. Every answer is the viewer's board as GET gives it.
 */
export async function handleBoard(request: Request): Promise<Response> {
	const session = server.access.readAccess(request.headers.get("cookie"));
	if (!session) return answer(401, { error: "Sign in again." });
	const owner = session.label;
	try {
		if (request.method === "PUT") {
			const refused = crossSiteRefusal(request, { json: true });
			if (refused) return refused;
			const body = joinBody.safeParse(await readJsonBody(request));
			if (!body.success)
				return answer(400, { error: "Choose a name and a curve." }, owner);
			const done = await joinBoard(owner, body.data);
			if (!done.ok) return answer(done.status, { error: done.error }, owner);
		} else if (request.method === "DELETE") {
			const refused = crossSiteRefusal(request, { json: false });
			if (refused) return refused;
			await leaveBoard(owner);
		} else if (request.method !== "GET")
			return answer(405, { error: "Method not allowed" }, owner);
		return answer(200, await boardFor(await server.as(owner)), owner);
	} catch (err) {
		console.error("[board] not available", loggable(err));
		return answer(503, { error: "The leaderboards are unavailable for now." });
	}
}
