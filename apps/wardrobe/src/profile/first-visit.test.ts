// Someone who opens the app for the first time: what setup knows is not asked again, what was passed stays passed, and
// what nobody said is "not said yet", never "nothing" and never zero.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { people } from "#/server/people.test-util";
import { person as inWords } from "#/stylist/rules";

// "noor" answered at setup, and did not know some of it; "robin" was asked nothing
const someone = (name: string) => ({
	name,
	language: "en",
	timeZone: "Europe/London",
	currency: "GBP",
	locale: "en-GB",
	country: "GB",
});
const KIM = {
	side: "both",
	topSize: "L",
	shoeSize: "43",
	budget: 100,
	pictureLimit: 4,
};
const setup = JSON.stringify({
	version: 1,
	owner: "noor",
	modules: ["wardrobe"],
	people: {
		noor: {
			...someone("Noor"),
			modules: {
				wardrobe: {
					side: "women",
					topSize: "M",
					trouserSize: null,
					occasions: ["work", "going out"],
					refuses: null,
					budget: 200,
					budgetBy: null,
					pictureLimit: null,
				},
			},
		},
		robin: someone("Robin"),
		sam: {
			...someone("Sam"),
			modules: { wardrobe: { side: "men", topSize: "L" } },
		},
		kim: { ...someone("Kim"), modules: { wardrobe: KIM } },
	},
});
const { as, profile, outfits, slots, made, assistant, photo, server, close } =
	await people(["robin", "noor", "sam", "kim"], { LIFEWRIGHT_PROFILE: setup });
const { moneyOf } = await import("#/pictures/money.server");
after(close);

const ask = async (owner: string) =>
	(await outfits(owner)).create({
		slots: await slots(owner),
		note: "",
		setting: "studio",
		quality: "low",
		agreedUsd: 1,
	});

test("what setup knows is not asked again, and what it does not know is null", async () => {
	const mine = await profile("noor");
	assert.deepEqual((await mine.read()).toAsk, []);
	const c = await mine.choices();
	assert.equal(c.side, "women");
	assert.deepEqual(c.occasions, ["work", "going out"]);
	for (const k of [
		"refuses",
		"budgetBy",
		"monthlyLimitUsd",
		"follows",
	] as const)
		assert.equal(c[k], null, k);
	const nobody = await (await profile("robin")).choices();
	for (const k of ["side", "occasions", "refuses", "budget"] as const)
		assert.equal(nobody[k], null, k);
});

test("a step that was passed stays passed, and hides nothing said later", async () => {
	const mine = await profile("robin");
	assert.deepEqual((await mine.read()).toAsk, ["clothes", "sizes"]);
	// who said a side and sizes at setup is asked the rest here
	assert.deepEqual((await (await profile("sam")).read()).toAsk, ["clothes"]);
	await mine.pass("clothes", { choices: { side: "men" } });
	// opened again, on this device or another
	const again = await (await profile("robin")).read();
	assert.deepEqual(again.toAsk, ["sizes"]);
	assert.equal(again.doneAt, null);
	assert.equal((await mine.choices()).side, "men");
	assert.equal((await mine.choices()).occasions, null);
	assert.deepEqual((await mine.pass("sizes", {})).toAsk, []);
	const { profiles, choices } = server.tables;
	const db = await server.getDb();
	const stored = JSON.stringify([
		await db.select({ sizes: profiles.sizes }).from(profiles),
		await db.select().from(choices),
	]);
	assert.doesNotMatch(stored, /null/);
});

test("no picture, and no photo read, before they said what a month may cost", async () => {
	const mine = await profile("noor");
	await mine.confirmAdult();
	const before = await moneyOf(await as("noor")).read();
	assert.equal(before.limitUsd, null);
	assert.equal(before.leftUsd, null);
	await assert.rejects(ask("noor"), /not said yet how much pictures may cost/);
	await assert.rejects(
		mine.addPhoto(1, await photo()),
		/not said yet how much pictures may cost/,
	);
	const told = await assistant("noor", "get_money");
	assert.match(told.say, /not said yet/);
	assert.doesNotMatch(told.text, /\$0(\.00)? |null this month/);
	await mine.changeChoices({ monthlyLimitUsd: 2 });
	const { id } = await ask("noor");
	assert.equal((await made("noor", id)).status, "done");
	// taken back, it is asked again
	await mine.changeChoices({ monthlyLimitUsd: null });
	await assert.rejects(ask("noor"), /not said yet/);
});

test("the stylist and the assistant hear that it was not said", async () => {
	const mine = await profile("noor");
	const said = inWords({
		name: null,
		language: "en",
		currency: "GBP",
		today: "2026-12-27",
		principles: [],
		profile: await mine.read(),
		choices: await mine.choices(),
		notes: [],
	});
	assert.match(said, /women's clothes/);
	assert.match(said, /Refuses: not said yet/);
	assert.match(said, /trousers not said yet/);
	const { text } = await assistant("noor", "get_profile");
	assert.match(text, /not_said_yet/);
	assert.match(text, /"refuses"/);
});

test("what they tell their assistant later goes over what they changed in the app, and only that", async () => {
	const { appMeta, choices, profiles } = server.tables;
	const db = await server.getDb();
	// kim changed three things in the app, then said a new side, size and limit to the assistant: the frame hands over
	// what differs from the answers it knew
	await db.insert(choices).values({
		owner: "kim",
		chosen: { side: "men", budget: 90, monthlyLimitUsd: 9 },
	});
	await db.insert(profiles).values({
		owner: "kim",
		measurements: {},
		sizes: { top: "S", shoeEu: "44" },
		style: { styles: [], fit: null },
	});
	await db.insert(appMeta).values({
		key: "answers:kim",
		value: { ...KIM, side: "women", topSize: "XL", pictureLimit: 1 },
	});
	const mine = await profile("kim");
	const c = await mine.choices();
	assert.deepEqual([c.side, c.budget, c.monthlyLimitUsd], ["both", 90, 4]);
	const { sizes } = await mine.read();
	assert.deepEqual([sizes.top, sizes.shoeEu], ["L", "44"]);
});
