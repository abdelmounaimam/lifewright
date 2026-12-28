// What the app must never get wrong. The database is a real Postgres, in memory, made by the migrations.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { databaseProblems } from "@lifewright/app/testing";
import type { Run } from "@lifewright/app/worker";

import { server } from "#/server/app.server";

import type { FoundHome, NewHome } from "./contract";
import { eveOf } from "./eve";
import { answersChanged, housingOf } from "./service.server";
import { textsFor } from "./text";

after(server.closeDb);

const NOW = new Date("2026-03-05T12:00:00Z");
const of = async (owner: string, by: "you" | "assistant" = "you") =>
	housingOf(await server.as(owner), { by, now: NOW });

const FLAT = {
	title: "Two rooms by the park",
	place: "Harbour",
	surface: 42,
	rent: 800,
	charges: 60,
	photos: ["https://img.example/1.jpg"],
} satisfies NewHome;
const found = (id: string, more: Partial<FoundHome> = {}): FoundHome => ({
	...FLAT,
	id: `b:${id}`,
	url: `https://b.example/ad/${id}`,
	...more,
});
const run = (sources: Partial<Run["sources"][number]>[] = []) => ({
	lookedAt: NOW.toISOString(),
	sources: sources as Run["sources"],
});

test("the database is what the code says", async () => {
	assert.deepEqual(await databaseProblems(server), []);
});

test("a home on two sites is one, and can be taken apart", async () => {
	const me = await of("two-sites");
	const first = await me.addHome({ ...FLAT, url: "https://a.example/ad/1" });
	assert.equal(first.was, "added");
	const { id: contact } = await me.addContact({
		home: first.id,
		writtenOn: "2026-03-01",
	});
	const second = await me.addHome({ ...FLAT, url: "https://b.example/ad/9" });
	assert.equal(second.was, "joined");
	assert.equal(second.id, first.id);
	assert.match(second.why ?? "", /same photo/);
	// they are told before they write a second time
	assert.deepEqual(second.writtenOn, ["2026-03-01"]);
	assert.equal((await me.homes()).length, 1);
	assert.equal((await me.home(second.row)).links.length, 2);
	await assert.rejects(me.addContact({ home: second.row }), /already wrote/);

	await me.separate(second.row, first.id);
	assert.equal((await me.homes()).length, 2);
	assert.deepEqual((await me.home(second.row)).contacts, []);
	assert.equal((await me.home(first.id)).contacts[0]?.id, contact);
	// said once: never joined nor asked about again
	assert.ok((await me.homes()).every((h) => !h.maybeSame.length));
	// and its Undo
	await me.join(second.row, first.id);
	assert.equal((await me.homes()).length, 1);
	await me.separate(second.row, first.id, false);
	assert.equal((await me.homes())[0]?.maybeSame.length, 1);
	// the answer they gave to one of the two stays, whichever is joined to the other
	await me.decide(first.id, { decision: "kept", reason: null });
	const one = await me.join(first.id, second.row);
	assert.equal((await me.home(one.id)).decision, "kept");
	await me.separate(one.row, one.id, false);
	assert.equal((await me.home(second.row)).decision, null);
	// the same page again is the same row
	assert.equal(
		(await me.addHome({ url: "https://b.example/ad/9?utm_source=x" })).was,
		"known",
	);
});

test("a pasted link is kept, asks to be read, and is filled once", async () => {
	const me = await of("link");
	const { computer } = await server.as("link");
	const {
		added: [added = ""],
	} = await me.paste("See https://a.example/ad/7, nice!");
	assert.equal((await me.homes())[0]?.unread, true);
	const [asked] = await computer.requests();
	assert.equal(asked?.kind, "read_link");
	// its address is the word of a stranger: the assistant reads it with the home
	assert.deepEqual([asked?.about, asked?.note], [added, null]);
	assert.deepEqual(await me.paste("https://a.example/ad/7"), {
		known: [added],
		added: [],
		before: [],
	});
	// reading it closes the request
	const assistant = await of("link", "assistant");
	const { before } = await assistant.updateHome(added, FLAT);
	assert.equal((await computer.requests())[0]?.status, "withdrawn");
	const home = await me.home(added);
	assert.equal(home.unread, false);
	assert.equal(home.given.rent?.by, "assistant");
	assert.equal(home.cost.rentAll, 860);
	await me.putFactsBack(before);
	assert.equal((await me.home(added)).facts.rent, null);
	// nobody has read it any more: it waits again
	assert.equal((await me.home(added)).unread, true);
	assert.equal((await computer.requests())[0]?.status, "open");
	// removed and pasted again: it comes back
	await me.removeHome(added);
	assert.equal((await me.homes()).length, 0);
	await me.paste("https://a.example/ad/7");
	assert.equal((await me.homes()).length, 1);
	await assert.rejects(me.paste("  "), /./);
	await assert.rejects(me.paste("nice one"), /Paste a link or a message/);
	await assert.rejects(me.addHome({}), /one thing/);
});

