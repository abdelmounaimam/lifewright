// Rows in, what a screen and a tool read out. No query and no clock here.

import type { Request } from "@lifewright/app/worker";

import type {
	Asked,
	ContactRow,
	HomeDetail,
	HomeRow,
	RequestKind,
	Slot,
	VisitRow,
	Way,
} from "./contract";
import { isDone, notLeft } from "./engine/asked";
import {
	type Between,
	clashesAt,
	isPast,
	type Timed,
	timesOf,
} from "./engine/clashes";
import type { Clock } from "./engine/clock";
import { costOf } from "./engine/cost";
import { straightKm } from "./engine/distance";
import { fitOf } from "./engine/fit";
import { sameAddress, sameHome } from "./engine/same";
import { stageOf, timeline, waitsOf } from "./engine/steps";
import { beginning, namesHour } from "./engine/words";
import type { Group, Loaded } from "./rows.server";
import { advertsOf, pairKey } from "./rows.server";

/** The last thing they asked about something: one that waits, else the newest unless they took it back.
 * `done`: a request that waits, and what it asked is there already. */
function askedAbout(
	requests: readonly Request[],
	about: readonly string[],
	done: (r: Request) => boolean,
): Asked | null {
	// the newest first, as the frame gives them
	const all = requests.filter((r) => r.about && about.includes(r.about));
	const r =
		all.find((r) => r.status === "open" || r.status === "taken") ?? all[0];
	return r && r.status !== "withdrawn" && !(r.status !== "done" && done(r))
		? {
				id: r.id,
				kind: r.kind as RequestKind,
				note: r.note,
				status: r.status,
				on: r.changedAt.slice(0, 10),
				result: r.result,
			}
		: null;
}

/** As much of a pasted message as a name has room for. */
const NAME = 70;
const nameOf = ({ facts, rows }: Group) =>
	facts.title ??
	facts.place ??
	// their own words tell five links of one site apart
	(facts.pasted && beginning(facts.pasted, NAME)) ??
	rows[0].site ??
	"A home without a name";

