// The rules, each with the case that made it.

import assert from "node:assert/strict";
import { test } from "node:test";

import { FACT_KEYS, type Facts, type Search } from "../contract";
import { textsFor } from "../text";
import { isDone, readWish, wishNote } from "./asked";
import {
	type Between,
	clashesAt,
	isPast,
	type Timed,
	timesOf,
} from "./clashes";
import { costOf } from "./cost";
import { straightKm } from "./distance";
import { fitOf } from "./fit";
import { linkKey, linksIn, siteOf, wordsIn } from "./links";
import { sameHome, saysMore, surelyIs } from "./same";
import { countSteps, countWeeks, stageOf, timeline, waitsOf } from "./steps";
import { beginning, finds, namesHour } from "./words";

const facts = (some: Partial<Facts> = {}): Facts => ({
	...(Object.fromEntries(FACT_KEYS.map((k) => [k, null])) as Facts),
	...some,
});
const on = (site: string, some: Partial<Facts>) => ({
	site,
	facts: facts(some),
});

const FLAT = { surface: 42, rent: 800, place: "Harbour" };
const TEXT = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");

test("the same home on two sites: figures and a proof, never figures alone", () => {
	const photo = { photos: ["https://img.example/1.jpg"] };
	const cases: [Partial<Facts>, Partial<Facts>, "same" | "maybe" | "no"][] = [
		[{ ...FLAT, ...photo }, { ...FLAT, ...photo, surface: 42.4 }, "same"],
		[
			{ ...FLAT, description: TEXT },
			{ ...FLAT, description: `Nice! ${TEXT}` },
			"same",
		],
		// two flats alike in one new building
		[
			{ ...FLAT, address: "12 Mill Lane", floor: "2" },
			{ ...FLAT, address: "12 mill lane", floor: "3" },
			"no",
		],
		[
			{ ...FLAT, address: "12 Mill Lane", floor: "2" },
			{ ...FLAT, address: "12 Mill Lane.", floor: "2" },
			"same",
		],
		[
			{ ...FLAT, address: "12 Mill Lane" },
			{ ...FLAT, address: "12 Mill Lane" },
			"maybe",
		],
		// a street is not a door
		[
			{ ...FLAT, address: "Mill Lane", floor: "2" },
			{ ...FLAT, address: "Mill Lane", floor: "2" },
			"maybe",
		],
		[FLAT, FLAT, "maybe"],
		[FLAT, { ...FLAT, place: "Hill" }, "no"],
		[{ ...FLAT, ...photo }, { ...FLAT, ...photo, rent: 900 }, "no"],
		[{ ...FLAT, ...photo }, { ...FLAT, ...photo, rent: null }, "maybe"],
		// a rent with charges is not compared with a rent alone
		[
			{ ...FLAT, ...photo },
			{ ...FLAT, ...photo, rent: null, rentAll: 900 },
			"maybe",
		],
		[
			{ ...FLAT, ...photo, charges: 100 },
			{ ...FLAT, ...photo, rent: null, rentAll: 900 },
			"same",
		],
		[{ surface: 42 }, { surface: 42 }, "no"],
		// a postcode, a district or a flat is not a door
		...[
			"60301 Millbrook",
			"114 55 Millbrook",
			"Millbrook 4",
			"11e Millbrook",
		].map((address): [Partial<Facts>, Partial<Facts>, "maybe"] => [
			{ ...FLAT, address, floor: "2" },
			{ ...FLAT, address, floor: "2" },
			"maybe",
		]),
		// two doors are two homes, whatever the agency puts on both
		[
			{ ...FLAT, ...photo, description: TEXT, address: "12 Mill Lane" },
			{ ...FLAT, ...photo, description: TEXT, address: "48 Weir Street" },
			"no",
		],
		// one says less than the other, or says it another way
		[
			{ ...FLAT, ...photo, address: "12 Mill Lane, Harbour" },
			{ ...FLAT, ...photo, address: "12 Mill Lane, 60301 Millbrook" },
			"same",
		],
		[
			{ ...FLAT, ...photo, address: "Harbour" },
			{ ...FLAT, ...photo, address: "12 Mill Lane, Harbour" },
			"same",
		],
		// close, and not surely one: they are asked
		...[
			["12 Mill Lane, flat 3", "12 Mill Lane, flat 5"],
			["12 Mill Lane", "12b Mill Lane"],
			["12 Mill Lane", "12 St Mary's Road"],
			["12 Mill Lane", "Weir Street"],
			["1250 Mill Street", "1300 Mill Street"],
			["3 Harbour Court, 12 Mill Lane", "12 Mill Lane"],
		].map(([a, b]): [Partial<Facts>, Partial<Facts>, "maybe"] => [
			{ ...FLAT, ...photo, address: a },
			{ ...FLAT, ...photo, address: b },
			"maybe",
		]),
		// a floor in other words
		[
			{ ...FLAT, ...photo, address: "12 Mill Lane", floor: "3" },
			{ ...FLAT, ...photo, address: "12 Mill Lane", floor: "3rd floor" },
			"same",
		],
		[
			{ ...FLAT, ...photo, floor: "3" },
			{ ...FLAT, ...photo, floor: "third, on the left" },
			"same",
		],
		[
			{ ...FLAT, address: "12 Mill Lane", floor: "-1" },
			{ ...FLAT, address: "12 Mill Lane", floor: "1" },
			"no",
		],
		// one counts the bedrooms
		[{ ...FLAT, ...photo, rooms: 1 }, { ...FLAT, ...photo, rooms: 2 }, "maybe"],
		[{ ...FLAT, rooms: 1 }, { ...FLAT, rooms: 2 }, "no"],
		[{ ...FLAT, ...photo }, { ...FLAT, ...photo, place: "Hill" }, "maybe"],
		// one photo of many: the logo of an agency
		[
			{
				...FLAT,
				photos: ["https://img.example/1.jpg", "https://a", "https://b"],
			},
			{
				...FLAT,
				photos: ["https://img.example/1.jpg", "https://c", "https://d"],
			},
			"maybe",
		],
	];
	for (const [a, b, answer] of cases) {
		assert.equal(
			sameHome(on("a.example", a), on("b.example", b)).answer,
			answer,
			JSON.stringify([a, b]),
		);
		assert.equal(
			sameHome(on("b.example", b), on("a.example", a)).answer,
			answer,
		);
	}
	// one shows the rent alone, the other the rent with charges: asked, never joined
	const two = { rooms: 2, place: "Harbour" };
	const nearly: [Partial<Facts>, Partial<Facts>, "maybe" | "no"][] = [
		[{ ...FLAT, rent: 1150 }, { ...FLAT, rent: null, rentAll: 1210 }, "maybe"],
		[{ ...FLAT, rent: 1150 }, { ...FLAT, rent: null, rentAll: 1600 }, "no"],
		[{ ...two, rent: 1150 }, { ...two, rentAll: 1210 }, "maybe"],
		[{ ...two, rent: 1150 }, { ...two, rooms: 3, rentAll: 1210 }, "no"],
	];
	for (const [a, b, answer] of nearly)
		assert.equal(
			sameHome(on("a.example", a), on("b.example", b)).answer,
			answer,
			JSON.stringify([a, b]),
		);
	assert.equal(
		sameHome(
			on("a.example", { ...two, rent: 1150 }),
			on("a.example", { ...two, rentAll: 1210 }),
		).answer,
		"no",
	);
	assert.ok(saysMore("Quay Road", "12 Quay Road, Harbour"));
	assert.ok(!saysMore("12 Quay Road", "14 Quay Road, Harbour"));
	// one site: asked, never joined alone
	assert.equal(
		sameHome(
			on("a.example", { ...FLAT, ...photo }),
			on("a.example", { ...FLAT, ...photo }),
		).answer,
		"maybe",
	);
});