test("a message is kept in its words, with its link or without one", async () => {
	const me = await of("message");
	const link = "https://a.example/ad/1";
	const {
		added: [linked = ""],
	} = await me.paste(link);
	// the same page again, with a sentence: the words join it, and Undo takes them out
	const words = `Kim says 1150 plus 60 charges ${link}`;
	const again = await me.paste(words);
	assert.deepEqual([again.known, again.added], [[linked], []]);
	assert.equal((await me.home(linked)).pasted, words);
	for (const b of again.before) await me.putFactsBack(b);
	assert.equal((await me.home(linked)).pasted, null);

	const text = "Our flat on Weir Street is free from March, 1050 all in.\nInes";
	const {
		added: [told = ""],
	} = await me.paste(text);
	const row = (await me.homes()).find((h) => h.id === told);
	assert.deepEqual(
		[row?.name, row?.pasted, row?.unread],
		["Our flat on Weir Street is free from March, 1050 all in.", text, true],
	);
	assert.deepEqual((await me.paste(`${text} `)).known, [told]);
	assert.equal((await me.homes()).length, 2);
	// once read, its facts name it, and its words stay with it
	const assistant = await of("message", "assistant");
	await assistant.updateHome(told, { place: "Weir Street", rentAll: 1050 });
	const read = await me.home(told);
	assert.deepEqual(
		[read.name, read.unread, read.pasted],
		["Weir Street", false, text],
	);
	// a page read under its address is the home that was pasted, and joins its twin
	const flat = { place: "Harbour", surface: 42, rent: 800 };
	const photos = ["https://img.example/7.jpg"];
	const twin = await assistant.addHome({
		...flat,
		photos,
		url: "https://b.example/ad/1",
	});
	const now = await assistant.addHome({ ...flat, photos, url: link });
	assert.equal(now.id, (await me.home(linked)).id);
	assert.equal((await me.home(linked)).id, (await me.home(twin.id)).id);
});

test("a visit is never written on a day read wrong", async () => {
	const me = await of("wrong-day");
	const { id: home } = await me.addHome({ ...FLAT, address: "Quay Road" });
	// the year: today is 5 March 2026
	await assert.rejects(
		me.addVisit({ home, day: "2025-03-07", time: "18:00" }),
		/2025 has passed\. Check the date/,
	);
	await assert.rejects(
		me.addVisit({ home, slots: [{ day: "2026-03-04", time: "18:00" }] }),
		/has passed/,
	);
	const made = { home, day: "2026-03-04", time: "18:00" };
	assert.equal((await me.addVisit({ ...made, status: "accepted" })).late, true);
	// the times are read from the first to the last, however they came
	const { id } = await me.addVisit({
		home,
		slots: [
			{ day: "2026-03-09", time: "18:00" },
			{ day: "2026-03-07", time: "14:30" },
		],
	});
	const visit = (await me.visits()).find((v) => v.id === id);
	assert.deepEqual(
		visit?.slots.map((s) => s.day),
		["2026-03-07", "2026-03-09"],
	);
	const offer = (await me.today()).waits.find((w) => w.about === id);
	assert.match(offer?.detail ?? "", /7.*14:30.*, or .*9.*18:00/);
});

test("the advert that gives the door completes the one that names the street", async () => {
	const me = await of("door");
	const assistant = await of("door", "assistant");
	const photos = { ...FLAT, floor: "2" };
	const { id } = await assistant.addHome({
		...photos,
		address: "Quay Road",
		url: "https://a.example/1",
	});
	const other = await assistant.addHome({
		...photos,
		address: "12 Quay Road",
		url: "https://b.example/1",
	});
	assert.equal(other.was, "joined");
	assert.equal((await me.home(id)).facts.address, "12 Quay Road");
	await me.updateHome(id, { address: "Quay Road" });
	assert.equal((await me.home(id)).facts.address, "Quay Road");
	// two again, whichever is named first
	await me.separate(id, other.row);
	assert.equal((await me.homes()).length, 2);
});

