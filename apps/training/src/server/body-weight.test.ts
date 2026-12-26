// The body weight belongs to the food app when there is one (src/gym/body-weight.ts). Two people (alice
// and bob), through the real tools of the connector, in both modes of the app:
// - the database holds no view of the food app: the app's own weigh-ins, log_body writes them;
// - the database holds its published body weight (the view food.body_weights): every tool that reads shows
//   those weigh-ins, each person's own; log_body takes no weight (a waist still), delete_body leaves the
//   weigh-ins to the food app; the stored logbook keeps its old rows untouched.
// The view is a stand-in with the columns the food app publishes, over a table of this test's own: this
// app never reads the tables of another.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { addDays } from "#/gym/logic";

import { people } from "./people.test-util";

const { server, read, call, close } = await people("alice", "bob");
after(close);
const { today } = await server.as("alice");
// six days in a row, three weeks ago
const [D1 = "", D2 = "", D3 = "", D4 = "", D5 = "", D6 = ""] = Array.from(
	{ length: 6 },
	(_, i) => addDays(today, i - 21),
);
const { bodyWeightSource } = await import("./body-weight.server");

const stored = async (label: string) =>
	Object.values((await read(label)).body)
		.filter((b) => !b.deleted)
		.map((b) => `${b.date} ${b.weight ?? "-"} ${b.waist ?? "-"}`)
		.sort();

const exec = async (script: string) =>
	(await server.getDatabase()).runner.transaction((tx) => tx.exec(script));

const ta = "alice";
const tb = "bob";

test("no food app in the database: the app's own weigh-ins", async () => {
	assert.deepEqual(await bodyWeightSource("alice"), { from: "app" });
	const logged = await call(ta, "log_body", {
		weight: 58.3,
		date: D1,
	});
	assert.equal(logged.error, false, logged.text);
	assert.match(logged.text, new RegExp(`^Logged\\. ${D1}: 58\\.3 kg$`));
	assert.equal(
		(await call(tb, "log_body", { weight: 97.4, date: D1 })).error,
		false,
	);
	assert.match(
		(await call(ta, "show_body_weight")).text,
		new RegExp(`${D1} 58\\.3 kg`),
	);
	assert.match(
		(await call(tb, "show_body_weight")).text,
		new RegExp(`${D1} 97\\.4 kg`),
	);
	assert.doesNotMatch((await call(ta, "show_body_weight")).text, /97\.4/);
	const deleted = await call(ta, "delete_body", { date: D1 });
	assert.equal(deleted.error, false, deleted.text);
	assert.equal((await call(ta, "restore_body", { date: D1 })).error, false);
	assert.deepEqual(await stored("alice"), [`${D1} 58.3 -`]);
	assert.deepEqual(await stored("bob"), [`${D1} 97.4 -`]);
});

test("the food app in the database: every read shows its weigh-ins, each person's own", async () => {
	// what the food app publishes, over a stand-in table
	await exec(`CREATE SCHEMA food;
CREATE TABLE food.stand_in (owner text NOT NULL, day text NOT NULL, kg double precision NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE VIEW food.body_weights AS SELECT owner, day, kg, created_at AS logged_at FROM food.stand_in;
INSERT INTO food.stand_in (owner, day, kg) VALUES
  ('alice', '${D3}', 57.6), ('alice', '${D2}', 57.9),
  ('bob', '${D2}', 98.2);`);
	assert.deepEqual(await bodyWeightSource("alice"), {
		from: "food",
		weights: [
			{ day: D2, kg: 57.9 },
			{ day: D3, kg: 57.6 },
		],
	});
	assert.deepEqual(await bodyWeightSource("bob"), {
		from: "food",
		weights: [{ day: D2, kg: 98.2 }],
	});
	assert.deepEqual(await bodyWeightSource("carol"), {
		from: "food",
		weights: [],
	});
	const alice = (await call(ta, "show_body_weight")).text;
	assert.match(alice, new RegExp(`2 weigh-ins from ${D2} to ${D3}`));
	assert.match(alice, new RegExp(`${D2} 57\\.9 kg`));
	assert.doesNotMatch(alice, /58\.3|98\.2/, "not her old copy, not bob's");
	const bob = (await call(tb, "show_body_weight")).text;
	assert.match(bob, new RegExp(`1 weigh-ins? from ${D2}`));
	assert.match(bob, /98\.2/);
	assert.doesNotMatch(bob, /97\.4|57\.9|57\.6/);
	// the summary reads the same weight
	const summary = (await call(ta, "show_summary", {})).text;
	assert.doesNotMatch(summary, /58\.3/);
	// the app's old row is still there, untouched
	assert.deepEqual(await stored("alice"), [`${D1} 58.3 -`]);
});

test("the food app in the database: no weigh-in is taken here, a waist still is", async () => {
	const refused = await call(ta, "log_body", {
		weight: 57.2,
		date: D4,
	});
	assert.equal(refused.error, true);
	assert.match(refused.text, /logged in your food app/);
	assert.match(refused.text, /Nothing was saved/);
	assert.deepEqual(await stored("alice"), [`${D1} 58.3 -`]);

	const both = await call(ta, "log_body", {
		weight: 57.2,
		waist: 69,
		date: D4,
	});
	assert.equal(both.error, false, both.text);
	assert.match(
		both.text,
		new RegExp(`^Logged the waist only\\. ${D4}: waist 69 cm\\.`),
	);
	assert.match(both.text, /The weight was not saved/);
	assert.deepEqual(await stored("alice"), [`${D1} 58.3 -`, `${D4} - 69`]);
	assert.equal(
		(await call(ta, "log_body", { waist: 68.5, date: D5 })).error,
		false,
	);

	// its weigh-ins are deleted there; an old weight-only row of the app is not touched either
	for (const date of [D2, D1]) {
		const r = await call(ta, "delete_body", { date });
		assert.equal(r.error, true, date);
		assert.match(r.text, /corrected or deleted there/);
	}
	// a waist of the app is still the app's to delete and restore
	assert.equal((await call(ta, "delete_body", { date: D5 })).error, false);
	assert.equal((await call(ta, "restore_body", { date: D5 })).error, false);
	assert.deepEqual(await stored("alice"), [
		`${D1} 58.3 -`,
		`${D4} - 69`,
		`${D5} - 68.5`,
	]);
	// bob's logbook never moved
	assert.deepEqual(await stored("bob"), [`${D1} 97.4 -`]);
	// the weight shown is still the food app's only
	const shown = (await call(ta, "show_body_weight")).text;
	assert.match(shown, /2 weigh-ins/);
	assert.doesNotMatch(shown, /57\.2/);
});

test("a view that breaks its contract: logged, and the app keeps its own weigh-ins", async () => {
	await exec(`DROP VIEW food.body_weights;
CREATE VIEW food.body_weights AS SELECT owner, day FROM food.stand_in;`);
	const errors: string[] = [];
	const log = console.error;
	console.error = (...a: unknown[]) => {
		errors.push(a.map(String).join(" "));
	};
	try {
		assert.deepEqual(await bodyWeightSource("alice"), { from: "app" });
	} finally {
		console.error = log;
	}
	assert.match(errors.join("\n"), /no column kg/);
	await exec("DROP SCHEMA food CASCADE");
	assert.deepEqual(await bodyWeightSource("alice"), { from: "app" });
	assert.equal(
		(await call(ta, "log_body", { weight: 57.1, date: D6 })).error,
		false,
		"back on its own database: the weigh-in is taken here again",
	);
});
