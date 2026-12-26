// Run: node --import ./scripts/ts-hooks.mjs --test src/server/logbook-storage.test.ts
// The logbook in tables gives back exactly what a device wrote, and merges exactly as one document
// would: a store of JSON texts is the reference. On PGlite in memory.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { and, eq } from "drizzle-orm";

import { migrations } from "#/db/migrations";
import { db as pg, tables as schema, workoutSets, workouts } from "#/db/schema";
import {
	emptyLogbook,
	type Logbook,
	mergeLogbooks,
	type Workout,
} from "#/gym/types";

import { decodeLogbook, encodeLogbook } from "./logbook-codec.server";
import * as gen from "./logbook-gen.test-util";
import { people } from "./people.test-util";

const {
	db: tables,
	read: readLogbook,
	write: writeLogbook,
	close,
} = await people("alice", "bob");
after(close);

/** A generated document, as the server receives it (parsed JSON: any shape). */
function received(doc: unknown): Logbook {
	const parsed: unknown = JSON.parse(JSON.stringify(doc));
	if (!isLogbookDoc(parsed)) throw new Error("generator made no logbook");
	return parsed;
}
function isLogbookDoc(x: unknown): x is Logbook {
	return Boolean(x) && typeof x === "object";
}

/** The reference: a JSON text per owner. */
function fileStore() {
	const files = new Map<string, string>();
	const read = (owner: string): Logbook => {
		const text = files.get(owner);
		return text === undefined
			? emptyLogbook()
			: mergeLogbooks(emptyLogbook(), received(JSON.parse(text)));
	};
	const write = (owner: string, incoming: Logbook): Logbook => {
		const merged = mergeLogbooks(read(owner), incoming);
		files.set(owner, JSON.stringify(merged));
		return merged;
	};
	return { read, write };
}

/**
 * mergeLogbooks(emptyLogbook(), x), except for the rare documents the merge does not settle in one pass
 * (a planId of another type and no planLog: the first pass logs it, the second drops the entry). For
 * those a file gives the second pass, and so do the tables. Counted, to show the
 * generator reaches both cases.
 */
const twoPasses = { n: 0 };
function expectedRead(original: Logbook): Logbook {
	const once = mergeLogbooks(emptyLogbook(), original);
	const twice = mergeLogbooks(emptyLogbook(), received(once));
	try {
		assert.deepStrictEqual(twice, once);
		return once;
	} catch {
		twoPasses.n++;
		return twice;
	}
}

test("the codec: 400 generated logbooks, encoded to rows and rebuilt, equal the merged original", () => {
	twoPasses.n = 0;
	for (let seed = 1; seed <= 400; seed++) {
		const original = received(gen.logbook(gen.rng(seed)));
		const merged = mergeLogbooks(emptyLogbook(), original);
		const rows = encodeLogbook("me", merged);
		const back = mergeLogbooks(emptyLogbook(), decodeLogbook(rows));
		assert.deepStrictEqual(back, expectedRead(original), `seed ${seed}`);
	}
	assert.ok(twoPasses.n < 40, `${twoPasses.n} documents needed two passes`);
});

test("the database: 80 generated logbooks written then read back equal mergeLogbooks(emptyLogbook(), original)", async () => {
	const files = fileStore();
	for (let seed = 1; seed <= 80; seed++) {
		const owner = `owner-${seed}`;
		const original = received(gen.logbook(gen.rng(1000 + seed)));
		const saved = await writeLogbook(owner, original);
		// the answer to a write is the merge itself, never read back (as before)
		assert.deepStrictEqual(
			saved,
			mergeLogbooks(emptyLogbook(), original),
			`seed ${seed}: the answer`,
		);
		const read = await readLogbook(owner);
		assert.deepStrictEqual(
			read,
			expectedRead(original),
			`seed ${seed}: read back`,
		);
		// and what the JSON file gave back
		files.write(owner, original);
		assert.deepStrictEqual(read, files.read(owner), `seed ${seed}: as a file`);
	}
});

test("order is kept: exercises and sets come back in the order written", async () => {
	const book = emptyLogbook();
	const sets = Array.from({ length: 12 }, (_, i) => ({
		id: `s${11 - i}`,
		w: 74 - i * 1.5,
		reps: 5 + (i % 3),
		rir: i % 4,
		done: i % 2 === 0,
	}));
	book.workouts.w1 = {
		id: "w1",
		dayId: "push",
		date: "2027-03-01",
		startedAt: 1,
		updatedAt: 2,
		entries: ["Zed", "Alpha", "Mid"].map((name, i) => ({
			id: `e${3 - i}`,
			key: name.toLowerCase(),
			name,
			sets: i === 0 ? sets : sets.slice(0, 2),
		})),
	};
	await writeLogbook("order", book);
	const back = await readLogbook("order");
	assert.deepStrictEqual(
		back.workouts.w1.entries.map((e) => e.name),
		["Zed", "Alpha", "Mid"],
	);
	assert.deepStrictEqual(back.workouts.w1.entries[0].sets, sets);
});

