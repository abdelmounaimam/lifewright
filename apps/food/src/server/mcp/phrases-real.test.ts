// What people say of a food, onto the real catalogue: which food is found, in which state, counted how, and
// what is asked back. The rules on plain values: near-names.test.ts, plainest-food.test.ts and tools/resolve.test.ts.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { as, close, open } from "./real-kit.ts";
import { sp } from "./test-kit.ts";

const YOGHURT = "ciqual:19593"; // Yaourt ou lait fermenté, nature

before(open);
after(close);

test("Marmite from Open Food Facts, saumon raw first, c. à s. d'huile, beurre 10 g", async () => {
	const c = await as("real-phrases", { fresh: true });
	try {
		// nothing local is called Marmite: the packaged product, its exact name, logged in their words
		const n = await c.call("log_food", {
			items: [{ query: "Marmite", quantity: 15, unit: "g" }],
		});
		assert.equal(n.error, false, n.out[0]);
		assert.equal(c.json(n).status, "logged", n.out[0]);
		assert.match(sp(n.out[0]), /^Logged 15 g Marmite at lunch: 39 kcal/);
		assert.equal(c.json(n).recognised[0].food_id, "off:50184385");

		// saumon: a raw salmon before the canned, drained one
		const s = await c.call("log_food", {
			items: [{ query: "saumon", quantity: 150, unit: "g" }],
		});
		const j = c.json(s);
		if (j.status === "needs_choice") {
			const names = j.choices[0].candidates.map(
				(x: { name: string }) => x.name,
			);
			const raw = names.findIndex((x: string) => /cru/.test(x));
			const canned = names.findIndex((x: string) => /appertis/.test(x));
			assert.ok(raw >= 0, names.join(" | "));
			assert.ok(canned < 0 || raw < canned, names.join(" | "));
		} else assert.match(j.recognised[0].as, /cru/);

		// c. à s. d'huile: a tablespoon of oil
		const oil = await c.call("log_food", {
			items: [{ query: "huile d'olive", quantity: 1, unit: "c. à s." }],
		});
		assert.equal(oil.error, false, oil.out[0]);
		assert.equal(c.json(oil).logged[0].food_id, "ciqual:17270");
		assert.match(sp(oil.out[0] ?? ""), /1 tbsp/);

		const butter = await c.call("log_food", {
			items: [{ query: "beurre", quantity: 10, unit: "g" }],
		});
		assert.equal(butter.error, false, butter.out[0]);
	} finally {
		await c.close();
	}
});

test("steak haché, riz basmati, café, a spoon of oil, slices of turkey", async () => {
	const c = await as("foods");
	const log = (item: Record<string, unknown>) =>
		c.call("log_food", { items: [item], meal: "lunch" });
	try {
		const steak = await log({ query: "steak haché", quantity: 1 });
		assert.equal(c.json(steak).status, "logged", steak.out[0]);
		assert.match(sp(steak.out[0] ?? ""), /^Logged 1 portion \(125 g\) /);

		// the same rice in two states, they weigh raw: the dry one, said as stored
		const rice = await log({ query: "riz basmati", quantity: 70, unit: "g" });
		assert.equal(c.json(rice).status, "logged", rice.out[0]);
		assert.match(
			sp(rice.out[0] ?? ""),
			/^Logged 70 g Riz thaï ou basmati, cru \(dry\) /,
		);

		// the coffees give the same numbers, so the brewed one is found; "un café"
		// is its usual cup (150 ml), an estimate (never a choice between coffees)
		const coffee = await log({ query: "café", quantity: 1 });
		assert.equal(c.json(coffee).status, "logged", coffee.out[0]);
		assert.match(
			sp(coffee.out[0] ?? ""),
			/^Logged 150 g Café, non instantané, sans sucres ajoutés, prêt à boire .*estimate \(1 cup counted as 150 ml\)/,
		);

		const oil = await log({ query: "huile", quantity: 1.5, unit: "cuillère" });
		assert.equal(c.json(oil).status, "logged", oil.out[0]);
		assert.equal(c.json(oil).logged[0].serving, "1 tbsp (13.5 g)");
		assert.match(sp(oil.out[0] ?? ""), /"cuill[eè]re" read as a tablespoon/);

		const turkey = await log({ query: "dinde", quantity: 3, unit: "tranches" });
		assert.equal(c.json(turkey).status, "logged", turkey.out[0]);
		assert.match(sp(turkey.out[0] ?? ""), /^Logged 3 × slice \(30 g\) /);
		assert.equal(sp(c.json(turkey).logged[0].serving), "1 slice (30 g)");

		const cream = await log({
			query: "crème",
			quantity: 2,
			unit: "cuillères à soupe",
		});
		// a spoon it has no portion for is the standard 15 ml, logged in the grams they weigh it in
		const said = sp(cream.out[0] ?? "");
		assert.equal(c.json(cream).status, "logged", said);
		assert.match(
			said,
			/^Logged 30 g Crème légère 15 % épaisse .*Note: estimate \(1 tbsp counted as 15 ml\): 2 tbsp = 30 g\./,
		);
	} finally {
		await c.close();
	}
});

