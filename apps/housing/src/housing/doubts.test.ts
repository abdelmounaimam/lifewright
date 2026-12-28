// What must not be lost, hidden or said twice: an answer that has not left, a home that looks like another,
// the hour and the address of a visit, the same act done twice.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { NotifyOptions } from "@lifewright/app/server";
import type { Run } from "@lifewright/app/worker";
import { eq } from "drizzle-orm";

import { server } from "#/server/app.server";

import { clientHomeSchema, type FoundHome, newHomeSchema } from "./contract";
import { eveOf, visitEve } from "./eve";
import { housingOf } from "./service.server";
import { textsFor } from "./text";

after(server.closeDb);

const NOW = "2026-03-05T12:00:00Z";
const of = async (
	owner: string,
	by: "you" | "assistant" = "you",
	now: string | null = NOW,
) =>
	housingOf(await server.as(owner), {
		by,
		now: now ? new Date(now) : new Date(),
	});
const requests = async (owner: string) =>
	(await (await server.as(owner)).computer.requests()).map((r) => r.status);
/** What the conversation of the assistant does to a request. */
const say = async (id: string, status: "taken" | "done", result?: string) => {
	const { computerRequests: r } = server.tables;
	await (
		await server.getDb()
	)
		.update(r)
		.set({ status, result })
		.where(eq(r.id, id));
};
const run = { lookedAt: NOW, sources: [] as Run["sources"] };
const PHOTO = { photos: ["https://img.example/1.jpg"] };
const FLAT = { surface: 42, rent: 800, place: "Harbour" };
const T = textsFor({
	locale: "en-GB",
	currency: "GBP",
	units: { distance: "mi" },
});
const EVENING = { day: "2026-03-05", time: "18:30" };

test("a yes stays on the first screen until the visit says that it left", async () => {
	const me = await of("yes");
	const { id: home } = await me.addHome({ title: "A" });
	const { id: visit } = await me.addVisit({
		home,
		slots: [
			{ day: "2026-03-07", time: "18:00" },
			{ day: "2026-03-08", time: "10:00" },
		],
	});
	const accept = () =>
		me.askVisit({ visit, want: "accept", day: "2026-03-07", time: "18:00" });
	const waits = async () => (await me.today()).waits.map((w) => w.title);
	const { id: first } = await accept();
	assert.deepEqual(await waits(), ["Your yes has not left: A"]);
	const today = await me.today();
	assert.equal(today.sentence, "One answer of yours has not left yet.");
	assert.match(today.waits[0]?.detail ?? "", /7 Mar.* at 18:00/);

	// the assistant took it, and its conversation stopped
	await say(first, "taken");
	assert.deepEqual(await waits(), ["Your yes has not left: A"]);
	await me.withdraw(first);
	assert.deepEqual(await waits(), ["Visit offered: A"]);
	const { id: second } = await accept();
	// its hour passes and nobody sent it: still said
	const late = await of("yes", "you", "2026-03-09T12:00:00Z");
	assert.deepEqual(
		(await late.today()).waits.map((w) => w.title),
		["Your yes has not left: A"],
	);
	await say(second, "taken");
	const assistant = await of("yes", "assistant");
	await assistant.updateVisit(visit, {
		status: "accepted",
		day: "2026-03-07",
		time: "18:00",
	});
	// said by the visit, before the assistant closes the request
	assert.deepEqual(await waits(), []);
	assert.equal((await me.today()).next.length, 1);
	await assert.rejects(accept(), /agreed already/);

	// a no that was dealt with, on a visit that is still agreed
	const { id: no } = await me.askVisit({ visit, want: "decline" });
	assert.deepEqual(await waits(), ["Your no has not left: A"]);
	await say(no, "done", "Nobody picks up the phone");
	assert.deepEqual(await waits(), ["Is this visit cancelled? A"]);
	assert.doesNotMatch((await me.today()).sentence, /offered/);
	await assistant.updateVisit(visit, { status: "cancelled" });
	assert.deepEqual(await waits(), []);
});

