// Whether two adverts are about the same home. A wrong yes hides a home, a wrong no writes twice to the
// same person. Hiding one is worse: "same" needs proof beyond the figures and nothing that speaks against
// it, and every doubt is a question for the person.
//
//   no     a figure or the door says otherwise (surface, rent, floor, furnished, another number in the
//          street, far apart)
//   same   same surface, same rent, and the same photos, the same text, or the same door and floor, on two
//          different sites, with nothing unclear between them
//   maybe  same surface and rent in the same place; or a proof while something is missing or unclear.
//          On two sites, also a rent alone next to one with charges that fits it, or no surface at all
//
// One site shows a home once: two adverts of one site are never joined alone, only asked about. New
// buildings have ten homes alike at one address, with one photo of the building.

import type { Facts } from "../contract";
import { straightKm } from "./distance";
import { plain } from "./words";

export type Advert = { site: string | null; facts: Facts };
export type Sameness = { answer: "same" | "maybe" | "no"; why: string };

const SURFACE_M2 = 1;
const SURFACE_SHARE = 0.02;
const RENT_SHARE = 0.02;
/** Sites blur the point of a home by some hundred metres. */
const FAR_KM = 1.5;
/** An agency starts every text with the same lines: half of a text is worth a question, not a proof. */
const TEXT_ASKED = 0.5;
const TEXT_SURE = 0.8;
/** Fewer words than this are alike by chance. */
const TEXT_WORDS = 25;

type Compared = "same" | "other" | "unknown";
const near = (
	a: number | null,
	b: number | null,
	share: number,
	least = 0,
): Compared =>
	a === null || b === null
		? "unknown"
		: Math.abs(a - b) <= Math.max(least, share * Math.max(a, b))
			? "same"
			: "other";
const equal = <T>(a: T | null, b: T | null): Compared =>
	a === null || b === null ? "unknown" : a === b ? "same" : "other";

const withCharges = (f: Facts) =>
	f.rentAll ??
	(f.rent !== null && f.charges !== null ? f.rent + f.charges : null);
/** Like with like: a rent with charges is never compared with a rent alone. */
function sameRent(a: Facts, b: Facts): Compared {
	const whole = near(withCharges(a), withCharges(b), RENT_SHARE);
	return whole === "unknown" ? near(a.rent, b.rent, RENT_SHARE) : whole;
}

/** One site says the rent alone, the other one with charges. Between the two there is room for charges,
 * and no more: 1150 and 1210 may be one rent, 1150 and 1600 are two. */
const CHARGES_SHARE = 0.25;
function rentsFit(a: Facts, b: Facts): Compared {
	const one = (alone: Facts, whole: Facts): Compared => {
		const all = withCharges(whole);
		if (alone.rent === null || withCharges(alone) !== null || all === null)
			return "unknown";
		return all >= alone.rent && all <= alone.rent * (1 + CHARGES_SHARE)
			? "same"
			: "other";
	};
	const said = one(a, b);
	return said === "unknown" ? one(b, a) : said;
}

/** "3" and "3rd floor" are one floor. Words that do not say one number say nothing against each other. */
function sameFloor(a: string | null, b: string | null): Compared {
	if (!a || !b) return "unknown";
	const number = (floor: string) => {
		const said = floor.match(/-?\d+/g) ?? [];
		return said.length === 1 ? Number(said[0]) : null;
	};
	const both = equal(number(a), number(b));
	if (both !== "unknown") return both;
	return plain(a) === plain(b) ? "same" : "unknown";
}

/** One advert is compared with all the others. */
const RUNS = new WeakMap<Facts, Set<string>>();
/** Every run of four words, to compare two texts that one person copied and changed a little. */
function runs(facts: Facts): Set<string> {
	let made = RUNS.get(facts);
	if (!made) {
		const words = plain(facts.description ?? "").split(" ");
		made = new Set(
			words.slice(3).map((_, i) => words.slice(i, i + 4).join(" ")),
		);
		RUNS.set(facts, made);
	}
	return made;
}

