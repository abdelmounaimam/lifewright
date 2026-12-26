// The recipe tools on the real service and the real book (Sat 21 Nov 2026, 19:30 in Berlin), in the words
// people use: suggestions, reading a recipe, logging one with changes and the rest for tomorrow, undoing
// it in one call, their own recipes, keep and drop, and that a refusal or a question never writes anything.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { as as signIn, close, open, TODAY, TOMORROW } from "./real-kit.ts";

const EVENING = "2026-11-21T19:30:00+01:00";
const YASSA = "poulet-yassa";

before(open);
after(close);

/** At dinner time, with a kitchen without an oven. */
async function as(owner: string, fresh = true) {
	const c = await signIn(owner, {
		at: EVENING,
		fresh,
		settings: { equipment: ["pan", "pot", "microwave"] },
	});
	return {
		...c,
		lines: async () =>
			(await c.svc.day(TODAY)).entryCount +
			(await c.svc.day(TOMORROW)).entryCount,
	};
}

const TAJINE = {
	name: "Tajine de dinde",
	meals: ["dinner", "lunch"],
	servings: 2,
	protein: "turkey",
	extras: ["Cumin"],
	ingredients: [
		{
			query: "escalope de dinde",
			quantity: 350,
			unit: "g",
			note: "en dés",
		},
		{ query: "huile d'olive", quantity: 10, unit: "g" },
		{ food_id: "ciqual:9681", quantity: 120, unit: "g" },
		{ query: "huile d'olive", quantity: 5, unit: "g" },
	],
	methods: [
		{
			label: "En cocotte",
			equipment: ["pot"],
			prep_minutes: 10,
			cook_minutes: 35,
			steps: ["Saisir la dinde.", "Mijoter 30 minutes."],
		},
	],
};

test("'je mange quoi ce soir ?': three picks with their why, the screen's own, nothing logged", async () => {
	const c = await as("rec-suggest");
	try {
		const r = await c.ask("suggest_recipes", {});
		assert.equal(r.error, false, r.said);
		assert.match(
			r.said,
			/^For dinner \(about 950 kcal and 54 g protein for this meal\): 1\) .+ 3\) .+\.$/,
		);
		assert.equal(r.j.picks.length, 3);
		for (const p of r.j.picks) {
			assert.ok(p.why.length > 0);
			assert.equal(p.can_cook, true);
		}
		const screen = await c.svc.suggestRecipes();
		assert.deepEqual(
			r.j.picks.map((p: { recipe_id: string }) => p.recipe_id),
			screen.picks.map((p) => p.card.id),
		);
		const other = await c.ask("suggest_recipes", {
			exclude: r.j.picks.map((p: { recipe_id: string }) => p.recipe_id),
		});
		for (const p of other.j.picks)
			assert.ok(!screen.picks.some((s) => s.card.id === p.recipe_id));
		assert.equal(await c.lines(), 0);
	} finally {
		await c.close();
	}
});

test("what they have, the time they have, another day, and an honest none", async () => {
	const c = await as("rec-have");
	try {
		const r = await c.ask("suggest_recipes", {
			have: ["thon", "œufs", "licorne"],
			max_minutes: 20,
		});
		assert.match(r.said, /uses your thon/);
		assert.match(r.said, /No recipe for dinner uses licorne\.$/);
		assert.ok(r.j.picks.every((p: { minutes: number }) => p.minutes <= 20));
		const none = await c.ask("suggest_recipes", { have: ["licorne"] });
		assert.equal(none.error, false);
		assert.equal(none.said, "No recipe for dinner uses licorne.");
		assert.equal(none.j.status, "none");
		const tuesday = await c.ask("suggest_recipes", {
			date: "2026-11-24",
			meal: "dinner",
		});
		assert.match(tuesday.said, /^For dinner on Tue 24 Nov /);
		for (const date of ["2026-12-25", "2026-11-01"])
			assert.equal((await c.ask("suggest_recipes", { date })).error, true);
	} finally {
		await c.close();
	}
});