test("two devices: 40 random sequences of writes merge in the tables exactly as in the file", async () => {
	for (let seed = 1; seed <= 40; seed++) {
		const r = gen.rng(5000 + seed);
		const owner = `pair-${seed}`;
		const files = fileStore();
		const ids = Array.from({ length: 6 }, (_, i) => `id${i}`);
		let clock = 1_795_000_000_000;
		const devices = [emptyLogbook(), emptyLogbook()];
		for (let step = 0; step < 25; step++) {
			const d = r.int(2);
			const local = structuredClone(devices[d]);
			// a change on this device: a new or edited record, sometimes with an older or equal clock
			const at = r.chance(0.2) ? clock - r.int(3) : (clock += 1 + r.int(5));
			const id = r.pick(ids);
			const kind = r.int(4);
			const change = received(
				kind === 0
					? {
							v: 1,
							workouts: { [id]: gen.workout(r, id, at) },
							body: {},
							settings: {},
						}
					: kind === 1
						? {
								v: 1,
								workouts: {},
								body: { [id]: gen.body(r, id, at) },
								settings: {},
							}
						: kind === 2
							? {
									v: 1,
									workouts: {},
									body: {},
									plans: { [id]: gen.plan(r, id, at) },
									settings: {},
								}
							: {
									v: 1,
									workouts: {},
									body: {},
									settings: { ...gen.settings(r), updatedAt: at },
								},
			);
			const next = mergeLogbooks(local, change);
			// the device syncs (sometimes it stays offline and syncs later)
			if (r.chance(0.7)) {
				const db = await writeLogbook(owner, next);
				const file = files.write(owner, next);
				assert.deepStrictEqual(db, file, `seed ${seed} step ${step}: answer`);
				devices[d] = mergeLogbooks(next, db);
			} else devices[d] = next;
			assert.deepStrictEqual(
				await readLogbook(owner),
				files.read(owner),
				`seed ${seed} step ${step}: stored`,
			);
		}
	}
});

test("a write stores only what changed: an unchanged workout keeps its rows", async () => {
	const owner = "alice";
	const r = gen.rng(77);
	const doc = received({
		v: 1,
		workouts: { a: gen.workout(r, "a", 10), b: gen.workout(r, "b", 10) },
		body: {},
		settings: { updatedAt: 1 },
	});
	await writeLogbook(owner, doc);
	// a marker on b's row: rewritten rows would lose it
	await tables
		.update(workouts)
		.set({ note: "marker" })
		.where(and(eq(workouts.owner, owner), eq(workouts.id, "b")));
	const a2 = received({
		v: 1,
		workouts: { a: gen.workout(r, "a", 20) },
		body: {},
		settings: {},
	});
	await writeLogbook(owner, a2);
	const back = await readLogbook(owner);
	assert.equal(back.workouts.b.note, "marker");
	assert.equal(back.workouts.a.updatedAt, 20);
	// and the sets of a are a's new ones only (the old ones went with the workout)
	const setRows = await tables.select().from(workoutSets);
	const aSets = setRows.filter((s) => s.owner === owner && s.workoutId === "a");
	const want = back.workouts.a.entries.reduce((n, e) => n + e.sets.length, 0);
	assert.equal(aSets.length, want);
});

test("writes for one owner run one after the other: none is lost", async () => {
	const owner = "bob";
	await Promise.all(
		Array.from({ length: 20 }, (_, i) =>
			writeLogbook(owner, {
				...emptyLogbook(),
				body: {
					[`b${i}`]: {
						id: `b${i}`,
						date: "2027-03-01",
						weight: 61 + i,
						updatedAt: 1 + i,
					},
				},
			}),
		),
	);
	assert.equal(Object.keys((await readLogbook(owner)).body).length, 20);
});

// Two instances of the app on one Postgres (a deploy overlap): the owner's lock lives in the database,
// so their writes of the same record run one after the other. Without it, two writes replacing one
// workout would collide on its key or lose the newer copy. Only with TEST_POSTGRES_URL (PGlite has one
// connection, where the lock cannot be seen from outside).
const PG = process.env.TEST_POSTGRES_URL;
test(
	"two instances on one Postgres: writes of one owner never interleave",
	{ skip: PG ? false : "TEST_POSTGRES_URL not set" },
	async () => {
		if (!PG) return;
		const { freshPostgresDatabase } =
			await import("@lifewright/platform/testing");
		const { openDatabase } = await import("@lifewright/platform/db");
		const { allMigrations } =
			await import("../../../../packages/app/src/server/migrations");
		const { mergeWrite } = await import("./logbook.server");
		const fresh = await freshPostgresDatabase(PG);
		const where = {
			url: fresh.url,
			migrations: allMigrations(migrations()),
			pgSchema: pg.schemaName,
		};
		const one = await openDatabase(schema, where);
		const two = await openDatabase(schema, where);
		try {
			const r = gen.rng(9);
			const base: Workout = {
				id: "w",
				dayId: "push",
				date: "2027-03-01",
				startedAt: 1,
				entries: [
					{
						id: "e",
						key: "bench",
						name: "Bench",
						sets: [{ id: "s", w: 43, reps: 9, rir: 2, done: true }],
					},
				],
				updatedAt: 1,
			};
			const order = Array.from({ length: 30 }, (_, i) => i + 1).sort(
				() => r.next() - 0.5,
			);
			await Promise.all(
				order.map((n, i) =>
					mergeWrite((i % 2 ? one : two).db, "alice", {
						...emptyLogbook(),
						workouts: {
							w: { ...structuredClone(base), note: `n${n}`, updatedAt: n },
						},
						settings: { updatedAt: n, restSound: n % 2 === 0 },
					}),
				),
			);
			const [w] = await one.db.select().from(workouts);
			assert.equal(w.updatedAtMs, 30);
			assert.equal(w.note, "n30");
		} finally {
			await one.close();
			await two.close();
			await fresh.drop();
		}
	},
);