test("a home is joined only when nothing speaks against it", () => {
	const photo = { photos: ["https://img.example/1.jpg"] };
	const home = (id: string, ...adverts: ReturnType<typeof on>[]) => ({
		id,
		adverts,
	});
	const at = (site: string, more: Partial<Facts> = {}) =>
		on(site, { ...FLAT, ...photo, ...more });
	const never = () => false;
	const joins = (...args: Parameters<typeof surelyIs>) => {
		const { same, doubted } = surelyIs(...args);
		return [same.map((s) => s.id), doubted];
	};
	const b = home("b", at("b.example"));
	const a1 = home("a1", at("a.example"));
	const a2 = home("a2", at("a.example"));
	assert.deepEqual(joins(b, [a1], never), [["a1"], []]);
	assert.deepEqual(
		joins(b, [a1], () => true),
		[[], []],
	);
	// the same home on two other sites
	assert.deepEqual(joins(b, [a1, home("c", at("c.example"))], never), [
		["a1", "c"],
		[],
	]);
	// two flats of one building, with its photo: which one is it?
	assert.deepEqual(joins(b, [a1, a2], never), [[], ["a1", "a2"]]);
	// the second flat shows that the first was joined too soon
	const pair = home("a1", at("a.example"), at("b.example"));
	assert.deepEqual(joins(a2, [pair], never), [[], ["a1"]]);
	// every advert of the home is looked at
	const mixed = home(
		"c",
		at("c.example"),
		at("d.example", { address: "48 Weir Street" }),
	);
	assert.deepEqual(
		joins(
			home("b", at("b.example", { address: "12 Mill Lane" })),
			[mixed],
			never,
		)[0],
		[],
	);
	// its photo is also on a home that is surely another
	const other = home("other", at("c.example", { surface: 90, rent: 2000 }));
	assert.deepEqual(joins(b, [a1, other], never)[0], []);
});