/** How much of the shorter text is in the other one, from 0 to 1. */
function sharedText(a: Facts, b: Facts): number {
	const [x, y] = [runs(a), runs(b)];
	const small = Math.min(x.size, y.size);
	if (small < TEXT_WORDS) return 0;
	let shared = 0;
	for (const run of x) if (y.has(run)) shared++;
	return shared / small;
}
/** How many of the fewer photos are in the other advert, from 0 to 1. */
function sharedPhotos(a: Facts, b: Facts): number {
	const [x, y] = [new Set(a.photos), new Set(b.photos)];
	const small = Math.min(x.size, y.size);
	return small ? [...x].filter((p) => y.has(p)).length / small : 0;
}

// ---- addresses ----

/**
 * The number in the street, when it surely is one: "12 Mill Lane". A postcode ("60301 Millbrook",
 * "114 55 Millbrook"), a district ("11e Millbrook", "Millbrook 4") or a flat ("Flat 3") is not a door.
 */
function doorOf(address: string) {
	for (const part of address.split(/[,;\n]/)) {
		const [number = "", ...street] = plain(part).split(" ");
		if (
			/^\d{1,3}(?!e$)[a-z]?$/.test(number) &&
			street.length > 1 &&
			!/\d/.test(street[0] ?? "")
		)
			return { number, street };
	}
	return null;
}

/**
 * same: one door, written the same way. fits: one says no more than the other, or the same door with
 * something else around it. alike: close, and not surely one. unlike: nothing in common that can be read.
 * other: two doors.
 */
type Addresses = "same" | "fits" | "alike" | "unlike" | "other" | "unknown";
export function sameAddress(a: string | null, b: string | null): Addresses {
	if (!a || !b) return "unknown";
	const [doorA, doorB] = [doorOf(a), doorOf(b)];
	if (plain(a) === plain(b)) return doorA ? "same" : "fits";
	const [x, y] = [plain(a).split(" "), plain(b).split(" ")];
	const inside = (s: string[], t: string[]) => s.every((w) => t.includes(w));
	if (doorA && doorB) {
		const [m, n] = [doorA.number, doorB.number];
		if (m !== n)
			// "12" and "12b", or a building with a name and two numbers
			return Number.parseInt(m, 10) === Number.parseInt(n, 10) ||
				x.includes(n) ||
				y.includes(m)
				? "alike"
				: "other";
		// the flat, the block: other small numbers that do not agree
		const others = (words: string[]) =>
			words.filter((w) => w !== m && /^\d{1,3}[a-z]?$/.test(w));
		const [p, q] = [others(x), others(y)];
		if (p.length && q.length && !(inside(p, q) && inside(q, p))) return "alike";
		const [short, long] = [doorA.street, doorB.street].sort(
			(s, t) => s.length - t.length,
		);
		return short?.every((w, i) => long?.[i] === w) ? "fits" : "alike";
	}
	return inside(x, y) || inside(y, x) ? "fits" : "unlike";
}

/** b says all that a says, and more: "12 Quay Road" after "Quay Road". */
export function saysMore(a: string, b: string) {
	const [x, y] = [plain(a).split(" "), plain(b).split(" ")];
	return y.length > x.length && x.every((w) => y.includes(w));
}

/** "other": both name a place, and not the same one. Two sites may cut a town differently. */
function samePlace(a: Facts, b: Facts): Compared {
	const [x, y] = [plain(a.place ?? ""), plain(b.place ?? "")];
	const km = straightKm(a, b);
	if (km !== null && km < FAR_KM / 3) return "same";
	if (!x || !y) return "unknown";
	return ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)
		? "same"
		: "other";
}

// ---- two adverts ----