test("'un yaourt nature' offers the plain yoghurt; 'chocolat noir' the plain bars", async () => {
	const c = await as("plain");
	try {
		// the plain one is logged, Ciqual's averages after it
		const y = await c.log({ query: "yaourt nature", quantity: 1 });
		assert.equal(c.json(y).status, "logged", y.out[0]);
		assert.equal(
			c.json(y).logged[0].name,
			"Yaourt ou lait fermenté, nature",
			y.out[0],
		);
		// the plain one is in search_foods' first three too
		const s = await c.call("search_foods", { query: "yaourt nature" });
		const listed = c
			.json(s)
			.foods.slice(0, 3)
			.map((x: { name: string }) => x.name);
		assert.ok(listed.includes("Yaourt ou lait fermenté, nature"), listed);

		const ch = await c.log({ query: "chocolat noir", quantity: 20, unit: "g" });
		assert.equal(c.json(ch).status, "needs_choice", ch.out[0]);
		const said = sp(ch.out[0] ?? "");
		assert.match(
			said,
			/^Not sure which one: 1\) Chocolat noir 50 % de cacao environ, tablette \(521 kcal per 100 g\) 2\) Chocolat noir 70 % de cacao environ/,
		);
		assert.doesNotMatch(said, /fourré|aux fruits|menthe/);
	} finally {
		await c.close();
	}
});

test("'skyr' of Siggi after create_food is logged without a question", async () => {
	const c = await as("siggi");
	try {
		const made = await c.call("create_food", {
			name: "Skyr nature",
			brand: "Siggi's",
			kcal: 63,
			protein: 11,
			carbs: 4,
			fat: 0.2,
			portion_size: 140,
			portion_label: "1 pot",
		});
		assert.equal(made.error, false, made.out[0]);
		const r = await c.log({
			query: "skyr",
			brand: "Siggi",
			quantity: 1,
			unit: "pot",
		});
		assert.equal(c.json(r).status, "logged", r.out[0]);
		assert.match(
			sp(r.out[0] ?? ""),
			/^Logged 1 pot \(140 g\) Skyr nature at snack: 88 kcal/,
		);
	} finally {
		await c.close();
	}
});

test("'70 g de riz basmati', weighing raw: the raw rice, said, with its undo", async () => {
	const c = await as("rice");
	try {
		const r = await c.log(
			{ query: "riz basmati", quantity: 70, unit: "g" },
			"lunch",
		);
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		const said = sp(r.out[0] ?? "");
		assert.match(
			said,
			/^Logged 70 g Riz thaï ou basmati, cru \(dry\) at lunch/,
		);
		assert.match(said, /if it was cooked, undo and log Riz basmati, cuit/);
		assert.equal(j.undo[0].entry_id, j.logged[0].id);
		assert.equal(
			j.recognised[0].chosen_by_state.other_states[0].state,
			"cooked",
		);
	} finally {
		await c.close();
	}
});

test("'filet de poulet' logs their chicken by voice; 'coca' is Ciqual's sugared cola", async () => {
	const c = await as("voice");
	try {
		const r = await c.log({
			query: "filet de poulet",
			quantity: 180,
			unit: "g",
		});
		assert.match(r.out[0] ?? "", /^Logged 180 g/, r.out[0]);
		assert.match(JSON.stringify(c.json(r)), /ciqual:36017/);
		const cola = await c.log({ query: "coca", quantity: 330, unit: "ml" });
		assert.match(JSON.stringify(c.json(cola)), /ciqual:18018/, cola.out[0]);
		const zero = await c.log({ query: "coca zero", quantity: 330, unit: "ml" });
		assert.doesNotMatch(
			JSON.stringify(c.json(zero)),
			/ciqual:18018/,
			zero.out[0],
		);
	} finally {
		await c.close();
	}
});