test("a cost adds what is said, and names what is not", () => {
	const c = costOf(facts({ rent: 800.1, charges: 50.2, deposit: 800 }));
	assert.equal(c.rentAll, 850.3);
	assert.equal(c.monthly, 850.3);
	assert.equal(c.moveIn, 1650.3);
	assert.deepEqual(c.notSaid, ["Energy and other bills", "Agency fee"]);
	// charges not said: the rent alone is never shown as the whole
	assert.equal(costOf(facts({ rent: 800 })).rentAll, null);
	assert.ok(costOf(facts({ rent: 800 })).notSaid.includes("Charges"));
	assert.equal(costOf(facts()).monthly, null);
	// a fee of zero is said
	assert.ok(!costOf(facts({ fee: 0 })).notSaid.includes("Agency fee"));
});

const SEARCH: Search = {
	moveBy: null,
	rentMax: 900,
	surfaceMin: 40,
	furnished: "any",
	places: ["Harbour"],
	dailyPlace: null,
	dailyLat: null,
	dailyLng: null,
	mustHave: ["lift"],
	giveUpFirst: "surface",
};

test("what fits, what does not, and what nobody said", () => {
	const level = (f: Partial<Facts>, s = SEARCH) => fitOf(facts(f), s).level;
	const good = {
		rentAll: 900,
		surface: 40,
		place: "Old harbour",
		has: ["Lift"],
	};
	assert.equal(level(good), "fits");
	assert.equal(level({ ...good, has: null }), "so_far");
	// they would give the surface up first
	assert.equal(level({ ...good, surface: 38 }), "close");
	// the same 500 square feet, typed and rounded by a site
	assert.equal(
		level({ ...good, surface: 46.45 }, { ...SEARCH, surfaceMin: 46.4515 }),
		"fits",
	);
	assert.equal(level({ ...good, rentAll: 901 }), "misses");
	assert.equal(level({ ...good, hasNot: ["lift"], has: null }), "misses");
	// without charges it is already too much; under it, nobody knows yet
	assert.equal(level({ ...good, rentAll: null, rent: 950 }), "misses");
	assert.equal(level({ ...good, rentAll: null, rent: 850 }), "so_far");
	assert.equal(
		level(good, {
			...SEARCH,
			rentMax: null,
			surfaceMin: null,
			places: [],
			mustHave: [],
		}),
		null,
	);
});

test("two visits that cannot both be made", () => {
	const other: Timed = {
		id: "b",
		homeId: "home-b",
		homeName: "B",
		day: "2026-03-05",
		time: "18:00",
		minutes: null,
	};
	const kinds = (
		time: string,
		{ way, km = null }: { way?: number; km?: number | null } = {},
		o: Partial<Timed> = {},
	) => {
		const between: Between = () => ({
			distanceKm: km,
			way:
				way === undefined ? null : { minutes: way, means: "walk", by: "you" },
		});
		return clashesAt(
			{ id: "a", homeId: "home-a", minutes: null },
			{ day: "2026-03-05", time },
			[{ ...other, ...o }],
			between,
		).map((c) => [c.kind, c.gap]);
	};
	assert.deepEqual(kinds("18:15"), [["overlap", -15]]);
	assert.deepEqual(kinds("18:50", { way: 25 }), [["tight", 20]]);
	assert.deepEqual(kinds("18:50", { way: 20 }), []);
	// nobody gave the way: a question, not a figure
	assert.deepEqual(kinds("18:50", { km: 3 }), [["check", 20]]);
	assert.deepEqual(kinds("20:00", { km: 3 }), []);
	assert.deepEqual(kinds("18:50", { km: 0.1 }), []);
	// before midnight and after it
	assert.deepEqual(
		kinds("23:50", { way: 40 }, { day: "2026-03-06", time: "00:30" }),
		[["tight", 10]],
	);
	assert.deepEqual(kinds("18:30", {}, { homeId: "home-a" }), []);
});

