// Fills an empty local app with an invented search, for pictures and to try the screens. Nothing here is
// real: people, streets, sites and figures are made up. Stop the app first (its local database opens
// once), then from apps/housing:
//
//   DATA_DIR=<a folder of its own> node --import @lifewright/app/ts-hooks src/housing/demo.ts <the name of the person>

import { addDays } from "@lifewright/app/dates";

import { server } from "#/server/app.server";

import type { NewHome } from "./contract";
import { housingOf } from "./service.server";

const owner = process.argv[2];
if (!owner) throw new Error("Say for whom: the name in ACCESS_CODES.");
const me = await server.as(owner);
const you = housingOf(me);
const assistant = housingOf(me, { by: "assistant" });
const { today, empty } = await you.today();
if (!empty)
	throw new Error("There are homes already. This fills an empty app only.");
const day = (n: number) => addDays(today, n);

await you.saveSearch({
	moveBy: day(41),
	rentMax: 1100,
	surfaceMin: 40,
	places: ["Harbour", "Mill Quarter", "Northgate"],
	mustHave: ["lift", "bath"],
	dailyPlace: "The workshop",
	dailyLat: 10.01,
	dailyLng: 20.02,
	giveUpFirst: "distance",
});

const add = async (home: NewHome) => (await assistant.addHome(home)).id;
const photo = (n: number) => `https://photos.example/${n}.jpg`;
const TEXT =
	"Bright two room home on the third floor, facing south, with a kitchen that opens on the living room. The building has a lift and a room for bikes. The tram stops at the corner and the market is on Saturday morning. Heating is in the charges. Free next month, visits on weekday evenings.";

const park = await add({
	url: "https://homes.example/ad/4821",
	title: "Two rooms by the park",
	place: "Harbour",
	address: "14 Mill Lane, Harbour",
	floor: "3",
	lat: 10.02,
	lng: 20.04,
	rent: 890,
	charges: 95,
	deposit: 890,
	surface: 46,
	rooms: 2,
	furnished: false,
	availableOn: day(30),
	landlord: "agency",
	has: ["lift", "bath", "bike room"],
	photos: [photo(1), photo(2), photo(3)],
	description: TEXT,
});
await add({
	url: "https://flats.example/77-b",
	title: "Harbour, 2 rooms, third floor",
	place: "Harbour",
	rent: 890,
	charges: 95,
	surface: 46,
	photos: [photo(1)],
	description: TEXT,
});
const attic = await add({
	url: "https://homes.example/ad/5110",
	title: "Attic with a view of the river",
	place: "Mill Quarter",
	address: "3 Weir Street, Mill Quarter",
	lat: 10.035,
	lng: 20.01,
	rent: 940,
	charges: 60,
	bills: 85,
	fee: 420,
	surface: 41,
	rooms: 2,
	furnished: true,
	has: ["bath"],
	photos: [photo(4), photo(5)],
});
const corner = await add({
	url: "https://flats.example/90-c",
	title: "Corner flat above the bakery",
	place: "Northgate",
	address: "22 Baker Row, Northgate",
	lat: 10.05,
	lng: 20.05,
	rent: 820,
	surface: 52,
	rooms: 3,
	has: ["bath"],
	hasNot: ["lift"],
	photos: [photo(6)],
});
await add({
	url: "https://homes.example/ad/5204",
	title: "Studio near the station",
	place: "Northgate",
	rentAll: 690,
	surface: 24,
	furnished: true,
	has: ["lift"],
	photos: [photo(7)],
});
const scam = await add({
	title: "Large flat, very low rent",
	place: "Harbour",
	rentAll: 480,
	surface: 70,
	moneyAsked: "One month by transfer to hold the visit",
});
const garden = await add({
	url: "https://homes.example/ad/4702",
	title: "Ground floor with a garden",
	place: "Mill Quarter",
	address: "8 Orchard Road, Mill Quarter",
	lat: 10.03,
	lng: 20.03,
	rent: 1010,
	charges: 70,
	deposit: 1010,
	fee: 0,
	surface: 49,
	rooms: 2,
	has: ["bath", "garden"],
	photos: [photo(8)],
});
await add({
	url: "https://flats.example/12-a",
	title: "Two rooms, Mill Quarter",
	place: "Mill Quarter",
	rent: 1010,
	charges: 70,
	surface: 49,
	rooms: 2,
});
await you.paste(
	"Seen by a friend: https://homes.example/ad/5333 top floor, 950 a month, she says the street is quiet",
);
await you.decide(scam, {
	decision: "refused",
	reason: "They want money before a visit",
});
for (const id of [park, attic, garden])
	await you.decide(id, { decision: "kept", reason: null });

const write = async (home: string, name: string, n: number, more = {}) =>
	(
		await you.addContact({
			home,
			name,
			writtenOn: day(n),
			message:
				"Hello,\n\nI am looking for a home for the end of the month and yours fits what I need. My file is complete. I can visit any evening after 18:00.\n\nThank you,\nAlex",
			...more,
		})
	).id;
const step = async (
	contact: string,
	kind: "answered" | "replied" | "file_sent" | "refused",
	n: number,
	note?: string,
) => await you.addStep({ contact, kind, day: day(n), note });

const a = await write(park, "Rivermead Homes", -9, {
	phone: "555 0142",
	email: "hello@rivermead.example",
});
await step(a, "answered", -7, "They ask for the file before a visit");
await step(a, "file_sent", -7);
const b = await write(garden, "Sam Weaver", -20, { channel: "phone" });
await step(b, "answered", -18);
const c = await write(attic, "Quay Lettings", -5);
await step(c, "answered", -3);
const d = await write(corner, "Kim Aldous", -1);
await step(d, "answered", 0, "Is the start of the month possible for you?");
await you.addContact({
	home: corner,
	again: true,
	name: "Northgate Rentals",
	message:
		"Hello,\n\nIs the flat above the bakery still free? I can visit this week.\n\nAlex",
});

await you.addVisit({
	home: garden,
	day: day(-14),
	time: "18:15",
	offeredOn: day(-18),
	status: "done",
	who: "Sam Weaver",
	liked: ["quiet street", "garden"],
	disliked: ["damp in the bath"],
	verdict: "maybe",
});
await you.addVisit({
	home: park,
	day: day(1),
	time: "18:00",
	offeredOn: day(-6),
	status: "accepted",
	who: "Rivermead Homes",
	phone: "555 0142",
	address: "14 Mill Lane, Harbour, second door",
	note: "Ring at Rivermead",
});
await you.addVisit({
	home: attic,
	day: day(1),
	time: "18:50",
	offeredOn: day(-3),
	status: "accepted",
	who: "Quay Lettings",
});
await you.addVisit({
	home: corner,
	offeredOn: day(0),
	who: "Kim Aldous",
	slots: [
		{ day: day(1), time: "18:15" },
		{ day: day(3), time: "12:30" },
		{ day: day(4), time: "09:00" },
	],
});
await you.setWay(park, null, { minutes: 22, means: "public transport" });

for (const [name, ready] of [
	["Identity document", true],
	["Three last payslips", true],
	["Work contract", true],
	["Last tax notice", false],
] as const) {
	const { id } = await you.addPaper({ name });
	if (ready) await you.updatePaper(id, { ready });
}
await server.closeDb();
console.log("Filled.");