test("'comment on fait le parmentier ?': weighed for who eats, with steps; another way; which one", async () => {
	const c = await as("rec-read");
	try {
		const pie = await c.ask("get_recipe", { recipe: "le parmentier" });
		assert.match(
			pie.said,
			/^Parmentier de bœuf à la patate douce, à la poêle, for 2: 45 min\. 420 g /,
		);
		assert.match(pie.said, /One serving: 745 kcal, 59 g protein\.$/);
		assert.ok(pie.j.steps.length >= 2);
		const four = await c.ask("get_recipe", {
			recipe: "poulet yassa",
			servings: 4,
			method: "four",
		});
		assert.match(four.said, /880 g Filet de poulet/);
		assert.match(four.said, /Their kitchen has no oven for it\.$/);
		// cooking for four does not change what one serving gives
		assert.equal(four.j.per_serving.kcal, 696);
		const which = await c.ask("get_recipe", { recipe: "saumon" });
		assert.equal(which.j.status, "needs_choice");
		assert.equal(which.j.candidates.length, 2);
		for (const args of [
			{ recipe: "lasagnes" },
			{ recipe: "parmentier", method: "barbecue" },
		])
			assert.equal((await c.ask("get_recipe", args)).error, true);
	} finally {
		await c.close();
	}
});

test("'le yassa, 70 g de riz, dinde au lieu du poulet, sans huile, le reste demain midi': one call, one undo", async () => {
	const c = await as("rec-log");
	try {
		const r = await c.ask("log_food", {
			items: [
				{
					recipe: "poulet yassa",
					changes: [
						{ query: "riz", quantity: 70, unit: "g" },
						{ query: "escalope de dinde", instead_of: "poulet" },
						{ query: "huile", quantity: 0 },
					],
					leftover: { meal: "lunch" },
				},
			],
		});
		assert.equal(r.error, false, r.said);
		assert.match(
			r.said,
			/^Logged 1 portion of Poulet yassa et riz \(à la poêle; 70 g Riz blanc; 220 g Escalope de dinde instead of Filet de poulet; without Huile d'olive\) at dinner: 656 kcal, 62 g protein\. 1 portion more at lunch tomorrow \(656 kcal\)\. Today: 656 of 2,100 kcal/,
		);
		const today = (await c.svc.day(TODAY)).meals[3]?.entries ?? [];
		const next = (await c.svc.day(TOMORROW)).meals[1]?.entries ?? [];
		assert.deepEqual(
			today.map((e) => [e.foodId, e.quantity]),
			next.map((e) => [e.foodId, e.quantity]),
		);
		assert.ok(!today.some((e) => e.foodId === "ciqual:36017"));
		assert.ok([...today, ...next].every((e) => e.recipeId === YASSA));
		assert.equal(r.j.undo.length, 1);
		const undo = await c.ask("edit_entry", r.j.undo[0]);
		assert.match(
			undo.said,
			/^Took out 6 lines from dinner \(656 kcal\) and 6 lines from lunch tomorrow/,
		);
		assert.equal(await c.lines(), 0);
		const back = await c.ask("edit_entry", undo.j.undo);
		assert.equal(back.error, false, back.said);
		assert.equal(await c.lines(), 12);
	} finally {
		await c.close();
	}
});

test("the leftover scales with its portions, changes included", async () => {
	const c = await as("rec-scale");
	try {
		await c.ask("log_food", {
			items: [
				{
					recipe: YASSA,
					portions: 2,
					changes: [{ query: "riz", quantity: 100, unit: "g" }],
					leftover: { meal: "lunch", portions: 1 },
				},
			],
		});
		const rice = async (day: string) =>
			(await c.svc.day(day)).meals
				.flatMap((m) => m.entries)
				.find((e) => e.foodId === "ciqual:9100")?.quantity;
		assert.equal(await rice(TODAY), 100);
		assert.equal(await rice(TOMORROW), 50);
	} finally {
		await c.close();
	}
});

test("a recipe with other foods; its own meal when the clock's does not fit", async () => {
	const c = await as("rec-meal", false);
	try {
		const r = await c.ask("log_food", {
			items: [
				{ recipe: "parmentier", portions: 1.5 },
				{ query: "banane", quantity: 1 },
			],
		});
		assert.match(
			r.said,
			/^Logged 1.5 portions of Parmentier de bœuf à la patate douce \(à la poêle\) and /,
		);
		assert.equal(r.j.meal, "dinner");
		const p = await c.ask("log_food", { items: [{ recipe: "porridge" }] });
		assert.equal(p.j.meal, "breakfast");
	} finally {
		await c.close();
	}
});

test("a question or a refusal writes nothing", async () => {
	const c = await as("rec-refuse");
	try {
		const banana = { query: "banane", quantity: 1 };
		const which = await c.ask("log_food", {
			items: [banana, { recipe: "saumon" }],
		});
		assert.equal(which.j.status, "needs_choice");
		assert.match(
			which.said,
			/1\) Pain de seigle, saumon fumé et concombre 2\) /,
		);
		const bad: Record<string, unknown>[] = [
			{ recipe: "lasagnes" },
			{ recipe: "parmentier", quantity: 200, unit: "g" },
			{ recipe: "parmentier", method: "barbecue" },
			{ recipe: "parmentier", changes: [{ query: "navet", quantity: 0 }] },
			{
				recipe: "parmentier",
				changes: [{ query: "dinde", instead_of: "navet" }],
			},
			{ recipe: "parmentier", leftover: { meal: "lunch", date: "2026-11-25" } },
			{ recipe: "parmentier", query: "riz" },
			{ query: "riz", quantity: 70, unit: "g", portions: 2 },
		];
		for (const item of bad) {
			const r = await c.ask("log_food", { items: [banana, item] });
			assert.equal(r.error, true, `${JSON.stringify(item)}: ${r.said}`);
		}
		assert.equal(await c.lines(), 0);
		assert.equal(
			(await c.ask("edit_entry", { undo_batches: ["nope"] })).error,
			true,
		);
	} finally {
		await c.close();
	}
});