test("'un yaourt' in pots: the usual 125 g pot as an estimate, the app's unit said for a glass", async () => {
	const c = await as("pot");
	try {
		// no pot of theirs: the usual pot of plain yoghurt, said as an estimate
		const first = await c.log({ food_id: YOGHURT, quantity: 1, unit: "pot" });
		assert.equal(c.json(first).status, "logged", first.out[0]);
		assert.match(
			sp(first.out[0] ?? ""),
			/^Logged 125 g Yaourt ou lait fermenté, nature at snack: .*Note: estimate \(1 pot counted as 125 g\)\./,
		);
		const two = await c.log({ food_id: YOGHURT, quantity: 2, unit: "pots" });
		assert.equal(c.json(two).logged[0].quantity, 250);
		// "un verre de lait": their milk has a bowl, no glass; Ciqual weighs it per 100 g, so 250 ml was 250 g
		const milk = await c.log({
			query: "lait demi-écrémé",
			quantity: 250,
			unit: "ml",
		});
		assert.equal(c.json(milk).status, "logged", milk.out[0]);
		const glass = await c.log({
			food_id: c.json(milk).recognised[0].food_id,
			quantity: 1,
			unit: "verre",
		});
		assert.match(
			sp(glass.out[0] ?? ""),
			/^How many grams per glass of Lait demi-écrémé\? A glass is usually 200 ml \(about 200 g, \d+ kcal\)\. Last time 250 g\..*Its portions: 1 bowl \(250 g\).*"You can save 1 glass = 250 g in the app/,
			glass.out[0],
		);
	} finally {
		await c.close();
	}
});

test("'1 steak' of their own minced beef asks the grams; '1 steak haché' alone is still their portion", async () => {
	const c = await as("steak");
	try {
		const r = await c.log(
			{ query: "steak haché 10%", quantity: 1, unit: "steak" },
			"dinner",
		);
		assert.equal(r.error, true, r.out[0]);
		assert.match(
			sp(r.out[0] ?? ""),
			/^How many grams per steak of Boeuf haché 10 % MG\? Ask them, then call again in g\. Its portions: 1 portion \(125 g\)/,
		);
		assert.doesNotMatch(r.out[0] ?? "", /Logged/);
		// no unit: a small number counts their default portion (the bare count rule)
		const bare = await c.log({ query: "steak haché", quantity: 1 }, "dinner");
		assert.match(sp(bare.out[0] ?? ""), /^Logged 1 portion \(125 g\) /);
		// grams, as they answer
		const g = await c.log(
			{ query: "steak haché 10%", quantity: 125, unit: "g" },
			"dinner",
		);
		assert.match(sp(g.out[0] ?? ""), /^Logged 125 g /);
	} finally {
		await c.close();
	}
});

test("'yaourt nature' logs the plain yoghurt; a list still comes in search_foods order", async () => {
	const c = await as("order");
	try {
		// Ciqual's averages ("nature ou aux fruits", "sans précision ...") come after the plain one
		const l = await c.log({ query: "yaourt nature", quantity: 125, unit: "g" });
		assert.equal(c.json(l).status, "logged", l.out[0]);
		assert.equal(c.json(l).logged[0].food_id, YOGHURT, l.out[0]);
		// a list to choose from keeps search_foods order
		const s = await c.call("search_foods", {
			query: "yaourt grecque",
			limit: 25,
		});
		const order = c.json(s).foods.map((f: { food_id: string }) => f.food_id);
		const g = await c.log({
			query: "yaourt grecque",
			quantity: 125,
			unit: "g",
		});
		if (c.json(g).status === "needs_choice") {
			const ids = c
				.json(g)
				.choices[0].candidates.map((x: { food_id: string }) => x.food_id);
			const places = ids.map((id: string) => order.indexOf(id));
			assert.ok(
				places.every((p: number) => p >= 0),
				`${ids} in ${order}`,
			);
		}
	} finally {
		await c.close();
	}
});

