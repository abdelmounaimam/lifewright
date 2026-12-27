// What someone said of themselves, brought into the log: once, and never over what they changed since.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { answersChanged, firstWeighIn } from "./answers.server";
import type { Db, Me } from "./me";
import { ROBIN } from "./robin";
import { closeDb, NOW, openDb, serviceFor, TODAY } from "./test-kit";

let db: Db;
before(async () => {
	db = await openDb();
});
after(closeDb);

const who = (owner: string, answers: Me["answers"]) => {
	const me = { ...ROBIN, owner, db, answers } as Me;
	return { me, food: serviceFor(db, owner, { me, now: () => NOW }) };
};
const weightOf = async ({ food }: ReturnType<typeof who>) =>
	(await food.day(TODAY)).weight?.kg ?? null;

test("the weight of the setup is a first weigh-in, once", async () => {
	const later = who("ida", {});
	await firstWeighIn(later.me);
	assert.equal(
		await weightOf(later),
		null,
		"nothing was said, nothing is made",
	);

	const ida = who("ida", { weight: 68 });
	await firstWeighIn(ida.me);
	assert.equal(await weightOf(ida), 68);
	await ida.food.deleteWeight(TODAY);
	await firstWeighIn(ida.me);
	assert.equal(await weightOf(ida), null, "removed, it stays removed");

	const jon = who("jon", { weight: 80 });
	await jon.food.logWeight({ day: "2026-11-02", kg: 81 });
	await firstWeighIn(jon.me);
	assert.equal(await weightOf(jon), null, "they weigh themselves already");
});

test("what they tell their assistant goes over Settings, and only that", async () => {
	const said = { goal: "lose", energyTarget: 2100, proteinTarget: 120 };
	const first = who("kai", said);
	const now = who("kai", { ...said, goal: "look", weight: 70 });
	await answersChanged(now.me, { goal: "lose", weight: null });
	assert.equal(await weightOf(now), 70);
	assert.equal((await now.food.settings()).trackOnly, true);

	// they save in the app: from then on it is the app that knows
	await first.food.updateSettings({
		targets: { kcal: 1900 },
		trackOnly: false,
	});
	const back = who("kai", { ...said, proteinTarget: 140, goal: "gain" });
	await answersChanged(back.me, { proteinTarget: 120, goal: "look" });
	const s = await back.food.settings();
	assert.deepEqual(
		[s.targets.kcal, s.targets.protein, s.pace.goal, s.trackOnly],
		[1900, 140, "gain", false],
	);
});
