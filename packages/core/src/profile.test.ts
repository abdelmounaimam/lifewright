import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
	findRoot,
	loadProfile,
	parseProfile,
	ProfileError,
	readProfileFile,
	writeProfileFile,
} from "./profile.server.ts";
import {
	NEUTRAL_PLACE,
	type ProfileInput,
	profileSchema,
	subjectOf,
} from "./profile.ts";

const root = mkdtempSync(join(tmpdir(), "lifewright-profile-"));
after(() => rmSync(root, { recursive: true, force: true }));

const profile = (): ProfileInput => ({
	version: 1,
	owner: "sam",
	people: {
		sam: {
			name: "Sam",
			language: "pt-BR",
			locale: "pt-BR",
			timeZone: "America/Sao_Paulo",
			country: "BR",
			currency: "BRL",
			units: { weight: "lb" },
			weekStartsOn: 7,
			principles: ["vegetarian"],
			modules: { food: { goal: "keep" } },
		},
	},
	modules: ["food"],
});

const problemsOf = (change: (p: ProfileInput) => void) => {
	const p = profile();
	change(p);
	const parsed = profileSchema.safeParse(p);
	return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join("."));
};

test("a short profile is enough: the rest has a default or stays unsaid", () => {
	const p = profileSchema.parse(profile());
	assert.equal(p.assistant.name, "Jarvis");
	assert.equal(p.people.sam.pronouns, null);
	assert.deepEqual(p.people.sam.units, {
		weight: "lb",
		height: "cm",
		energy: "kcal",
		distance: "km",
	});
});

test("the weights of the gym have their own unit only when it is said", () => {
	const units = (said: object) =>
		profileSchema.parse({
			...profile(),
			people: { sam: { ...profile().people.sam, units: said } },
		}).people.sam.units;
	assert.equal(units({ weight: "lb" }).gym, undefined);
	assert.deepEqual(units({ gym: "lb" }), {
		weight: "kg",
		gym: "lb",
		height: "cm",
		energy: "kcal",
		distance: "km",
	});
});

test("a wrong value is refused, and the place is named", () => {
	assert.deepEqual(
		problemsOf((p) => (p.people.sam.timeZone = "Mars/Olympus")),
		["people.sam.timeZone"],
	);
	assert.deepEqual(
		problemsOf((p) => (p.people.sam.currency = "EURO")),
		["people.sam.currency"],
	);
	assert.deepEqual(
		problemsOf((p) => (p.owner = "nobody")),
		["owner"],
	);
	assert.deepEqual(
		problemsOf((p) => (p.modules = ["food", "food"])),
		["modules"],
	);
});

test("an unknown key is refused: a typo never passes in silence", () => {
	const typo = { ...profile(), module: [] };
	assert.equal(profileSchema.safeParse(typo).success, false);
});

test("the owner gets their answers", () => {
	const sam = subjectOf(profileSchema.parse(profile()), "sam");
	assert.equal(sam.name, "Sam");
	assert.deepEqual(sam.modules.food, { goal: "keep" });
});

test("someone else gets the place of the owner and nothing of their life", () => {
	const p = profileSchema.parse(profile());
	const guest = subjectOf(p, "guest");
	assert.equal(guest.currency, "BRL");
	assert.equal(guest.timeZone, "America/Sao_Paulo");
	assert.equal(guest.name, null);
	assert.deepEqual(guest.principles, []);
	assert.deepEqual(guest.modules, {});
	// a label that is also a name of Object.prototype is nobody
	assert.equal(subjectOf(p, "constructor").name, null);
});

test("without a profile everything is neutral", () => {
	const s = subjectOf(null, "dev");
	assert.equal(s.timeZone, NEUTRAL_PLACE.timeZone);
	assert.deepEqual(s.modules, {});
});

test("the file: written whole, read back, found from a folder below", () => {
	writeFileSync(join(root, "pnpm-workspace.yaml"), "");
	const below = join(root, "apps", "food");
	mkdirSync(below, { recursive: true });
	assert.equal(readProfileFile(root), null);
	const written = writeProfileFile(root, profile());
	assert.deepEqual(readProfileFile(root), written);
	assert.deepEqual(readdirSync(join(root, "profile")), ["profile.json"]);
	assert.equal(findRoot(below), root);
	assert.deepEqual(loadProfile({ from: below }), written);
});

test("an invalid profile never replaces a good one", () => {
	const before = readProfileFile(root);
	const bad = { ...profile(), owner: "nobody" };
	assert.throws(() => writeProfileFile(root, bad), ProfileError);
	assert.deepEqual(readProfileFile(root), before);
	assert.equal(existsSync(join(root, "profile", "profile.json.new")), false);
});

test("the variable wins over the file, and a broken one stops the start", () => {
	const other = { ...profile(), assistant: { name: "Ada" } };
	const variable = JSON.stringify(other);
	assert.equal(loadProfile({ variable, from: root })?.assistant.name, "Ada");
	assert.throws(() => loadProfile({ variable: "{", from: root }), ProfileError);
	assert.equal(loadProfile({ variable: " ", from: root })?.owner, "sam");
});

test("the error says where, never what", () => {
	const p = profile();
	p.people.sam.currency = "my secret";
	try {
		parseProfile(JSON.stringify(p), "x");
		assert.fail("should have thrown");
	} catch (e) {
		assert.ok(e instanceof ProfileError);
		assert.match(e.message, /people\.sam\.currency/);
		assert.doesNotMatch(e.message, /my secret/);
	}
});

test("the names that computers give for their zone", () => {
	for (const timeZone of [
		"Asia/Kolkata",
		"Europe/Kyiv",
		"America/Argentina/Buenos_Aires",
		"America/Port-au-Prince",
		"UTC",
	])
		assert.deepEqual(
			problemsOf((p) => (p.people.sam.timeZone = timeZone)),
			[],
			timeZone,
		);
	assert.equal(problemsOf((p) => (p.people.sam.timeZone = "+02:00")).length, 1);
});