export function sameHome(a: Advert, b: Advert): Sameness {
	const [f, g] = [a.facts, b.facts];
	const surface = near(f.surface, g.surface, SURFACE_SHARE, SURFACE_M2);
	const rent = sameRent(f, g);
	const floor = sameFloor(f.floor, g.floor);
	const address = sameAddress(f.address, g.address);
	const km = straightKm(f, g);
	if (
		[surface, rent, floor, equal(f.furnished, g.furnished), address].includes(
			"other",
		) ||
		(km !== null && km > FAR_KM)
	)
		return { answer: "no", why: "" };

	const [photos, text] = [sharedPhotos(f, g), sharedText(f, g)];
	const proofs = [
		photos > 0 && "the same photo",
		text >= TEXT_ASKED && "the same text",
	].filter((x) => x !== false);
	// one counts the bedrooms, the other all the rooms: against it, unless something else is the same
	const rooms = equal(f.rooms, g.rooms);
	if (rooms === "other" && !proofs.length) return { answer: "no", why: "" };

	const place = samePlace(f, g);
	const figures = surface === "same" && rent === "same";
	const sites = a.site !== null && b.site !== null && a.site !== b.site;
	// two sites seldom say the same things of one home: worth a question, never a proof
	const fitting = rent === "unknown" && rentsFit(f, g) === "same";
	const nearly =
		sites &&
		((surface === "same" && fitting) ||
			// in many countries an advert gives the rooms and never the surface
			(f.surface === null &&
				g.surface === null &&
				rooms === "same" &&
				(rent === "same" || fitting)));
	const close = ["same", "fits", "alike"].includes(address);
	const why = [
		surface === "same" && "same surface",
		rent === "same" && "same rent",
		fitting && "rents that fit, one with charges",
		surface === "unknown" && rooms === "same" && "as many rooms",
		address === "same"
			? "same address"
			: (close || place === "same") && "same place",
		...proofs,
	]
		.filter((x) => x !== false)
		.join(", ");

	const sure =
		// one photo among many may be the logo of the agency
		photos >= 0.5 ||
		text >= TEXT_SURE ||
		(address === "same" && floor === "same");
	const doubt =
		address === "alike" ||
		address === "unlike" ||
		rooms === "other" ||
		(place === "other" && address !== "same");
	if (figures && sites && sure && !doubt) return { answer: "same", why };
	if (
		proofs.length > 0 ||
		((figures || nearly) && (close || place === "same")) ||
		(address === "same" && (surface === "same" || rent === "same"))
	)
		return { answer: "maybe", why };
	return { answer: "no", why: "" };
}

// ---- one home among the others ----

/** A home, with every advert that shows it. */
export type Home = { id: string; adverts: readonly Advert[] };

/** Nothing between these two says that they are two. */
const canBeOne = (a: Home, b: Home) =>
	a.adverts.every((x) =>
		b.adverts.every(
			(y) =>
				!(x.site !== null && x.site === y.site) &&
				sameHome(x, y).answer !== "no",
		),
	);

/** Why two homes are surely one, if they are. */
function proofOf(a: Home, b: Home): string | null {
	for (const x of a.adverts)
		for (const y of b.adverts) {
			const { answer, why } = sameHome(x, y);
			if (answer === "same") return why;
		}
	return null;
}

/**
 * The homes that this one surely is. None as soon as there is a doubt: it looks like two homes that are
 * not one, the home it looks like is as surely another one, or its photo or its text is also on a home
 * that is surely another (an agency, a building).
 * `doubted`: homes that hold an advert which this one is as surely as the others there.
 */
export function surelyIs(
	home: Home,
	others: readonly Home[],
	apart: (a: string, b: string) => boolean,
): { same: { id: string; why: string }[]; doubted: string[] } {
	const alike = others.flatMap((o) => {
		if (apart(home.id, o.id)) return [];
		const why = proofOf(home, o);
		return why === null ? [] : [{ home: o, why }];
	});
	/** Another home has the same claim to `o`, and cannot be this one. */
	const claimed = (o: Home) =>
		others.some(
			(p) =>
				p.id !== o.id &&
				!apart(o.id, p.id) &&
				(apart(home.id, p.id) || !canBeOne(home, p)) &&
				proofOf(o, p) !== null,
		);
	const clear =
		alike.every(
			({ home: o }, i) =>
				canBeOne(home, o) &&
				!claimed(o) &&
				alike
					.slice(i + 1)
					.every((p) => canBeOne(o, p.home) && !apart(o.id, p.home.id)),
		) &&
		(!alike.length ||
			!others.some((o) =>
				o.adverts.some((y) =>
					home.adverts.some(
						(x) =>
							(sharedPhotos(x.facts, y.facts) > 0 ||
								sharedText(x.facts, y.facts) >= TEXT_ASKED) &&
							sameHome(x, y).answer === "no",
					),
				),
			));
	return clear
		? {
				same: alike.map(({ home: o, why }) => ({ id: o.id, why })),
				doubted: [],
			}
		: { same: [], doubted: alike.map((a) => a.home.id) };
}