test("a site refreshes its facts and never what a person wrote", async () => {
	const me = await of("collect");
	await me.take(
		[found("1"), found("2", { place: "Hill", surface: 60 })],
		run([{ name: "b", ok: true, found: 2 }]),
	);
	const homes = await me.homes();
	assert.equal(homes.length, 2);
	const id = homes.find((h) => h.facts.place === "Harbour")?.id ?? "";
	await me.updateHome(id, { rent: 780, floor: "2" });
	await me.decide(id, { decision: "refused", reason: "Too dark" });
	await me.take(
		[found("1", { rent: 820, charges: 70 })],
		run([{ name: "b", ok: false, found: 0 }]),
	);
	const h = await me.home(id);
	assert.deepEqual(
		[h.facts.rent, h.facts.charges, h.facts.floor, h.decision, h.reason],
		[780, 70, "2", "refused", "Too dark"],
	);
	const [source] = (await me.file()).sources;
	// it stopped answering: when it last did is kept
	assert.deepEqual(source, {
		name: "b",
		ok: false,
		answeredAt: NOW.toISOString(),
	});
	// one they removed never comes back by itself
	await me.removeHome(id);
	await me.take([found("1")], run());
	assert.ok(!(await me.homes()).some((x) => x.id === id));
	await me.restoreHome(id);
	assert.equal((await me.home(id)).decision, "refused");
});

test("the home a client found joins the one they typed", async () => {
	const me = await of("typed");
	const { id } = await me.addHome({ ...FLAT, url: "https://a.example/ad/1" });
	await me.take([found("1")], run());
	assert.deepEqual(
		(await me.homes()).map((h) => [h.id, h.links.length]),
		[[id, 2]],
	);
});

test("every write has its way back", async () => {
	const me = await of("undo");
	const { id: home } = await me.addHome(FLAT);
	const kept = await me.decide(home, { decision: "kept", reason: null });
	assert.deepEqual(kept.before, { decision: null, reason: null });

	const { id: contact } = await me.addContact({ home, message: "Hello" });
	const get = async () => (await me.contacts())[0];
	assert.equal((await get())?.stage, "prepared");
	assert.match((await get())?.waits ?? "", /waits for your yes/);
	const was = await me.updateContact(contact, { message: "Hello again" });
	await me.updateContact(contact, was.before);
	assert.equal((await get())?.message, "Hello");
	const step = await me.addStep({ contact, kind: "answered" });
	assert.equal((await get())?.stage, "answered");
	await me.removeStep(step.id);
	assert.equal((await get())?.stage, "prepared");
	await me.restoreStep(step.id);
	await me.removeContact(contact);
	assert.equal((await me.contacts()).length, 0);
	await me.restoreContact(contact);
	assert.equal((await get())?.stage, "answered");

	const { id: visit } = await me.addVisit({
		home,
		slots: [{ day: "2026-03-10", time: "18:00" }],
	});
	const v = await me.updateVisit(visit, {
		status: "accepted",
		day: "2026-03-10",
		time: "18:00",
	});
	assert.equal((await me.visits())[0]?.status, "accepted");
	await me.updateVisit(visit, v.before);
	assert.deepEqual(
		[(await me.visits())[0]?.status, (await me.visits())[0]?.day],
		["offered", null],
	);
	await me.removeVisit(visit);
	assert.equal((await me.visits()).length, 0);
	await me.restoreVisit(visit);
	assert.equal((await me.visits()).length, 1);

	const paper = await me.addPaper({ name: "Payslips" });
	const p = await me.updatePaper(paper.id, { ready: true });
	assert.deepEqual(p.before, { ready: false });
	await me.removePaper(paper.id);
	assert.equal((await me.file()).papers.length, 0);
	await me.restorePaper(paper.id);

	const s = await me.saveSearch({ rentMax: 900, places: ["Harbour"] });
	await me.saveSearch(s.before);
	assert.equal((await me.search()).rentMax, null);
	const { id: other } = await me.addHome({ title: "Other", place: "Hill" });
	const to = { minutes: 25, means: "walk" } as const;
	assert.equal((await me.setWay(home, other, to)).before, null);
	assert.deepEqual((await me.setWay(other, home, null)).before, {
		...to,
		by: "you",
	});
});