test("a message that was asked for waits too, until it is there", async () => {
	const me = await of("message");
	const { id: home } = await me.addHome({ title: "A" });
	const { id } = await me.askMessage(home, "Any evening");
	const waits = async () => (await me.today()).waits.map((w) => w.title);
	assert.deepEqual(await waits(), ["Message asked for: A"]);
	await say(id, "taken");
	assert.deepEqual(await waits(), ["Message asked for: A"]);
	await me.addContact({ home, message: "Hello" });
	assert.deepEqual(await waits(), ["Message ready: A"]);
	assert.equal(
		(await me.today()).sentence,
		"One message is ready, and waits for your yes.",
	);
});

test("another change of the visit does not take their answer away", async () => {
	const me = await of("no", "you", null);
	const assistant = await of("no", "assistant", null);
	const { id: home } = await me.addHome({ title: "A" });
	const { id: visit } = await me.addVisit({
		home,
		day: "2041-03-07",
		time: "18:00",
		status: "accepted",
	});
	const asked = async () => (await me.visits())[0]?.asked;
	await me.askVisit({ visit, want: "decline" });
	await assistant.updateVisit(visit, { time: "19:00" });
	assert.equal((await asked())?.kind, "decline_visit");
	await assistant.updateVisit(visit, { status: "declined" });
	assert.deepEqual(await requests("no"), ["withdrawn"]);
	await assistant.updateVisit(visit, { status: "accepted" });
	// another time: the one they asked for, or the one that is agreed in the end
	const move = {
		visit,
		want: "move",
		day: "2041-03-08",
		time: "10:00",
	} as const;
	await me.askVisit(move);
	await assistant.updateVisit(visit, { time: "18:30" });
	assert.equal((await asked())?.kind, "move_visit");
	await assistant.updateVisit(visit, { day: "2041-03-08", time: "10:00" });
	assert.equal(await asked(), null);
	await me.askVisit({ ...move, time: "12:00" });
	await assistant.updateVisit(visit, { time: "13:00", status: "accepted" });
	assert.equal(await asked(), null);

	// removed, nobody answers for it; back, the answer waits again
	await me.askVisit({ visit, want: "decline", note: "Too far" });
	await me.removeVisit(visit);
	assert.ok(!(await requests("no")).includes("open"));
	await me.restoreVisit(visit);
	assert.equal((await asked())?.note, "Too far");
	await me.removeHome(home);
	assert.ok(!(await requests("no")).includes("open"));
	await me.restoreHome(home);
	assert.equal((await asked())?.note, "Too far");
});

test("five flats of one building and one more from another site stay six", async () => {
	const flat = (site: string, n: number): FoundHome => ({
		...FLAT,
		...PHOTO,
		id: `${site}:${n}`,
		url: `https://${site}.example/${n}`,
	});
	const five = [1, 2, 3, 4, 5].map((n) => flat("a", n));
	const count = async (me: Awaited<ReturnType<typeof of>>) =>
		(await me.homes()).map((h) => [h.links.length, h.maybeSame.length]);
	const six = Array.from({ length: 6 }, () => [1, 5]);
	const together = await of("building");
	await together.take([flat("b", 1), ...five], run);
	assert.deepEqual(await count(together), six);
	// one after the other: the first two looked like one home, until the third
	const slowly = await of("building slowly");
	const first = await slowly.addHome({
		...FLAT,
		...PHOTO,
		url: "https://a.example/1",
	});
	const other = await slowly.addHome({
		...FLAT,
		...PHOTO,
		url: "https://b.example/1",
	});
	assert.deepEqual([other.was, other.id], ["joined", first.id]);
	for (const n of [2, 3, 4, 5])
		await slowly.addHome({ ...FLAT, ...PHOTO, url: `https://a.example/${n}` });
	assert.deepEqual(await count(slowly), six);
	// what they joined themselves stays
	const said = await of("building said");
	const a = await said.addHome({ ...FLAT, url: "https://a.example/1" });
	const b = await said.addHome({
		...FLAT,
		...PHOTO,
		url: "https://b.example/1",
	});
	await said.join(b.row, a.id);
	await said.addHome({ ...FLAT, ...PHOTO, url: "https://a.example/2" });
	assert.deepEqual(
		(await count(said)).map(([links]) => links),
		[1, 2],
	);
});