test("'0.5 l de lait' and '1 litre de lait' log 500 and 1,000 ml, not their bowl", async () => {
	const c = await as("litre");
	try {
		const half = await c.log({ query: "lait", quantity: 0.5, unit: "l" });
		assert.equal(half.j.status, "logged", half.said);
		assert.match(
			half.said,
			/^Logged 500 g Lait demi-écrémé at snack: 238 kcal/,
		);
		const one = await c.log({ query: "lait", quantity: 1, unit: "litre" });
		assert.match(
			one.said,
			/^Logged 1,000 g Lait demi-écrémé at snack: 475 kcal/,
		);
		const big = await c.log({ query: "lait", quantity: 1, unit: "L" });
		assert.equal(big.j.logged[0].quantity, 1000);
		assert.equal(big.j.logged[0].serving, null);
	} finally {
		await c.close();
	}
});

test("'5 g de sucre' is sugar, and the app search no longer lists their muesli for 'sucre'", async () => {
	const c = await as("sucre");
	try {
		const sugar = await c.log({ query: "sucre", quantity: 5, unit: "g" });
		assert.equal(sugar.j.status, "logged", sugar.said);
		assert.match(sugar.said, /^Logged 5 g Sucre blanc /);
		const hits = await c.svc.search({
			query: "sucre",
			remote: false,
			weighMode: "raw",
		} as never);
		assert.ok(
			!hits.some((h) => /muesli/i.test(h.name)),
			JSON.stringify(hits.map((h) => [h.name, h.origin, h.aka, h.ownWords])),
		);
		// their muesli by its own name still logs
		const m = await c.log({ query: "muesli", quantity: 40, unit: "g" });
		assert.match(
			m.said,
			/^Logged 40 g Muesli pomme noisette sans sucre ajouté/,
		);
		// "raisin" is the fruit, not their muesli
		const r = await c.log({ query: "raisin", quantity: 40, unit: "g" });
		assert.doesNotMatch(r.said, /Muesli/);
	} finally {
		await c.close();
	}
});

test("same numbers log the plainest and say what else was close", async () => {
	const c = await as("close");
	try {
		const juice = await c.log({
			query: "jus d'orange",
			quantity: 200,
			unit: "ml",
		});
		assert.match(
			juice.said,
			/^Logged 200 g Jus d'orange, frais .*also close: Jus d'orange, pur jus/,
		);
		assert.equal(
			juice.j.recognised[0].chosen_as_plainest.also_close[0].food_id,
			"ciqual:2070",
		);
		const beans = await c.log({
			query: "haricots verts surgelés",
			quantity: 150,
			unit: "g",
		});
		assert.match(
			beans.said,
			/^Logged 150 g Haricot vert, surgelé, cru .*also close: Haricot vert, surgelé, cuit/,
		);
		const potato = await c.log({
			query: "patate douce",
			quantity: 150,
			unit: "g",
		});
		assert.match(potato.said, /^Logged 150 g Patate douce, crue /);
		// different numbers (50 and 73 kcal); the plain one leads by its "nature" and the
		// average's unsaid "aux fruits": logged
		const yoghurt = await c.log({
			query: "yaourt nature",
			quantity: 125,
			unit: "g",
		});
		assert.equal(yoghurt.j.status, "logged", yoghurt.said);
		assert.match(
			yoghurt.said,
			/^Logged 125 g Yaourt ou lait fermenté, nature /,
		);
	} finally {
		await c.close();
	}
});

test("spoons with no spoon portion are 5 and 15 ml estimates", async () => {
	const c = await as("spoon");
	try {
		const honey = await c.log({
			query: "miel",
			quantity: 3,
			unit: "c. à café",
		});
		assert.match(
			honey.said,
			/^Logged 21 g Miel at snack: 70 kcal.*Note: estimate \(1 tsp counted as 5 ml\): 3 tsp = 21 g \(1.4 g per ml\)\./,
		);
		const cream = await c.log({
			query: "crème",
			quantity: 2,
			unit: "c. à soupe",
		});
		assert.match(
			cream.said,
			/^Logged 30 g Crème légère 15 % épaisse .*estimate \(1 tbsp counted as 15 ml\)/,
		);
		const sauce = await c.log({
			query: "sauce burger",
			quantity: 1,
			unit: "c. à soupe",
		});
		assert.match(
			sauce.said,
			/^Logged 15 g Sauce burger, préemballée at snack: 64 kcal/,
		);
	} finally {
		await c.close();
	}
});