test("what they tell their assistant goes over Settings, and only that", async () => {
	const me = await server.as("moved");
	const said = (answers: object) => ({
		...me,
		answers: { ...me.answers, ...answers },
	});
	const first = { rentMax: 1100, places: ["Harbour"], dailyPlace: "The mill" };
	// nothing saved in the app: the answers are read as they are, and nothing is written
	await answersChanged(said(first), { rentMax: null });
	const lower = housingOf(said({ rentMax: 1000 }));
	assert.equal((await lower.search()).rentMax, 1000);

	await housingOf(said(first)).saveSearch({
		rentMax: 1200,
		dailyLat: 45,
		dailyLng: 4,
	});
	const now = said({
		...first,
		places: ["Harbour", "Hill"],
		dailyPlace: "The school",
	});
	await answersChanged(now, { places: ["Harbour"], dailyPlace: "The mill" });
	const s = await housingOf(now).search();
	assert.deepEqual([s.rentMax, s.places], [1200, ["Harbour", "Hill"]]);
	assert.deepEqual(
		[s.dailyPlace, s.dailyLat, s.dailyLng],
		["The school", null, null],
		"no home is measured from the place before",
	);
});

test("another daily place forgets the point of the one before, and Undo brings it back", async () => {
	const me = await of("point");
	const mill = { dailyPlace: "The mill", dailyLat: 45, dailyLng: 4 };
	await me.saveSearch(mill);
	const s = await me.saveSearch({ dailyPlace: "The school" });
	assert.equal((await me.search()).dailyLat, null);
	await me.saveSearch(s.before);
	const { dailyPlace, dailyLat, dailyLng } = await me.search();
	assert.deepEqual({ dailyPlace, dailyLat, dailyLng }, mill);
});

test("a visit is accepted by the assistant, after a yes, and only once", async () => {
	const me = await of("visit");
	const { computer } = await server.as("visit");
	const { id: home } = await me.addHome({ ...FLAT, address: "12 Mill Lane" });
	const { id } = await me.addVisit({
		home,
		slots: [
			{ day: "2026-03-10", time: "18:00" },
			{ day: "2026-03-11", time: "09:00" },
		],
	});
	assert.equal((await me.today()).waits[0]?.kind, "visit");
	await assert.rejects(me.askVisit({ visit: id, want: "accept" }), /Choose/);
	const asked = await me.askVisit({
		visit: id,
		want: "accept",
		day: "2026-03-10",
		time: "18:00",
	});
	assert.equal(asked.note, "2026-03-10 at 18:00");
	const [v] = await me.visits();
	// nothing left: it is still only offered, at the address of the home
	assert.deepEqual(
		[v?.status, v?.asked?.kind, v?.address, v?.addressBy],
		["offered", "accept_visit", "12 Mill Lane", null],
	);
	assert.ok(!(await me.today()).waits.some((w) => w.kind === "visit"));
	await me.withdraw(asked.id);
	assert.equal((await me.visits())[0]?.asked, null);
	await me.askVisit({ visit: id, want: "decline" });
	await (
		await of("visit", "assistant")
	).updateVisit(id, { status: "declined" });
	assert.ok((await computer.requests()).every((r) => r.status !== "open"));
	await assert.rejects(me.updateVisit(id, { status: "accepted" }), /a day/);
	await assert.rejects(me.askVisit({ visit: id, want: "move" }), /over/);
});

test("a visit is the visit of one contact, and never of a message that did not leave", async () => {
	const me = await of("whose");
	const { id: home } = await me.addHome(FLAT);
	await me.addContact({ home, name: "Kim", writtenOn: "2026-03-01" });
	const lee = await me.addContact({
		home,
		name: "Lee",
		message: "Hello",
		again: true,
	});
	await me.addVisit({ home, offeredOn: "2026-03-02" });
	const stages = async () =>
		Object.fromEntries((await me.contacts()).map((c) => [c.name, c.stage]));
	assert.deepEqual(await stages(), { Kim: "visit_offered", Lee: "prepared" });
	// writing to someone else the same day does not take the visit away
	await me.addStep({ contact: lee.id, kind: "written", day: "2026-03-02" });
	assert.deepEqual(await stages(), { Kim: "visit_offered", Lee: "written" });
});

