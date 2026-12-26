import assert from "node:assert/strict";
import { test } from "node:test";

import { bookFor } from "../recipes/book";
import { CIQUAL } from "../sources/ciqual";
import { neverIn, neverUnknown } from "./never";

const left = (never: string[], language: "fr" | "en" = "en") =>
	bookFor(language).filter(
		(r) =>
			neverIn(never, [
				r.name,
				...r.ingredients.map((i) => i.label ?? ""),
				...r.extras,
			]) === null,
	);
const NAMES = CIQUAL.foods.flatMap((f) => [f.name, f.nameEn ?? ""]);
const unknown = (...said: string[]) => neverUnknown(said, NAMES);
/** the first of these names that the words leave out, or null */
const out = (said: string, ...names: string[]) =>
	names.find((n) => neverIn([said], [n]) !== null) ?? null;

test("a family is read in either language, in the names of either", () => {
	assert.equal(neverIn(["fish"], ["Cabillaud, cru"]), "fish");
	assert.equal(neverIn(["Poisson"], ["Tuna, canned in brine"]), "Poisson");
	assert.equal(neverIn(["pork"], ["Cooked ham, from turkey"]), null);
	assert.equal(neverIn(["pork"], ["Jambon cuit"]), "pork");
	assert.equal(neverIn(["eggs"], ["Oeufs brouillés"]), "eggs");
	assert.equal(neverIn(["nuts"], ["Nutmeg", "Coconut milk"]), null);
	assert.equal(neverIn([], ["Beef"]), null);
	assert.equal(neverIn(["  "], ["Beef"]), null);
});

test("the everyday families, as people say them in English and in French", () => {
	const MEAT = ["Rumsteck", "Minced beef", "Agneau, gigot", "Pork chop"];
	const FISH = ["Hake fillets", "Anchois à l'huile", "Smoked salmon"];
	const SHELLFISH = ["Raw prawns", "Moules marinières", "Calamars"];
	const DAIRY = ["Kéfir de lait", "Light cream", "Ricotta", "Beurre doux"];
	const EGG = ["Œufs", "Omelette nature"];
	const all: [string[], string[], string[]][] = [
		[["red meat", "viande rouge", "Red meats"], MEAT, ["Chicken", "Dinde"]],
		[
			["meat", "la viande", "no meat"],
			[...MEAT, "Duck"],
			["Hake", "Eggs"],
		],
		[["poultry", "volaille"], ["Chicken breast", "Dinde"], ["Beef"]],
		[["fish", "du poisson"], FISH, ["Raw prawns", "Shellfish"]],
		[["seafood"], [...FISH, ...SHELLFISH], ["Beef"]],
		[["shellfish", "les fruits de mer", "crustacés"], SHELLFISH, FISH],
		[
			["dairy", "dairy products", "produits laitiers", "lactose", "laitages"],
			DAIRY,
			["Coconut milk", "Lait de coco", "Peanut butter", "Haricot beurre, cru"],
		],
		[
			["vegetarian", "végétarien", "I'm vegetarian"],
			[...MEAT, ...FISH, ...SHELLFISH],
			[...DAIRY, ...EGG],
		],
		[
			["vegan", "végane", "animal products", "produits d'origine animale"],
			[...MEAT, ...FISH, ...SHELLFISH, ...DAIRY, ...EGG, "Miel"],
			["Tofu", "Chickpeas"],
		],
		[["pescatarian"], MEAT, FISH],
		[
			["nuts", "fruits à coque", "tree nuts"],
			["Hazelnuts", "Noix, cerneau", "Amande"],
			["Noix de coco", "Noix de muscade", "Coquille Saint-Jacques, noix, crue"],
		],
		[["peanuts", "cacahuètes"], ["Peanut butter"], ["Hazelnuts"]],
		[
			["gluten", "wheat", "sans gluten", "gluten-free"],
			["Pitta breads", "Boulgour", "Pâtes", "Egg noodles", "Soy sauce"],
			["Rice vermicelli", "Farine de riz", "Quinoa"],
		],
		[["eggs", "les œufs"], EGG, ["Eggplant"]],
		[
			["alcohol", "alcool"],
			["Red wine", "Bière"],
			["Vinegar", "Vinaigre"],
		],
		[
			["pork", "porc"],
			["Bacon", "Lardons"],
			["Turkey ham", "Bacon de dinde"],
		],
	];
	for (const [says, has, hasNot] of all)
		for (const said of says) {
			for (const n of has) assert.equal(out(said, n), n, `${said}: ${n}`);
			assert.equal(out(said, ...hasNot), null, said);
			assert.deepEqual(unknown(said), [], said);
		}
});