test("their tajine: every ingredient a food, oil said twice is one line, then found, corrected, logged", async () => {
	const c = await as("rec-own");
	try {
		const r = await c.ask("save_recipe", TAJINE);
		assert.equal(r.j.status, "saved", r.said);
		assert.match(r.said, /^Saved Tajine de dinde: 2 servings of \d+ kcal and /);
		const id = r.j.recipe_id as string;
		const view = await c.svc.recipe(id);
		assert.deepEqual(
			view.methods[0]?.lines.map((l) => [l.food.id, l.ingredient.quantity]),
			[
				["ciqual:36304", 350],
				["ciqual:17270", 15],
				["ciqual:9681", 120],
			],
		);
		assert.equal(view.methods[0]?.lines[0]?.ingredient.note, "en dés");
		// the same again is not a second one
		assert.equal((await c.ask("save_recipe", TAJINE)).j.status, "exists");
		// one field corrected, the rest kept
		const three = await c.ask("save_recipe", { recipe_id: id, servings: 3 });
		assert.equal(three.j.status, "changed");
		assert.equal(three.j.servings, 3);
		assert.equal((await c.svc.recipe(id)).methods[0]?.lines.length, 3);
		const log = await c.ask("log_food", {
			items: [{ recipe: "mon tajine" }],
		});
		assert.match(log.said, /^Logged 1 portion of Tajine de dinde /);
		assert.equal(log.j.recognised[0].from, "their recipes");
	} finally {
		await c.close();
	}
});