test("'lait sans lactose 200 ml' logs Ciqual's milk with less lactose, said by its name", async () => {
	const c = await as("lactose");
	try {
		const milk = await c.log({
			query: "lait sans lactose",
			quantity: 200,
			unit: "ml",
		});
		assert.equal(milk.j.status, "logged", milk.said);
		assert.match(
			milk.said,
			/^Logged 200 g Lait demi-écrémé, UHT, à teneur réduite en lactose at snack/,
		);
		const r = await c.call("search_foods", { query: "lait sans lactose" });
		assert.match(sp(r.out[0] ?? ""), /teneur réduite en lactose/);
	} finally {
		await c.close();
	}
});

test("café sans sucre, thé sans sucre, riz cuit: the plainest, no question", async () => {
	const c = await as("plain");
	try {
		const coffee = await c.log({
			query: "café sans sucre",
			quantity: 200,
			unit: "ml",
		});
		assert.equal(coffee.j.status, "logged", coffee.said);
		assert.match(
			coffee.said,
			/^Logged 200 g Café, non instantané, sans sucres ajoutés, prêt à boire at snack/,
		);
		const tea = await c.log({
			query: "thé sans sucre",
			quantity: 250,
			unit: "ml",
		});
		assert.equal(tea.j.status, "logged", tea.said);
		assert.match(
			tea.said,
			/^Logged 250 g Thé infusé, sans sucres ajoutés at snack/,
		);
		assert.doesNotMatch(tea.said, /aromatisée/);
		const rice = await c.log({ query: "riz cuit", quantity: 150, unit: "g" });
		assert.equal(rice.j.status, "logged", rice.said);
		assert.match(
			rice.said,
			/^Logged 150 g Riz blanc, cuit, sans sel ajouté at snack: 233 kcal/,
		);
		assert.match(rice.said, /also close: Riz blanc étuvé/);
	} finally {
		await c.close();
	}
});

test("une pomme, un yaourt nature, un quart de baguette: usual portions; their banana stays 110 g", async () => {
	const c = await as("portions");
	try {
		const apple = await c.log({ query: "pomme", quantity: 1 });
		assert.equal(apple.j.status, "logged", apple.said);
		assert.match(
			apple.said,
			/^Logged 150 g Pomme, .*Note: estimate \(1 apple counted as 150 g\)\./,
		);
		// "un yaourt nature": the plain one, 1 is its pot
		const yoghurt = await c.log({ query: "yaourt nature", quantity: 1 });
		assert.equal(yoghurt.j.status, "logged", yoghurt.said);
		assert.match(yoghurt.said, /estimate \(1 pot counted as 125 g\)/);
		const pot = await c.log({ food_id: "ciqual:19593", quantity: 1 });
		assert.match(
			pot.said,
			/^Logged 125 g Yaourt ou lait fermenté, nature .*estimate \(1 pot counted as 125 g\)/,
		);
		const quarter = await c.log({ query: "baguette", quantity: 0.25 });
		assert.equal(quarter.j.status, "logged", quarter.said);
		assert.match(
			quarter.said,
			/^Logged 62.5 g Pain blanc \(par ex\. : baguette, boule…\) at snack: 179 kcal.*Note: estimate \(1 baguette counted as 250 g\): 0.25 × 250 g = 62.5 g\./,
		);
		const banana = await c.log({ query: "banane", quantity: 1 });
		assert.match(banana.said, /^Logged 1 banana \(110 g\) /);
	} finally {
		await c.close();
	}
});

test("'yaourt' is the plain one, '1 yaourt' its 125 g pot", async () => {
	const c = await as("yoghurt");
	try {
		const g = await c.log({ query: "yaourt", quantity: 125, unit: "g" });
		assert.equal(g.j.status, "logged", g.said);
		assert.match(
			g.said,
			/^Logged 125 g Yaourt ou lait fermenté, nature at snack: 63 kcal/,
		);
		for (const item of [
			{ query: "yaourt", quantity: 1 },
			{ query: "yaourt", quantity: 1, unit: "yaourt" },
		]) {
			const one = await c.log(item);
			assert.equal(one.j.status, "logged", one.said);
			assert.equal(one.j.logged[0].food_id, "ciqual:19593");
			assert.equal(one.j.logged[0].quantity, 125);
			assert.match(one.said, /estimate \(1 pot counted as 125 g\)/);
		}
	} finally {
		await c.close();
	}
});