test("today says what matters, and the clash is said once", async () => {
	const me = await of("today");
	assert.equal((await me.today()).empty, true);
	await me.saveSearch({ moveBy: "2026-03-25" });
	const a = await me.addHome({
		title: "A",
		moneyAsked: "A transfer to hold it",
	});
	const b = await me.addHome({ title: "B" });
	for (const [home, time] of [
		[a.id, "18:00"],
		[b.id, "19:10"],
	] as const)
		await me.addVisit({ home, day: "2026-03-06", time, status: "accepted" });
	let t = await me.today();
	assert.equal(t.daysLeft, 20);
	assert.equal(t.sentence, "Two visits tomorrow, 40 min apart.");
	assert.deepEqual(
		t.waits.map((w) => [w.kind, w.urgent]),
		[["clash", false]],
	);
	await me.setWay(a.id, b.id, { minutes: 50, means: "walk" });
	t = await me.today();
	assert.deepEqual(
		t.waits.map((w) => [w.kind, w.urgent]),
		[["clash", true]],
	);
	assert.match(t.next[0]?.warning ?? "", /money before any visit/);
});

test("the evening before a visit: one notification, with its hour", async () => {
	const me = await of("eve");
	const { id: home } = await me.addHome({
		title: "A",
		address: "12 Mill Lane",
	});
	await me.addVisit({
		home,
		day: "2026-03-06",
		time: "09:30",
		status: "accepted",
	});
	const visits = await me.visits();
	const t = textsFor({
		locale: "en-GB",
		currency: "GBP",
		units: { distance: "mi" },
	});
	const at = (time: string, day = "2026-03-05") =>
		eveOf(visits, { day, time }, t);
	assert.equal(at("17:59"), null);
	assert.equal(at("18:00", "2026-03-06")?.corrects, "only");
	assert.deepEqual(at("18:30"), {
		title: "1 visit on Friday 6 March",
		body: "09:30, 12 Mill Lane (address of the home)",
		url: "/visits",
		tag: "visit-eve",
		corrects: true,
		keepMinutes: 15 * 60,
	});
});

test("nobody sees or changes what is of someone else", async () => {
	const alex = await of("alex");
	const sam = await of("sam");
	const { id: home } = await alex.addHome({
		...FLAT,
		url: "https://a.example/1",
	});
	const { id: contact } = await alex.addContact({ home });
	const { id: step } = await alex.addStep({ contact, kind: "written" });
	const { id: visit } = await alex.addVisit({ home });
	const { id: paper } = await alex.addPaper({ name: "Payslips" });
	const all = async (h: typeof sam) => [
		(await h.homes()).length,
		(await h.contacts()).length,
		(await h.visits()).length,
		(await h.file()).papers.length,
	];
	assert.deepEqual(await all(sam), [0, 0, 0, 0]);
	const theirs = [
		() => sam.home(home),
		() => sam.updateHome(home, { rent: 1 }),
		() => sam.decide(home, { decision: "kept", reason: null }),
		() => sam.removeHome(home),
		() => sam.restoreHome(home),
		() => sam.setWay(home, null, { minutes: 1, means: "walk" }),
		() => sam.addContact({ home }),
		() => sam.updateContact(contact, { name: "x" }),
		() => sam.removeContact(contact),
		() => sam.addStep({ contact, kind: "answered" }),
		() => sam.removeStep(step),
		() => sam.addVisit({ home }),
		() => sam.updateVisit(visit, { note: "x" }),
		() => sam.removeVisit(visit),
		() => sam.askVisit({ visit, want: "decline" }),
		() => sam.askMessage(home),
		() => sam.updatePaper(paper, { ready: true }),
		() => sam.removePaper(paper),
	];
	for (const act of theirs) await assert.rejects(act(), /not there/);
	// the same page is a home of each
	assert.equal(
		(await sam.addHome({ url: "https://a.example/1" })).was,
		"added",
	);
	assert.deepEqual(await all(alex), [1, 1, 1, 1]);
	assert.equal((await alex.home(home)).facts.rent, 800);
});