test("'garde le yassa, mais avec de la dinde': their version, the turkey where the chicken was", async () => {
	const c = await as("rec-based");
	try {
		const r = await c.ask("save_recipe", {
			based_on: "poulet yassa",
			name: "Yassa de dinde",
			changes: [{ query: "escalope de dinde", instead_of: "poulet" }],
		});
		assert.equal(r.j.status, "saved", r.said);
		assert.match(
			r.said,
			/440 g Escalope de dinde instead of Filet de poulet\. The steps are still the original's/,
		);
		const own = await c.svc.recipe(r.j.recipe_id);
		const book = await c.svc.recipe(YASSA);
		assert.equal(own.methods[0]?.lines[0]?.food.id, "ciqual:36304");
		assert.equal(own.methods[0]?.lines.length, book.methods[0]?.lines.length);
		// the oven way has no oil: it is another list, so it stays with the original
		assert.deepEqual(
			own.methods.map((m) => m.id),
			["pan"],
		);
		const undo = await c.ask("save_recipe", r.j.undo);
		assert.equal(undo.j.status, "deleted");
		const back = await c.ask("save_recipe", undo.j.undo);
		assert.equal(back.j.status, "restored");
	} finally {
		await c.close();
	}
});

test("save_recipe: a doubt, a gap or the book itself saves nothing", async () => {
	const c = await as("rec-gap");
	try {
		const bad: Record<string, unknown>[] = [
			{ name: "Truc" },
			{ recipe_id: YASSA, servings: 3 },
			{ based_on: YASSA },
			{ based_on: "lasagnes", name: "Lasagnes" },
			{ recipe_id: "my-nothing", servings: 3 },
			{ recipe_id: "my-nothing", delete: true, name: "X" },
			{
				...TAJINE,
				ingredients: [{ query: "poudre de licorne", quantity: 5, unit: "g" }],
			},
			{ ...TAJINE, changes: [{ query: "riz", quantity: 5, unit: "g" }] },
		];
		for (const args of bad) {
			const r = await c.ask("save_recipe", args);
			assert.equal(r.error, true, `${JSON.stringify(args)}: ${r.said}`);
		}
		assert.ok(!(await c.svc.recipes()).some((r) => r.own));
	} finally {
		await c.close();
	}
});

test("'plus jamais ça', 'on garde': the suggestions follow, and it can be taken back", async () => {
	const c = await as("rec-rate");
	try {
		const top = (await c.ask("suggest_recipes", {})).j.picks[0];
		const r = await c.ask("rate_recipe", { recipe: top.name, rating: "drop" });
		assert.match(r.said, /is not suggested any more\. It stays in the book\.$/);
		const after = await c.ask("suggest_recipes", { limit: 6 });
		assert.ok(
			!after.j.picks.some(
				(p: { recipe_id: string }) => p.recipe_id === top.recipe_id,
			),
		);
		const undo = await c.ask("rate_recipe", r.j.undo);
		assert.equal(undo.j.rating, null);
		assert.equal(
			(await c.ask("rate_recipe", { recipe: "poulet", rating: "keep" })).j
				.status,
			"needs_choice",
		);
	} finally {
		await c.close();
	}
});

test("a packaged product in their recipe: its own text is never said", async () => {
	const c = await as("rec-off");
	try {
		const product = (
			await c.svc.search({ query: "marmite", remote: true })
		).find((h) => h.source === "off" && h.complete);
		assert.ok(product, "the mock has a packaged product");
		const r = await c.ask("save_recipe", {
			...TAJINE,
			name: "Crêpe",
			ingredients: [{ food_id: product.id, quantity: 20, unit: "g" }],
		});
		assert.equal(r.j.status, "saved", r.said);
		assert.ok(!r.said.includes(product.name), r.said);
		assert.deepEqual(r.j.recognised[0].ingredient, {
			untrusted_text: product.name,
			source: "openfoodfacts",
		});
	} finally {
		await c.close();
	}
});
