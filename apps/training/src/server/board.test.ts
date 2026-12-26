// The leaderboards with five people on one server (PGlite in memory), through the route's handler: the
// owner is the session cookie's label, a non member sees nobody, joining, renaming and leaving, a viewer
// gets the top places and their own row only, the last is never shown, and the answer never carries
// another person's label, body weight or kilos.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { boardMembers } from "#/db/schema";
import type { BoardView } from "#/gym/board";
import { addDays, weekStart } from "#/gym/logic";
import { withPlan } from "#/gym/plan.test-util";
import { emptyLogbook, type Logbook, type Workout } from "#/gym/types";

import { people } from "./people.test-util";

const BASE = "http://localhost";
const { server, db, read, write, cookie, close } = await people(
	"alpha",
	"bravo",
	"charlie",
	"delta",
	"echo",
);
after(close);
const { handleBoard } = await import("./board.server");
const CODES = process.env.ACCESS_CODES ?? "";

async function call(
	label: string | null,
	method = "GET",
	body?: unknown,
	query = "",
) {
	const headers: Record<string, string> = {};
	if (label) headers.cookie = cookie(label);
	if (body !== undefined) headers["content-type"] = "application/json";
	const res = await handleBoard(
		new Request(`${BASE}/api/board${query}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
	const text = await res.text();
	return { status: res.status, text, res };
}

async function view(label: string): Promise<{ text: string; v: BoardView }> {
	const { status, text } = await call(label);
	assert.equal(status, 200, text);
	const v: BoardView = JSON.parse(text);
	return { text, v };
}

function memberView(v: BoardView) {
	assert.ok(v.member, "a member's view");
	return v;
}

// ---- the people: four train, echo never joins ----

const { today } = await server.as("alpha");
const lastWeek = addDays(weekStart(today), -7);
let n = 0;
const set = (w: number, reps: number) => ({
	id: `s${++n}`,
	w,
	reps,
	rir: 1,
	done: true,
});
const workout = (date: string, lifts: [string, string, number][]): Workout => ({
	id: `w${++n}`,
	dayId: "push",
	date,
	startedAt: Date.now() - 1000,
	endedAt: Date.now(),
	updatedAt: Date.now(),
	entries: lifts.map(([key, name, w]) => ({
		id: `e${++n}`,
		key,
		name,
		sets: [set(w, 5), set(w, 5)],
	})),
});

// body weights and kilos chosen to be found in a text if they ever leak
const PEOPLE = {
	alpha: { sessions: 4, weight: 78.43, bench: 93.75, squat: 128.25 },
	bravo: { sessions: 3, weight: 69.61, bench: 84.25, squat: 113.75 },
	charlie: { sessions: 2, weight: 58.27, bench: 44.75, squat: 82.25 },
	delta: { sessions: 1, weight: null, bench: 61.75, squat: 73.25 },
	echo: { sessions: 4, weight: 104.87, bench: 141.25, squat: 186.75 },
} as const;

async function seed() {
	for (const [label, p] of Object.entries(PEOPLE)) {
		const workouts = Array.from({ length: p.sessions }, (_, i) =>
			workout(addDays(lastWeek, i), [
				["bench-press", "Bench Press", p.bench],
				["squat", "Squat", p.squat],
			]),
		);
		const body: Logbook["body"] = p.weight
			? {
					b1: {
						id: "b1",
						date: addDays(today, -2),
						weight: p.weight,
						updatedAt: Date.now(),
					},
				}
			: {};
		await write(label, {
			...withPlan(emptyLogbook()),
			workouts: Object.fromEntries(workouts.map((w) => [w.id, w])),
			body,
		});
	}
}

/** Everything the answer must never hold about someone else. */
function assertNoLeak(text: string, viewer: string) {
	for (const [label, p] of Object.entries(PEOPLE)) {
		if (label === viewer) continue;
		assert.ok(!text.includes(label), `${label}'s label leaked to ${viewer}`);
		for (const value of [p.weight, p.bench, p.squat])
			if (value != null)
				assert.ok(
					!text.includes(String(value)),
					`${label}'s ${value} leaked to ${viewer}`,
				);
	}
	for (const key of [
		'"weight":',
		'"kg":',
		'"bodyweight":',
		'"lifts":',
		'"key":',
	])
		assert.ok(!text.includes(key), `${key} in the answer`);
}

test("signed out: 401, nothing else", async () => {
	const { status, text } = await call(null);
	assert.equal(status, 401);
	assert.ok(!text.includes("alpha"));
});

test("a non member gets nobody, only a suggested name", async () => {
	await seed();
	const { v, text } = await view("echo");
	assert.deepEqual(v, { member: null, suggestedName: "Echo" });
	assert.ok(!text.includes("Ana"));
});

test("joining: validated name and curve, the owner from the cookie, never from the body", async () => {
	assert.equal(
		(await call("alpha", "PUT", { name: "  ", sex: "m" })).status,
		400,
	);
	assert.equal(
		(await call("alpha", "PUT", { name: "x".repeat(21), sex: "m" })).status,
		400,
	);
	assert.equal(
		(await call("alpha", "PUT", { name: "Ana", sex: "x" })).status,
		400,
	);
	assert.equal((await call("alpha", "PUT", "Ana")).status, 400);
	for (const [label, name, sex] of [
		["alpha", "Ana", "m"],
		["bravo", "Ben", "m"],
		["charlie", "Cyd", "f"],
		["delta", "Dan", "m"],
	] as const) {
		// an owner in the body or the query changes nothing: the cookie decides
		const r = await call(
			label,
			"PUT",
			{ name, sex, owner: "echo" },
			"?owner=echo",
		);
		assert.equal(r.status, 200, r.text);
		assert.equal(r.res.headers.get("cache-control"), "no-store");
		assert.equal(r.res.headers.get("x-book-owner"), label);
	}
	const rows = await db.select().from(boardMembers);
	assert.deepEqual(rows.map((r) => r.owner).sort(), [
		"alpha",
		"bravo",
		"charlie",
		"delta",
	]);
	// echo is still not a member
	assert.equal((await view("echo")).v.member, null);
	// a name already taken by someone else
	const taken = await call("echo", "PUT", { name: "ana", sex: null });
	assert.equal(taken.status, 409);
	assert.ok(!taken.text.includes("alpha"));
	// a request from another site is refused
	const cross = await handleBoard(
		new Request(`${BASE}/api/board`, {
			method: "PUT",
			headers: {
				cookie: cookie("echo"),
				"content-type": "application/json",
				origin: "https://evil.example",
			},
			body: JSON.stringify({ name: "Evil", sex: null }),
		}),
	);
	assert.equal(cross.status, 403);
});

test("discipline: the top places and the viewer's own row; the last is never public", async () => {
	for (const label of ["alpha", "bravo", "charlie", "delta"]) {
		const { v, text } = await view(label);
		const m = memberView(v);
		assertNoLeak(text, label);
		assert.ok(m.member);
		assert.equal(m.discipline.length, 8);
		const week = m.discipline.find((p) => p.week === lastWeek);
		assert.ok(week);
		assert.equal(week.ranked, true);
		assert.deepEqual(
			week.rows.map((r) => [r.rank, r.name, `${r.done}/${r.planned}`, r.sets]),
			[
				[1, "Ana", "4/4", 16],
				[2, "Ben", "3/4", 12],
				[3, "Cyd", "2/4", 8],
			],
		);
		assert.ok(!week.rows.some((r) => r.name === "Dan"), "the last is hidden");
		const mine = { alpha: 1, bravo: 2, charlie: 3, delta: 4 }[label];
		assert.equal(week.you?.rank, mine);
		assert.equal(
			week.rows.filter((r) => r.you).length,
			label === "delta" ? 0 : 1,
		);
	}
});

test("strength: members with a curve and a recent weigh-in, in integer points; what the viewer misses", async () => {
	const { v, text } = await view("alpha");
	const m = memberView(v);
	assertNoLeak(text, "alpha");
	assert.ok(m.member);
	assert.equal(m.strength.needs, null);
	assert.deepEqual(
		m.strength.pages.map((p) => p.title),
		["Overall", "Bench Press", "Squat"],
	);
	for (const page of m.strength.pages) {
		// alpha, bravo, charlie (delta has no weigh-in)
		assert.equal(page.rows.length, 2, "the last of three is hidden");
		for (const r of page.rows) assert.ok(Number.isInteger(r.points));
		assert.ok(!page.rows.some((r) => r.name === "Dan"));
	}
	const dan = memberView((await view("delta")).v);
	assert.ok(dan.member);
	assert.equal(dan.strength.needs, "weight");
	for (const page of dan.strength.pages) assert.equal(page.you, null);
});

test("updating the name and curve; no curve means discipline only", async () => {
	const r = await call("charlie", "PUT", { name: "Cyd the Great", sex: null });
	assert.equal(r.status, 200);
	const me = memberView(JSON.parse(r.text));
	assert.deepEqual(me.member, { name: "Cyd the Great", sex: null });
	assert.ok(me.member);
	assert.equal(me.strength.needs, "curve");
	const ana = memberView((await view("alpha")).v);
	assert.ok(ana.member);
	const week = ana.discipline.find((p) => p.week === lastWeek);
	assert.equal(week?.rows.find((p) => p.rank === 3)?.name, "Cyd the Great");
	// two members on the strength board now: only the first shows
	for (const page of ana.strength.pages) {
		assert.equal(page.rows.length, 1);
	}
	await call("charlie", "PUT", { name: "Cyd", sex: "f" });
});

test("leaving: the row goes, the member disappears from every board", async () => {
	const r = await call("delta", "DELETE");
	assert.equal(r.status, 200);
	assert.deepEqual(JSON.parse(r.text), {
		member: null,
		suggestedName: "Delta",
	});
	const { v, text } = await view("alpha");
	assert.ok(!text.includes("Dan"));
	const m = memberView(v);
	assert.ok(m.member);
	const week = m.discipline.find((p) => p.week === lastWeek);
	assert.ok(week);
	// three ranked now: the third is the last and is hidden
	assert.deepEqual(
		week.rows.map((r) => r.name),
		["Ana", "Ben"],
	);
	const cyd = memberView((await view("charlie")).v);
	assert.ok(cyd.member);
	assert.equal(cyd.discipline.find((p) => p.week === lastWeek)?.you?.rank, 3);
	// the logbook stays
	assert.ok(Object.keys((await read("delta")).workouts).length);
});

test("a member whose label lost its access drops out", async () => {
	// read from the rows: the name "Ben" is also inside the lift's name "Bench Press"
	const named = async () => {
		const m = memberView((await view("alpha")).v);
		assert.ok(m.member);
		const week = m.discipline.find((p) => p.week === lastWeek);
		return week?.rows.map((r) => r.name);
	};
	process.env.ACCESS_CODES = CODES.split(",")
		.filter((c) => !c.startsWith("bravo:"))
		.join(",");
	try {
		assert.deepEqual(await named(), ["Ana"]);
	} finally {
		process.env.ACCESS_CODES = CODES;
	}
	assert.deepEqual(await named(), ["Ana", "Ben"]);
});