test("the address of a visit is the one of its own advert, with its source", async () => {
	const me = await of("address");
	const a = await me.addHome({
		title: "A",
		address: "12 Mill Lane",
		url: "https://a.example/1",
	});
	const b = await me.addHome({
		title: "B",
		address: "48 Weir Street",
		url: "https://b.example/1",
	});
	await me.addVisit({
		home: b.id,
		day: "2026-03-06",
		time: "18:00",
		status: "accepted",
	});
	await me.join(b.id, a.id);
	const [v] = await me.visits();
	assert.deepEqual(
		[v?.homeId, v?.address, v?.addressSite, v?.otherAddress],
		[a.id, "48 Weir Street", "b.example", "12 Mill Lane"],
	);
	assert.equal(
		eveOf(await me.visits(), EVENING, T)?.body,
		"18:00, 48 Weir Street (address of the advert on b.example)",
	);
	await me.updateVisit(v?.id ?? "", { address: "50 Weir Street, second door" });
	assert.equal(
		eveOf(await me.visits(), EVENING, T)?.body,
		"18:00, 50 Weir Street, second door",
	);
	assert.equal((await me.visits())[0]?.otherAddress, null);
	// too much for one notification: no address is cut in its middle
	await me.addVisit({
		home: a.id,
		day: "2026-03-06",
		time: "20:00",
		status: "accepted",
		address: "x".repeat(170),
	});
	assert.equal(
		eveOf(await me.visits(), EVENING, T)?.body,
		"18:00, 20:00. The addresses are in the app",
	);
});

test("the evening before: what is sent follows the list of the day", async () => {
	const me = await of("eve");
	const { id: home } = await me.addHome({ title: "A" });
	const { id } = await me.addVisit({
		home,
		day: "2026-03-06",
		time: "18:00",
		status: "accepted",
	});
	const eve = async () => eveOf(await me.visits(), EVENING, T);
	assert.equal((await eve())?.body, "18:00, A, address not said");
	await me.updateVisit(id, { time: "08:30" });
	assert.equal((await eve())?.body, "08:30, A, address not said");
	await me.updateVisit(id, { status: "cancelled" });
	const none = await eve();
	assert.equal(none?.title, "No visit any more on Friday 6 March");
	assert.equal(none?.corrects, "only");
	// the job gives the frame what lets it correct itself
	const sent: (NotifyOptions | undefined)[] = [];
	await visitEve.run({
		owners: () => ["eve"],
		as: server.as,
		notify: async (_owner, _kind, _payload, options) => sent.push(options),
	});
	assert.ok(sent.every((o) => o?.corrects));
});

test("a home that may be the same is not written to a second time without a word", async () => {
	const me = await of("twice");
	const a = await me.addHome({ ...FLAT, url: "https://a.example/1" });
	await me.addContact({ home: a.id, writtenOn: "2026-03-01" });
	const b = await me.addHome({ ...FLAT, url: "https://b.example/1" });
	assert.deepEqual(
		[b.was, b.writtenOn, b.maybe],
		["added", [], [{ id: a.id, writtenOn: ["2026-03-01"] }]],
	);
	await assert.rejects(
		me.addContact({ home: b.id }),
		/may be a home you wrote/,
	);
	await me.addContact({ home: b.id, again: true });
	const c = await me.addHome({ ...FLAT, url: "https://c.example/1" });
	await me.separate(c.id, a.id);
	await me.separate(c.id, b.id);
	await me.addContact({ home: c.id });
});

test("the same act from two devices at once is done once", async () => {
	const me = await of("race");
	const { id: home } = await me.addHome({ title: "A" });
	const twice = async (act: () => Promise<unknown>) =>
		(await Promise.allSettled([act(), act()])).map((r) =>
			r.status === "fulfilled" ? "ok" : (r.reason as Error).message,
		);
	assert.deepEqual(await twice(() => me.paste("https://a.example/1")), [
		"ok",
		"ok",
	]);
	assert.equal((await me.homes()).length, 2);
	assert.deepEqual(
		await twice(() => me.addContact({ home, writtenOn: "2026-03-05" })),
		["ok", "You already wrote for this home on Thu 5 Mar."],
	);
	const visit = { home, day: "2026-03-09", time: "18:00" };
	await twice(() => me.addVisit(visit));
	assert.equal((await me.visits()).length, 1);
	const [contact] = await me.contacts();
	const step = { contact: contact?.id ?? "", kind: "answered" } as const;
	assert.deepEqual(await twice(() => me.addStep(step)), [
		"ok",
		"This is written down already.",
	]);
	assert.deepEqual(await twice(() => me.addPaper({ name: "Payslips" })), [
		"ok",
		"It is on the list already.",
	]);
});