export function viewsOf(loaded: Loaded, now: Clock) {
	const { groups, search } = loaded;
	const daily = { lat: search.dailyLat, lng: search.dailyLng };

	const between: Between = (a, b) => {
		const [x, y] = [groups.get(a), groups.get(b)];
		return {
			distanceKm: x && y ? straightKm(x.facts, y.facts) : null,
			way: loaded.ways.get(pairKey(a, b)) ?? null,
		};
	};
	const visitsOf = (homeId: string) =>
		loaded.visits.filter((v) => v.homeId === homeId);

	/** Money asked while the home was never seen: said in one line, wherever the home is shown. */
	const warningOf = ({ id, facts }: Group) =>
		facts.moneyAsked && !visitsOf(id).some((v) => v.status === "done")
			? "They asked for money before any visit. Someone who does that does not have a home to rent: pay nothing."
			: null;

	const planned = loaded.visits.flatMap((v) => {
		const g = groups.get(v.homeId);
		if (!g) return [];
		const asked = askedAbout(loaded.asked, [v.id], (r) => isDone(r, v));
		return [{ v, g, asked, times: timesOf(v, notLeft(asked), now) }];
	});
	const timed: Timed[] = planned.flatMap(({ v, g, times }) =>
		times.map((at) => ({
			...at,
			id: v.id,
			homeId: v.homeId,
			homeName: nameOf(g),
			minutes: v.minutes,
		})),
	);

	const visits: VisitRow[] = planned.map(({ v, g, asked, times }) => {
		const over = (day: string, time: string | null) =>
			isPast(v, day, time, now);
		const clashes = (at: Slot) => clashesAt(v, at, timed, between);
		// the advert this visit was offered for: another one joined since may give another door
		const own = v.advert?.address ? v.advert : null;
		const from =
			own ?? g.rows.find((r) => r.address === g.facts.address) ?? null;
		const address = v.address ?? own?.address ?? g.facts.address;
		const past = v.day
			? over(v.day, v.time)
			: v.slots.length > 0 && v.slots.every((s) => over(s.day, s.time));
		return {
			id: v.id,
			homeId: v.homeId,
			homeName: nameOf(g),
			photo: g.facts.photos?.[0] ?? null,
			status: v.status,
			day: v.day,
			time: v.time,
			minutes: v.minutes,
			// the earliest first, however they were given
			slots: v.slots
				.map((s) => {
					const late = over(s.day, s.time);
					return { ...s, past: late, clashes: late ? [] : clashes(s) };
				})
				.sort((a, b) => (a.day + a.time < b.day + b.time ? -1 : 1)),
			address,
			addressBy: v.address ? v.addressBy : null,
			addressSite: v.address ? null : (from?.site ?? null),
			otherAddress:
				!v.address &&
				address &&
				g.facts.address &&
				!["same", "fits"].includes(sameAddress(address, g.facts.address))
					? g.facts.address
					: null,
			who: v.who,
			phone: v.phone,
			note: v.note,
			offeredOn: v.offeredOn,
			liked: v.liked,
			disliked: v.disliked,
			verdict: v.verdict,
			clashes: times.flatMap(clashes),
			past,
			warning: warningOf(g),
			asked,
		};
	});

	const stepsOf = (contactId: string) =>
		loaded.steps
			.filter((s) => s.contactId === contactId)
			.map((s) => ({ ...s, at: s.createdAt.getTime() }));
	const factsOfVisits = (homeId: string) =>
		visitsOf(homeId).map((v) => ({ ...v, at: v.createdAt.getTime() }));
	/** Whose visit it is, when several people were written to about one home: the last one that something
	 * had happened with when it was offered. A message that never left brings no visit. */
	const contactOf = (v: Loaded["visits"][number]) => {
		const last = loaded.contacts
			.filter((c) => c.homeId === v.homeId)
			.flatMap((c) => stepsOf(c.id).map((s) => ({ ...s, contact: c.id })))
			.sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at);
		const before = last.filter(
			(s) =>
				s.day < v.offeredOn ||
				// the same day, what was written down first came first
				(s.day === v.offeredOn && s.at <= v.createdAt.getTime()),
		);
		return (before.at(-1) ?? last[0])?.contact;
	};

	const contacts: ContactRow[] = loaded.contacts.flatMap((c): ContactRow[] => {
		const g = groups.get(c.homeId);
		if (!g) return [];
		const steps = timeline(
			stepsOf(c.id),
			visitsOf(c.homeId)
				.filter((v) => contactOf(v) === c.id)
				.map((v) => ({ ...v, at: v.createdAt.getTime() })),
		);
		const stage = stageOf(steps);
		return [
			{
				id: c.id,
				homeId: c.homeId,
				homeName: nameOf(g),
				name: c.name,
				channel: c.channel,
				phone: c.phone,
				email: c.email,
				message: c.message,
				steps,
				stage,
				since: steps.at(-1)?.day ?? c.createdOn,
				waits: waitsOf(stage, c.message),
				namesHour: stage === "answered" && namesHour(steps.at(-1)?.note ?? ""),
			},
		];
	});

	/** One list of steps for each home that someone was written to about. */
	const homesWritten = () => {
		const ids = [...new Set(loaded.contacts.map((c) => c.homeId))];
		return ids.map((id) =>
			timeline(
				loaded.contacts
					.filter((c) => c.homeId === id)
					.flatMap((c) => stepsOf(c.id)),
				factsOfVisits(id),
			),
		);
	};

	function homeRow(g: Group): HomeRow {
		const { description: _, pasted, ...facts } = g.facts;
		const first = g.rows[0];
		const way: Way | null = loaded.ways.get(g.id) ?? null;
		return {
			id: g.id,
			name: nameOf(g),
			facts,
			given: g.given,
			links: g.rows.map((r) => ({
				id: r.id,
				url: r.url,
				site: r.site,
				joinedBy: r.id === g.id ? null : (r.joinedBy ?? "rule"),
				lastSeenOn: r.lastSeenOn,
			})),
			cost: costOf(g.facts),
			fit: fitOf(facts, search),
			distanceKm: straightKm(g.facts, daily),
			way,
			decision: first.decision,
			reason: first.reason,
			firstSeenOn: g.rows.map((r) => r.firstSeenOn).sort()[0],
			unread: first.unread,
			pasted: first.unread ? pasted : null,
			writtenOn: loaded.contacts
				.filter((c) => c.homeId === g.id)
				.flatMap((c) => stepsOf(c.id))
				.filter((s) => s.kind === "written")
				.map((s) => s.day)
				.sort(),
			warning: warningOf(g),
			maybeSame: [],
			asked: askedAbout(
				loaded.asked,
				g.rows.map((r) => r.id),
				// the message is there: it waits for their yes, under Contacts
				(r) =>
					r.kind === "write_message" &&
					loaded.contacts.some(
						(c) => c.homeId === g.id && c.createdAt.toISOString() > r.askedAt,
					),
			),
		};
	}

	/** Every home, the newest first, each with the ones that may be the same. */
	function homes(): HomeRow[] {
		const all = [...groups.values()];
		const rows = new Map(all.map((g) => [g.id, homeRow(g)]));
		const adverts = new Map(all.map((g) => [g.id, advertsOf(g.rows)]));
		for (const [i, a] of all.entries())
			for (const b of all.slice(i + 1)) {
				const [x, y] = [rows.get(a.id), rows.get(b.id)];
				if (!x || !y) continue;
				// settled for both: nothing to ask about them any more
				if (x.decision === "refused" && y.decision === "refused") continue;
				if (loaded.apart.has(pairKey(a.id, b.id))) continue;
				const found = adverts
					.get(a.id)
					?.flatMap((r) => adverts.get(b.id)?.map((s) => sameHome(r, s)) ?? [])
					.find((s) => s.answer !== "no");
				if (!found) continue;
				const { why } = found;
				const as = ({ id, name, writtenOn }: HomeRow) => ({
					id,
					name,
					why,
					writtenOn,
				});
				x.maybeSame.push(as(y));
				y.maybeSame.push(as(x));
			}
		return [...rows.values()].reverse();
	}

	return {
		visits,
		contacts,
		homes,
		homesWritten,
		home(id: string): HomeDetail | null {
			const g = groups.get(loaded.root(id));
			if (!g) return null;
			return {
				...(homes().find((h) => h.id === g.id) ?? homeRow(g)),
				description: g.facts.description,
				pasted: g.facts.pasted,
				contacts: contacts.filter((c) => c.homeId === g.id),
				visits: visits.filter((v) => v.homeId === g.id),
			};
		},
	};
}