test("two names of one food, plurals, several things in one answer", () => {
	const same: [string, string, string][] = [
		["cilantro", "Coriandre", "Parsley"],
		["bell peppers", "Peppers", "Pepper"],
		["peppers", "Poivrons", "Poivre"],
		["aubergine", "Eggplant, raw", "Egg"],
		["zucchini", "Courgettes", "Cucumber"],
		["tomatoes", "Tomate, crue", "Potatoes"],
		["potatoes", "Pommes de terre", "Sweet potatoes"],
		["apples", "Pomme", "Pommes de terre"],
		["berries", "Berry", "Beer"],
		["strawberries", "Fraise, crue", "Raspberries"],
		["olives", "Black olives", "Olive oil"],
		["poireaux", "Leeks", "Poire"],
		["champignons", "Button mushrooms", "Chickpeas"],
		["peas", "Petits pois", "Chickpeas"],
		["thé vert", "Thé vert infusé", "Haricots verts"],
	];
	for (const [said, name, other] of same) {
		assert.equal(out(said, name), name, said);
		assert.equal(out(said, other), null, `${said}: ${other}`);
	}
	for (const said of [
		"dairy and red meat",
		"laitages et viande rouge",
		"dairy, red meat",
		"no dairy; no beef.",
		"I don't eat dairy or lamb and beef",
	]) {
		assert.ok(neverIn([said], ["Light cream"]), said);
		assert.ok(neverIn([said], ["Bœuf haché"]), said);
		assert.equal(neverIn([said], ["Chicken breast"]), null, said);
		assert.deepEqual(unknown(said), [], said);
	}
});

test("any other word is looked for as it is said, whole words only", () => {
	assert.equal(neverIn(["Mushrooms"], ["Button mushrooms"]), "Mushrooms");
	assert.equal(neverIn(["coriandre"], ["Coriandre fraîche"]), "coriandre");
	assert.equal(neverIn(["rice"], ["Licorice"]), null);
	assert.equal(neverIn(["laurier"], ["Laurier"]), "laurier");
});

test("a word that matches nothing is given back, never taken for understood", () => {
	assert.deepEqual(unknown("pork, zorglub and eggs"), ["zorglub"]);
	assert.deepEqual(unknown("Schweinefleisch"), ["Schweinefleisch"]);
	assert.deepEqual(unknown("brocolli"), ["brocolli"]);
	// half understood would be worse than said
	assert.deepEqual(unknown("meat except chicken"), ["meat except chicken"]);
	assert.equal(neverIn(["meat except chicken"], ["Beef"]), null);
	// a food of the table that no dish has: there is nothing to say
	assert.deepEqual(unknown("rhubarb", "rhubarbe", "chicken liver"), []);
});

test("the book shrinks to what they eat, the same way in both languages", () => {
	assert.equal(left(["pork", "alcohol"]).length, bookFor("en").length);
	for (const never of [
		["meat"],
		["red meat"],
		["fish"],
		["seafood"],
		["shellfish"],
		["dairy"],
		["eggs"],
		["gluten"],
		["nuts"],
		["bell pepper"],
		["vegetarian"],
	]) {
		const en = left(never).map((r) => r.id);
		assert.deepEqual(
			en,
			left(never, "fr").map((r) => r.id),
			never.join(),
		);
		assert.ok(en.length > 0 && en.length < bookFor("en").length, never.join());
	}
	const vegetarian = left(["vegetarian"]);
	assert.deepEqual(
		vegetarian.map((r) => r.id),
		bookFor("en")
			.filter((r) => r.tags.includes("vegetarian"))
			.map((r) => r.id),
	);
	assert.equal(
		left(["red meat"]).some((r) => r.protein === "beef"),
		false,
	);
});