test("two offers at one hour say it before a yes, and a time that has passed is refused", async () => {
	const me = await of("clash");
	const visits = [];
	for (const title of ["A", "B"]) {
		const { id: home } = await me.addHome({ title });
		visits.push(
			await me.addVisit({
				home,
				slots: [
					{ day: "2026-03-04", time: "18:00" },
					{ day: "2026-03-07", time: "18:00" },
				],
			}),
		);
	}
	const [a, b] = visits.map((v) => v.id);
	const all = await me.visits();
	assert.ok(all.every((v) => v.clashes[0]?.kind === "overlap"));
	assert.ok(all.every((v) => v.slots[0]?.past && !v.slots[1]?.past));
	const [offer, , clash] = (await me.today()).waits;
	// one time is left of the two
	assert.match(offer?.detail ?? "", /7 Mar at 18:00$/);
	assert.equal(clash?.kind, "clash");
	assert.match(clash?.detail ?? "", /7 Mar at 18:00\. At the same time/);
	// one of several times is chosen: the others know it
	const { id: home } = await me.addHome({ title: "C" });
	const { id: c } = await me.addVisit({
		home,
		slots: [
			{ day: "2026-03-08", time: "10:00" },
			{ day: "2026-03-08", time: "15:00" },
		],
	});
	await me.askVisit({
		visit: c,
		want: "accept",
		day: "2026-03-08",
		time: "15:00",
	});
	await me.askVisit({
		visit: b ?? "",
		want: "move",
		day: "2026-03-08",
		time: "15:10",
	});
	const found = (await me.visits()).find((v) => v.id === c);
	assert.deepEqual(
		found?.clashes.map((x) => [x.kind, x.visitId]),
		[["overlap", b]],
	);
	const past = { visit: a ?? "", day: "2026-03-04", time: "18:00" };
	for (const want of ["accept", "move"] as const)
		await assert.rejects(me.askVisit({ ...past, want }), /has passed/);
	// the only one that is left
	assert.equal(
		(await me.askVisit({ visit: a ?? "", want: "accept" })).note,
		"2026-03-07 at 18:00",
	);
});

test("a visit stays among the next ones until it ends", async () => {
	const me = await of("late");
	const { id: home } = await me.addHome({ title: "A" });
	const day = "2026-03-05";
	await me.addVisit({
		home,
		day,
		time: "18:00",
		minutes: 45,
		status: "accepted",
	});
	const { timeZone } = await server.as("late");
	const next = async (time: string) => {
		// the instant at which it is this hour where they live
		const utc = new Date(`${day}T${time}:00Z`);
		const read = (zone: string) =>
			Date.parse(utc.toLocaleString("en-US", { timeZone: zone }));
		const at = new Date(utc.getTime() + read("UTC") - read(timeZone));
		const then = await of("late", "you", at.toISOString());
		return (await then.today()).next.length;
	};
	assert.deepEqual(
		[await next("18:01"), await next("18:45"), await next("18:46")],
		[1, 1, 0],
	);
});

test("an answer stays when the link they kept is read", async () => {
	const me = await of("kept");
	const old = await me.addHome({
		...FLAT,
		...PHOTO,
		url: "https://a.example/1",
	});
	const {
		added: [link = ""],
	} = await me.paste("https://b.example/1");
	await me.decide(link, { decision: "kept", reason: null });
	const assistant = await of("kept", "assistant");
	const { id, before } = await assistant.updateHome(link, {
		...FLAT,
		...PHOTO,
	});
	assert.deepEqual(
		(await me.homes()).map((h) => [h.id, h.decision, h.links.length]),
		[[link, "kept", 2]],
	);
	assert.equal(id, link);
	// its Undo: two homes, and a link that nobody has read
	await me.putFactsBack(before);
	const homes = await me.homes();
	assert.deepEqual(
		homes.map((h) => [h.id, h.unread, h.facts.rent]),
		[
			[link, true, null],
			[old.id, false, 800],
		],
	);
	// kept here, refused there: only they can say
	await me.decide(old.id, { decision: "refused", reason: "Dark" });
	await assistant.updateHome(link, { ...FLAT, ...PHOTO });
	assert.deepEqual(
		(await me.homes()).map((h) => [h.decision, h.maybeSame.length]),
		[
			["kept", 1],
			["refused", 1],
		],
	);
});