test("the times a visit takes: agreed, asked for, or the only one on offer", () => {
	const now = { day: "2026-03-05", time: "18:20" };
	const slot = (time: string, day = "2026-03-05") => ({ day, time });
	const v = {
		status: "offered" as const,
		day: null,
		time: null,
		minutes: null,
		slots: [slot("18:00"), slot("19:00"), slot("20:00")],
	};
	const agreed = { ...v, ...slot("19:00"), status: "accepted" as const };
	const wish = (kind: string, note: string | null = null) => ({ kind, note });
	// two are left: another one may fit
	assert.deepEqual(timesOf(v, null, now), []);
	assert.deepEqual(timesOf({ ...v, slots: v.slots.slice(0, 2) }, null, now), [
		slot("19:00"),
	]);
	const accept = wish("accept_visit", wishNote(slot("20:00"), "I am late"));
	assert.deepEqual(timesOf(v, accept, now), [slot("20:00")]);
	assert.deepEqual(timesOf(agreed, null, now), [slot("19:00")]);
	const move = wish("move_visit", wishNote(slot("20:00")));
	assert.deepEqual(timesOf(agreed, move, now), [slot("20:00"), slot("19:00")]);
	assert.deepEqual(timesOf(agreed, wish("decline_visit"), now), []);
	assert.deepEqual(timesOf({ ...agreed, status: "declined" }, null, now), []);
	// agreed: until its end. Offered: until its hour
	const late = (minutes: number | null, status: "accepted" | "offered") =>
		isPast({ status, minutes }, "2026-03-05", "18:00", now);
	assert.deepEqual(
		[late(null, "accepted"), late(15, "accepted"), late(60, "offered")],
		[false, true, true],
	);
});

test("only the state they asked for ends what they asked", () => {
	const v = { status: "accepted" as const, day: "2026-03-10", time: "18:00" };
	const done = (kind: string, more = {}, note: string | null = null) =>
		isDone({ kind, note }, { ...v, ...more });
	assert.equal(done("accept_visit", { status: "offered" }), false);
	assert.equal(done("accept_visit"), true);
	assert.equal(done("decline_visit", { time: "19:00" }), false);
	assert.equal(done("decline_visit", { status: "declined" }), true);
	assert.equal(done("move_visit", {}, "any evening"), false);
	assert.equal(done("move_visit", {}, "2026-03-10 at 19:00"), false);
	assert.equal(done("move_visit", {}, "2026-03-10 at 18:00. Thanks"), true);
	assert.deepEqual(readWish("2026-03-10 at 18:00. Thanks"), {
		at: { day: "2026-03-10", time: "18:00" },
		words: "Thanks",
	});
});

test("the steps read the visits, and count a home once", () => {
	const step = (
		kind: "written" | "answered" | "replied",
		day: string,
		at = 0,
	) => ({
		id: `${kind}-${day}`,
		kind,
		day,
		note: null,
		at,
	});
	const visited = timeline(
		[step("answered", "2026-03-02"), step("written", "2026-03-01")],
		[{ status: "done", day: "2026-03-04", offeredOn: "2026-03-02", at: 5 }],
	);
	assert.deepEqual(
		visited.map((s) => s.kind),
		["written", "answered", "visit_offered", "visited"],
	);
	assert.equal(stageOf(visited), "visited");
	assert.equal(stageOf([]), "prepared");
	assert.match(waitsOf("answered", null) ?? "", /your turn/);
	assert.equal(waitsOf("replied", null), null);
	const counts = countSteps([
		visited,
		timeline(
			[step("written", "2026-03-01"), step("written", "2026-03-03", 1)],
			[],
		),
		// prepared only: nothing left
		[],
	]);
	assert.deepEqual(
		counts.map((c) => c.count),
		[2, 1, 0, 1, 1],
	);
	const weeks = countWeeks(
		["2026-03-01", "2026-03-02"],
		["2026-03-04"],
		"2026-03-04",
		1,
	);
	assert.deepEqual(weeks.slice(-2), [
		{ start: "2026-02-23", written: 1, visits: 0 },
		{ start: "2026-03-02", written: 1, visits: 1 },
	]);
});

