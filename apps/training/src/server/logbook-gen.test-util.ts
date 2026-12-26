// Generated logbooks for the storage tests: every shape a device or an older version may have written
// (keys absent, null or of another type, unknown keys, ids differing from their key, the legacy
// planSince, soft deletes, non-integer numbers, records the merge leaves out, U+0000 in text and keys), from a seeded random
// source so a failure is replayed by its seed. JSON values only: what a device sends over HTTP.

import { TEST_DAYS, testPlan } from "#/gym/plan.test-util";

/** A small seeded random source (mulberry32). */
export function rng(seed: number) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (n: number) => Math.floor(next() * n);
	const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
	const chance = (p: number) => next() < p;
	return { next, int, pick, chance };
}
export type Rng = ReturnType<typeof rng>;

const WORDS = [
	"Bench",
	"Squat",
	"Zoé",
	"pull-up",
	'"quoted"',
	"back\\slash",
	"line\nbreak",
	"emoji 💪",
	"تمرين",
	"",
	" spaced ",
	"<b>tag</b>",
	// Postgres refuses U+0000; the codec writes it (and its own escape, U+E000) reversibly
	"nul\u0000inside",
	"esc\uE000\uE002not a nul",
];
const NUMBERS = [
	0,
	1,
	2.5,
	46.5,
	0.1 + 0.2,
	-12.5,
	1e15,
	1e-7,
	100,
	8,
	3.3333333333333335,
	-1,
	22.75,
];
const ODD = [
	"text",
	true,
	false,
	{ nested: [1, { a: null }] },
	[1, "two", null],
	12,
	0.5,
];

const day = (r: Rng) =>
	`2026-${String(1 + r.int(12)).padStart(2, "0")}-${String(1 + r.int(28)).padStart(2, "0")}`;
const time = (r: Rng) =>
	r.chance(0.2)
		? 1_795_000_000_000 + r.int(1000) / 7
		: 1_795_000_000_000 + r.int(9e9);

type Rec = Record<string, unknown>;

/** Sets `key` on `o` by one of the modes a device may have written. */
function maybe(
	r: Rng,
	o: [string, unknown][],
	key: string,
	value: () => unknown,
	modes: { nullable?: boolean } = {},
) {
	const roll = r.next();
	if (roll < 0.35) return; // absent
	if (roll < 0.5) o.push([key, null]);
	else if (roll < 0.58 && !modes.nullable) o.push([key, r.pick(ODD)]);
	else o.push([key, value()]);
}

/** A few unknown keys (one may be "__proto__", kept as a key by JSON.parse). */
function extras(r: Rng, o: [string, unknown][]) {
	if (r.chance(0.15)) o.push(["fromTheFuture", r.pick(ODD)]);
	if (r.chance(0.05)) o.push(["__proto__", { polluted: true }]);
	if (r.chance(0.08)) o.push([`k${r.int(5)}`, r.pick([...WORDS, ...NUMBERS])]);
}

function set(r: Rng): Rec {
	const o: [string, unknown][] = [["id", `s${r.int(1e6)}`]];
	maybe(r, o, "w", () => r.pick(NUMBERS), { nullable: true });
	maybe(r, o, "reps", () => r.pick(NUMBERS), { nullable: true });
	maybe(r, o, "rir", () => r.pick(NUMBERS), { nullable: true });
	if (r.chance(0.8)) o.push(["done", r.chance(0.5)]);
	maybe(r, o, "warm", () => r.chance(0.5));
	extras(r, o);
	if (r.chance(0.3)) o.reverse();
	return Object.fromEntries(o);
}

function entry(r: Rng): Rec {
	const o: [string, unknown][] = [];
	maybe(r, o, "id", () => `e${r.int(1e6)}`);
	o.push(["key", r.pick(WORDS)], ["name", r.pick(WORDS)]);
	maybe(r, o, "ref", () => r.pick(WORDS));
	maybe(r, o, "swapped", () => r.chance(0.5));
	maybe(r, o, "assisted", () => r.chance(0.5));
	o.push(["sets", Array.from({ length: r.int(6) }, () => set(r))]);
	if (r.chance(0.3)) o.push(["note", r.pick(WORDS)]);
	extras(r, o);
	return Object.fromEntries(o);
}

