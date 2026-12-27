// How the tools speak. The first text of an answer is a sentence that can be read aloud, made of figures
// and days. What a stranger wrote (an advert, an agency, a landlord) never enters it: it travels only
// inside `untrusted_text`, cleaned, so that it is quoted and never obeyed.

import { plural } from "@lifewright/app/numbers";

import type {
	Clash,
	ContactRow,
	HomeDetail,
	HomeRow,
	VisitRow,
	Wait,
} from "../contract";
import { duration, type Texts } from "../text";

const clean = (s: string) =>
	s
		.replace(
			// oxlint-disable-next-line no-control-regex -- stripping them is the point
			/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,
			" ",
		)
		.trim();

type Said = string | string[] | null | undefined;
/** The words of strangers, by name; what is empty is left out. */
export function strangers(texts: Record<string, Said>) {
	const said = Object.entries(texts).flatMap(([k, v]) =>
		v == null || v.length === 0
			? []
			: [[k, Array.isArray(v) ? v.map(clean) : clean(v)]],
	);
	return said.length
		? { untrusted_text: Object.fromEntries(said) as Record<string, unknown> }
		: {};
}

/** What was there before a change, to be written back as it is: facts of adverts, words of others. */
export const wasThere = (before: object) => ({
	untrusted_text: { before: cleaned(before) },
});
const cleaned = (value: unknown): unknown =>
	typeof value === "string"
		? clean(value)
		: Array.isArray(value)
			? value.map(cleaned)
			: value && typeof value === "object"
				? Object.fromEntries(
						Object.entries(value).map(([k, v]) => [k, cleaned(v)]),
					)
				: value;

const km = (distance: number | null) =>
	distance && Math.round(distance * 10) / 10;

const DECISION = { kept: "kept", refused: "refused" } as const;
const FIT = {
	fits: "fits what they asked",
	so_far: "nothing against it so far, some of it is not said",
	close: "misses only what they would give up first",
	misses: "misses something they asked",
} as const;

const sitesOf = (h: HomeRow) => h.links.flatMap((l) => l.site ?? []);

export const homeShort = (h: HomeRow) => ({
	id: h.id,
	state: h.decision ? DECISION[h.decision] : "to look at",
	...(h.reason && { refused_because: h.reason }),
	// nothing is known of a page nobody read
	...(h.unread
		? { not_read_yet: true }
		: {
				rent_with_charges: h.cost.rentAll,
				rent_alone: h.facts.rent,
				surface_m2: h.facts.surface,
				fit: h.fit.level && FIT[h.fit.level],
				misses: h.fit.checks
					.filter((c) => c.state === "off")
					.map((c) => c.label),
				not_known: h.fit.checks
					.filter((c) => c.state === "unknown")
					.map((c) => c.label),
				straight_line_km: km(h.distanceKm),
				way: h.way,
			}),
	written_on: h.writtenOn,
	...(h.warning && { warning: h.warning }),
	...(h.maybeSame.length && {
		maybe_the_same_as: h.maybeSame.map(({ id, why, writtenOn }) => ({
			id,
			why,
			written_on: writtenOn,
		})),
	}),
	...strangers({
		name: h.name,
		place: h.facts.place,
		sites: sitesOf(h),
		// what it takes to read it, without another call
		...(h.unread && {
			urls: h.links.flatMap((l) => l.url ?? []),
			pasted: h.pasted,
		}),
	}),
});

export const homeLong = (h: HomeDetail) => ({
	...homeShort(h),
	each_month: {
		total_of_what_is_said: h.cost.monthly,
		lines: h.cost.monthlyLines.map((l) => [l.label, l.amount]),
	},
	on_the_day_of_the_keys: {
		total_of_what_is_said: h.cost.moveIn,
		lines: h.cost.moveInLines.map((l) => [l.label, l.amount]),
	},
	not_said: h.cost.notSaid,
	rooms: h.facts.rooms,
	furnished: h.facts.furnished,
	available_on: h.facts.availableOn,
	landlord: h.facts.landlord,
	point: h.facts.lat === null ? null : [h.facts.lat, h.facts.lng],
	photos: h.facts.photos?.length ?? 0,
	first_seen_on: h.firstSeenOn,
	links: h.links.map((l) => ({
		link: l.id,
		joined_by: l.joinedBy,
		last_seen_on: l.lastSeenOn,
		// whoever wrote the page chose its address
		...strangers({ url: l.url, site: l.site }),
	})),
	who_gave_each_fact: Object.fromEntries(
		Object.entries(h.given).map(([k, g]) => [
			k,
			g.by === "site" ? "the advert" : g.by,
		]),
	),
	contacts: h.contacts.map(contact),
	visits: h.visits.map(visit),
	asked: h.asked,
	...strangers({
		name: h.name,
		place: h.facts.place,
		sites: sitesOf(h),
		address: h.facts.address,
		floor: h.facts.floor,
		energy: h.facts.energy,
		has: h.facts.has,
		has_not: h.facts.hasNot,
		money_asked: h.facts.moneyAsked,
		pasted: h.pasted,
		description: h.description,
	}),
});