test("one page is one link, whatever a shared link carries", () => {
	const key = linkKey("https://homes.example/ad/12?b=2&a=1");
	for (const same of [
		"https://www.homes.example/ad/12/?a=1&b=2&utm_source=mail",
		"http://m.homes.example/ad/12?fbclid=x&b=2&a=1#photos",
	])
		assert.equal(linkKey(same), key);
	assert.notEqual(linkKey("https://homes.example/ad/13?a=1&b=2"), key);
	assert.equal(siteOf("https://www.Homes.example/x"), "homes.example");
	// a site that puts its pages after the #
	assert.notEqual(
		linkKey("https://homes.example/#/ad/1"),
		linkKey("https://homes.example/#/ad/2"),
	);
	assert.deepEqual(linksIn("Look at this one (https://homes.example/ad/12)."), [
		"https://homes.example/ad/12",
	]);
	assert.deepEqual(linksIn("javascript:alert(1)"), []);
	const [one, two] = ["https://homes.example/1", "https://flats.example/2"];
	for (const between of ["\n", " and ", ",", ""])
		assert.deepEqual(linksIn(`${one}${between}${two} ${one}?utm_id=3`), [
			one,
			two,
		]);
	// a browser may copy an address without its beginning
	assert.deepEqual(linksIn("Seen on www.homes.example/ad/3, nice"), [
		"https://www.homes.example/ad/3",
	]);
	assert.deepEqual(linksIn(" homes.example/ad/4 "), [
		"https://homes.example/ad/4",
	]);
	assert.deepEqual(linksIn("Call me at 6.30pm/7pm or by mail"), []);
	// one address inside another is one link
	assert.equal(linksIn(`https://go.example/?to=${one}`).length, 1);
});

test("what was said around a link is kept when it says something", () => {
	const link = "https://homes.example/1";
	assert.equal(wordsIn(link), null);
	assert.equal(wordsIn("homes.example/1"), null);
	assert.equal(wordsIn(`Look: ${link}`), null);
	assert.equal(wordsIn(`${link} 1150 all in`), `${link} 1150 all in`);
	assert.equal(
		wordsIn(` My cousin rents this\n${link} `),
		`My cousin rents this\n${link}`,
	);
	assert.equal(beginning(`${link}\n!!\nHi all, a flat`, 70), "Hi all, a flat");
	assert.equal(beginning("Two rooms, by the park", 12), "Two rooms…");
	assert.equal(beginning(link, 70), null);
	assert.ok(finds(["Bright two rooms", null, "Quay Road"], "quay BRI"));
	assert.ok(!finds(["Bright two rooms"], "quay"));
});

test("an answer that names an hour, however people write it", () => {
	for (const text of [
		"Saturday at 18:30?",
		"come at 6pm",
		"Tuesday 6.30 pm",
		"samedi 14h30",
		"um 18 Uhr",
		"around noon",
		"Friday at half past two",
		"at 5 o'clock",
	])
		assert.ok(namesHour(text), text);
	for (const text of [
		"£950 pm plus bills",
		"1,150 pm",
		"I answer within 48h",
		"It was built in 1930",
		"12 Quay Road, second bell",
		"it is 42.5 m2",
	])
		assert.ok(!namesHour(text), text);
});

test("the distance is a straight line, or nothing", () => {
	const km = straightKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
	assert.ok(km && Math.abs(km - 111.2) < 0.1);
	assert.equal(straightKm({ lat: 0, lng: null }, { lat: 0, lng: 1 }), null);
});

test("a home is measured the way the person says it", () => {
	const of = (locale: string) =>
		textsFor({ locale, currency: "EUR", units: { distance: "mi" } });
	assert.equal(of("en-GB").area(42), "42 m²");
	assert.equal(of("en-US").area(42), "452 sq ft");
	assert.equal(of("en-GB").distance(3.2), "2 mi");
	assert.equal(of("en-GB").money(850), "€850");
	assert.equal(of("en-GB").money(850.5), "€850.50");
});