export function workout(r: Rng, id: string, updatedAt = time(r)): Rec {
	const o: [string, unknown][] = [
		["id", r.chance(0.05) ? `${id}-other` : id],
		["dayId", r.pick(["push", "whole", "Zoé day", ""])],
		["date", day(r)],
		["startedAt", time(r)],
	];
	maybe(r, o, "endedAt", () => time(r), { nullable: true });
	maybe(r, o, "deload", () => r.chance(0.5));
	maybe(r, o, "planId", () => r.pick(["plan-a", "plan-b", ""]), {
		nullable: true,
	});
	o.push(["entries", Array.from({ length: r.int(5) }, () => entry(r))]);
	if (r.chance(0.3)) o.push(["note", r.pick(WORDS)]);
	o.push(["updatedAt", updatedAt]);
	maybe(r, o, "deleted", () => r.chance(0.5));
	extras(r, o);
	return Object.fromEntries(o);
}

export function body(r: Rng, id: string, updatedAt = time(r)): Rec {
	const o: [string, unknown][] = [
		["id", r.chance(0.05) ? `${id}-other` : id],
		["date", day(r)],
	];
	maybe(r, o, "weight", () => 50 + r.int(500) / 10, { nullable: true });
	maybe(r, o, "waist", () => 60 + r.int(400) / 10, { nullable: true });
	o.push(["updatedAt", updatedAt]);
	maybe(r, o, "deleted", () => r.chance(0.5));
	extras(r, o);
	return Object.fromEntries(o);
}

const PLANS: Rec[] = [
	{ ...testPlan("one") },
	{
		...testPlan("two", TEST_DAYS.slice(0, 2)),
		summary: "Two days",
		rules: [{ title: "Rest", body: "Two minutes." }],
		deloadEveryWeeks: 5,
	},
];

export function plan(r: Rng, id: string, updatedAt = time(r)): Rec {
	const base = r.pick(PLANS);
	const o: Rec = { ...structuredClone(base), id, updatedAt };
	if (r.chance(0.3)) o.deleted = r.chance(0.5);
	if (r.chance(0.2)) o.summary = r.pick(WORDS);
	if (r.chance(0.1)) o.unknownKey = r.pick(ODD);
	return o;
}

export function settings(r: Rng): Rec {
	const o: [string, unknown][] = [];
	if (r.chance(0.95)) o.push(["updatedAt", time(r)]);
	maybe(r, o, "deloadUntil", () => day(r));
	maybe(r, o, "restSound", () => r.chance(0.5));
	maybe(r, o, "planId", () => r.pick(["plan-a", "plan-b"]));
	maybe(r, o, "planUpdatedAt", () => time(r));
	// older logbooks: planSince, no planLog
	if (r.chance(0.3)) o.push(["planSince", time(r)]);
	if (r.chance(0.6))
		o.push([
			"planLog",
			Array.from({ length: r.int(4) }, () => ({
				id: r.chance(0.3) ? null : r.pick(["plan-a", "plan-b"]),
				at: time(r),
			})),
		]);
	extras(r, o);
	return Object.fromEntries(o);
}

/** A record the merge leaves out (the stored logbook never holds it). */
function invalid(r: Rng): unknown {
	return r.pick([
		null,
		"text",
		{ id: "x", date: "not a date", updatedAt: 1 },
		{ id: "x", dayId: "d", date: "2026-01-01", startedAt: 1, entries: "no" },
		{ id: "x", date: "2026-01-01", updatedAt: 1, weight: -3 },
	]);
}

/** A whole logbook as a device may send it. */
export function logbook(r: Rng, prefix = ""): Rec {
	const map = (n: number, make: (id: string) => unknown) =>
		Object.fromEntries(
			Array.from({ length: n }, (_, i) => {
				const id = `${prefix}${i}-${r.int(1e6)}${r.chance(0.03) ? "\u0000\uE000" : ""}`;
				return [id, r.chance(0.05) ? invalid(r) : make(id)];
			}),
		);
	return {
		v: 1,
		workouts: map(r.int(6), (id) => workout(r, id)),
		body: map(r.int(5), (id) => body(r, id)),
		...(r.chance(0.8) ? { plans: map(r.int(3), (id) => plan(r, id)) } : {}),
		settings: settings(r),
	};
}