test("an Undo gives back every fact, and whose it was", async () => {
	const me = await of("undo");
	const assistant = await of("undo", "assistant");
	const a = await me.addHome({ ...FLAT, ...PHOTO, url: "https://a.example/1" });
	await me.addHome({
		...FLAT,
		...PHOTO,
		charges: 50,
		url: "https://b.example/1",
	});
	const charges = async () => (await me.home(a.id)).facts.charges;
	const { before } = await assistant.updateHome(a.id, { charges: 60 });
	assert.equal(await charges(), 60);
	// something else is written meanwhile
	await me.updateHome(a.id, { floor: "2" });
	await assistant.putFactsBack(before);
	assert.equal(await charges(), 50);
	const { given } = await me.home(a.id);
	assert.deepEqual(
		[given.floor?.by, given.charges?.site],
		["you", "b.example"],
	);
	// a page that was there: only what was added to it goes
	const known = await me.addHome({ url: "https://a.example/1", energy: "C" });
	assert.equal(known.was, "known");
	if (known.before) await me.putFactsBack(known.before);
	assert.equal((await me.home(a.id)).facts.energy, null);
	assert.equal((await me.addHome({ url: "https://a.example/1" })).before, null);

	const { id: visit } = await assistant.addVisit({
		home: a.id,
		address: "1 Mill Lane",
	});
	const moved = await me.updateVisit(visit, { address: "2 Mill Lane" });
	const by = async () => (await me.visits())[0]?.addressBy;
	assert.equal(await by(), "you");
	await me.updateVisit(visit, moved.before);
	assert.equal(await by(), "assistant");
	await assistant.setWay(a.id, null, { minutes: 20, means: "walk" });
	const way = await me.setWay(a.id, null, { minutes: 30, means: "walk" });
	await me.setWay(a.id, null, way.before);
	assert.equal((await me.home(a.id)).way?.by, "assistant");
});

test("a rent and its charges, typed, win over the total of the site", async () => {
	const me = await of("rent");
	await me.take(
		[{ id: "a:1", url: "https://a.example/1", rentAll: 1200 }],
		run,
	);
	const [home] = await me.homes();
	const id = home?.id ?? "";
	const all = async () => (await me.home(id)).cost.rentAll;
	const { before } = await me.updateHome(id, { rent: 900 });
	assert.equal(await all(), 1200);
	const second = await me.updateHome(id, { charges: 100 });
	assert.equal(await all(), 1000);
	await me.take(
		[{ id: "a:1", url: "https://a.example/1", rentAll: 1200 }],
		run,
	);
	assert.equal(await all(), 1000);
	await me.putFactsBack(second.before);
	assert.equal(await all(), 1200);
	await me.putFactsBack(before);
	assert.equal((await me.home(id)).facts.rent, null);
});

test("every link is kept, and a photo that cannot be shown costs only itself", async () => {
	const me = await of("links");
	const { added } = await me.paste(
		"https://a.example/#/ad/1 and https://a.example/#/ad/2, https://b.example/3",
	);
	assert.equal(added.length, 3);
	const photos = Array.from(
		{ length: 31 },
		(_, i) => `https://i.example/${i}.jpg`,
	);
	const kept = newHomeSchema.parse({
		photos: ["http://i.example/x.jpg", ...photos],
	});
	assert.deepEqual(kept.photos, photos.slice(0, 30));
	// none that can be shown: nobody gave one, and those of another site show
	assert.equal(newHomeSchema.parse({ photos: ["data:x"] }).photos, null);
	const home = clientHomeSchema.parse({
		id: "1",
		url: "https://a.example/1",
		photos: [null, photos[0]],
		description: "x".repeat(9000),
		has: ["lift", "y".repeat(61)],
	});
	assert.deepEqual(
		[home.photos, home.description?.length, home.has],
		[photos.slice(0, 1), 8000, ["lift"]],
	);
});