test("'140 g de frites' is their Findus, '70 g de pâtes' their Lustucru", async () => {
	const c = await as("own-names");
	try {
		const fries = await c.log({ query: "frites", quantity: 140, unit: "g" });
		assert.equal(fries.j.status, "logged", fries.said);
		assert.equal(fries.j.logged[0].name, "Frites au four");
		assert.match(fries.said, /^Logged 140 g Frites au four, frozen /);
		const pasta = await c.log({ query: "pâtes", quantity: 70, unit: "g" });
		assert.equal(pasta.j.status, "logged", pasta.said);
		assert.equal(pasta.j.logged[0].name, "Pâtes coquillettes");
		// the generic is one word away
		const generic = await c.log({
			query: "pâtes sèches standard",
			quantity: 70,
			unit: "g",
		});
		assert.match(generic.said, /Pâtes sèches, standard, crues/);
	} finally {
		await c.close();
	}
});

test("a list of fries reads each one differently with its kcal; a lone product is 'a packaged product'", async () => {
	const c = await as("choices");
	try {
		const fries = await c.log({
			query: "frites préfrites",
			quantity: 140,
			unit: "g",
		});
		assert.equal(fries.j.status, "needs_choice", fries.said);
		const said = fries.said.match(/\d\) [^)]*\)/g) ?? [];
		assert.ok(said.length >= 2, fries.said);
		assert.equal(new Set(said).size, said.length, fries.said);
		assert.ok(
			said.every((x) => / kcal per 100 g\)$/.test(x)),
			fries.said,
		);
		const lone = await c.log({ query: "haribo", quantity: 1, unit: "bag" });
		assert.match(
			lone.said,
			/^Did you mean a packaged product, \d+ kcal per 100 g\?/,
		);
		assert.doesNotMatch(lone.said, /Open Food Facts/);
	} finally {
		await c.close();
	}
});

test("un café, une canette et un verre de coca zéro at once; a glass of juice offered 200 ml", async () => {
	const c = await as("drinks");
	try {
		const coffee = await c.log({ query: "café", quantity: 1, unit: "café" });
		assert.equal(coffee.j.status, "logged", coffee.said);
		assert.match(coffee.said, /estimate \(1 cup counted as 150 ml\)/);
		const cup = await c.log({ query: "café", quantity: 1, unit: "tasse" });
		assert.equal(cup.j.logged?.[0]?.quantity, 150, cup.said);
		const can = await c.log({
			query: "coca zéro",
			quantity: 1,
			unit: "canette",
		});
		assert.equal(can.j.logged?.[0]?.quantity, 330, can.said);
		assert.match(
			can.said,
			/Cola, sans sucres ajoutés, avec édulcorants.*estimate \(1 can counted as 330 ml\)/,
		);
		const glass = await c.log({
			query: "coca zéro",
			quantity: 1,
			unit: "verre",
		});
		assert.equal(glass.j.logged?.[0]?.quantity, 200, glass.said);
		const juice = await c.log({
			query: "jus d'orange",
			quantity: 1,
			unit: "verre",
		});
		assert.equal(juice.error, true, juice.said);
		assert.match(
			juice.said,
			/^How many grams per glass of Jus d'orange, frais\? A glass is usually 200 ml \(about 200 g, 90 kcal\)\./,
		);
	} finally {
		await c.close();
	}
});

test("une boîte de thon is the canned tuna; 200 g de pommes de terre the raw one", async () => {
	const c = await as("states");
	try {
		const tuna = await c.log({ query: "thon", quantity: 1, unit: "boîte" });
		assert.equal(tuna.error, true, tuna.said);
		assert.match(
			tuna.said,
			/^How many grams per tin of Thon, au naturel, appertisé, égoutté\?/,
		);
		const inQuery = await c.log({
			query: "thon en boîte",
			quantity: 100,
			unit: "g",
		});
		assert.equal(inQuery.j.status, "logged", inQuery.said);
		assert.equal(inQuery.j.logged[0].food_id, "ciqual:26039");
		// only canned foods were candidates; the name says its state, never twice
		assert.match(
			inQuery.said,
			/^Logged 100 g Thon, au naturel, appertisé, égoutté at snack/,
		);
		const potato = await c.log({
			query: "pommes de terre",
			quantity: 200,
			unit: "g",
		});
		assert.equal(potato.j.status, "logged", potato.said);
		assert.match(
			potato.said,
			/^Logged 200 g Pomme de terre, sans peau, crue \(raw\)/,
		);
		assert.match(potato.said, /if it was cooked, undo and log/);
	} finally {
		await c.close();
	}
});