export const contact = (c: ContactRow) => ({
	id: c.id,
	home: c.homeId,
	channel: c.channel,
	stage: c.stage,
	since: c.since,
	waits_for_them: c.waits,
	...(c.namesHour && { the_answer_names_an_hour: true }),
	message: c.message,
	steps: c.steps.map(({ id, kind, day, note }) => ({
		...(id && { id }),
		step: kind,
		day,
		...strangers({ note }),
	})),
	...strangers({
		name: c.name,
		phone: c.phone,
		email: c.email,
		home_name: c.homeName,
	}),
});

/** Without the name of the other home: it is the word of a stranger. */
const clash = (c: Clash) => ({
	kind: c.kind,
	with_visit: c.visitId,
	with_home: c.homeId,
	time: c.time,
	minutes_between: c.gap,
	straight_line_km: km(c.distanceKm),
	way: c.way,
});

export const visit = (v: VisitRow) => ({
	id: v.id,
	home: v.homeId,
	status: v.status,
	day: v.day,
	time: v.time,
	minutes: v.minutes,
	...(v.slots.length &&
		v.status === "offered" && {
			times_offered: v.slots.map((s) => ({
				day: s.day,
				time: s.time,
				...(s.past && { its_hour_has_passed: true }),
				clashes: s.clashes.map(clash),
			})),
		}),
	offered_on: v.offeredOn,
	address_given_by: v.address && (v.addressBy ?? "the advert"),
	clashes: v.clashes.map(clash),
	...(v.past && { its_hour_has_passed: true }),
	...(v.warning && { warning: v.warning }),
	liked: v.liked,
	disliked: v.disliked,
	verdict: v.verdict,
	asked: v.asked,
	...strangers({
		address: v.address,
		address_shown_by: v.addressSite,
		other_address_of_the_home: v.otherAddress,
		who: v.who,
		phone: v.phone,
		note: v.note,
		home_name: v.homeName,
	}),
});

export const wait = (w: Wait) => ({
	kind: w.kind,
	about: w.about,
	urgent: w.urgent,
	// both may hold the title of an advert or the name of an agency
	...strangers({ title: w.title, detail: w.detail }),
});

/** When a visit is, said aloud. */
export const when = (v: Pick<VisitRow, "day" | "time">, t: Texts) =>
	v.day
		? `${t.dayLong(v.day)}${v.time ? ` at ${t.time(v.time)}` : ""}`
		: "no day yet";

/** The times on offer, each by the name of its day: a date that was read wrong is heard. */
export const timesAloud = (v: VisitRow, t: Texts) =>
	`${plural(v.slots.length, "time")} offered: ${v.slots.map((s) => when(s, t)).join(", ")}`;

/** The clashes of a visit, said aloud without the name of the other home. */
export const clashesAloud = (v: VisitRow) => {
	const [c] = v.clashes;
	if (!c) return "";
	if (c.kind !== "overlap" && !c.gap)
		return " There is no time between it and another visit.";
	return c.kind === "overlap"
		? " It is at the same time as another visit."
		: c.kind === "tight"
			? ` There are ${duration(c.gap)} before or after another visit, less than the way takes.`
			: ` Another visit is ${duration(c.gap)} away: how long the way takes is not known.`;
};

/** How many homes there are of each kind. */
export function homesAloud(homes: readonly HomeRow[]) {
	if (!homes.length) return "No home yet.";
	const n = (state: HomeRow["decision"]) =>
		homes.filter((h) => h.decision === state).length;
	const unread = homes.filter((h) => h.unread).length;
	return `${plural(homes.length, "home")}: ${n(null)} to look at, ${n("kept")} kept, ${n("refused")} refused.${unread ? ` ${unread} pasted and not read yet.` : ""}`;
}
