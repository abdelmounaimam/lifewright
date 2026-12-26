import assert from "node:assert/strict";
import { describe, it, test } from "node:test";

import type { FoodState } from "./contract";
import { CIQUAL, CIQUAL_VOCABULARY } from "./sources/ciqual";
import {
	isNegation,
	isStateWord,
	isWeighedFat,
	negatedWords,
	normalise,
	PLAIN_BONUS,
	parentheticalWords,
	plainBonus,
	queryKey,
	queryTokens,
	rankMatches,
	scoreMatch,
	searchText,
	singular,
	stateBonus,
	stateRank,
	WEAK_MATCH,
} from "./text";

describe("normalise and searchText", () => {
	it("lowercase, no accents, punctuation to spaces, collapsed", () => {
		assert.equal(
			normalise("Crème légère 15 %, Président"),
			"creme legere 15 president",
		);
		assert.equal(
			normalise("  Huile d'olive   vierge-extra "),
			"huile d olive vierge extra",
		);
		assert.equal(normalise("Bœuf haché 10%"), "boeuf hache 10");
		assert.equal(normalise("Lait demi-écrémé 1,5 %"), "lait demi ecreme 1 5");
		assert.equal(normalise("ÉPEAUTRE Ça"), "epeautre ca");
		assert.equal(normalise(""), "");
	});
	it("name then brand", () => {
		assert.equal(searchText("Penne", "Barilla"), "penne barilla");
		assert.equal(searchText("Banane, pulpe, crue", null), "banane pulpe crue");
		assert.equal(searchText("Muesli", undefined), "muesli");
	});
});

describe("query tokens and cache key", () => {
	it("deduplicated, in order", () => {
		assert.deepEqual(queryTokens("Poulet  poulet, BLANC"), ["poulet", "blanc"]);
		assert.deepEqual(queryTokens("  "), []);
	});
	it("same key for spelling variants", () => {
		assert.equal(queryKey("Crème légère"), queryKey("creme  LEGERE "));
		assert.equal(queryKey("Crème légère"), "creme legere");
		assert.notEqual(queryKey("creme legere"), queryKey("legere creme"));
	});
});

describe("plurals (D7)", () => {
	it("a final s or x is dropped from words of 5 letters or more", () => {
		assert.deepEqual(queryTokens("Oeufs"), ["oeuf"]);
		assert.deepEqual(queryTokens("frites"), ["frite"]);
		// "de" is a linking word: never required
		assert.deepEqual(queryTokens("choux de Bruxelles"), ["chou", "bruxelle"]);
		assert.deepEqual(queryTokens("filet de poulet"), ["filet", "poulet"]);
		// only linking words: kept, so the query is not empty
		assert.deepEqual(queryTokens("de"), ["de"]);
		assert.deepEqual(queryTokens("oeuf oeufs"), ["oeuf"]);
	});
	it("short and invariable words, digits and double s are kept", () => {
		for (const w of ["noix", "pois", "gras", "riz", "jus", "frais", "pates"])
			assert.equal(singular(w), w);
		assert.equal(singular("radis"), "radis");
		assert.equal(singular("1000s"), "1000s");
		assert.equal(singular("cross"), "cross");
	});
	it("oeufs finds Oeuf cru, frites still finds frites, whole match on the plural", () => {
		const items = [
			{ text: searchText("Oeuf, cru"), state: "raw" as FoodState },
			{ text: searchText("Oeufs brouillés"), state: "cooked" as FoodState },
			{ text: searchText("Pommes frites, surgelées"), state: null },
		];
		assert.deepEqual(
			rankMatches("oeufs", items).map((i) => i.text),
			["oeuf cru", "oeufs brouilles"],
		);
		assert.deepEqual(
			rankMatches("frites", items).map((i) => i.text),
			["pommes frites surgelees"],
		);
		const tokens = queryTokens("oeufs");
		assert.equal(
			scoreMatch(tokens, "oeufs brouilles"),
			scoreMatch(tokens, "oeuf cru"),
		);
	});
	it("the remote cache key keeps the words as typed", () => {
		assert.equal(queryKey("Oeufs frais"), "oeufs frais");
	});
});

describe("scoreMatch", () => {
	const rank = (query: string, texts: string[]) => {
		const tokens = queryTokens(query);
		return texts
			.map((t) => ({ t, s: scoreMatch(tokens, searchText(t)) }))
			.filter((x): x is { t: string; s: number } => x.s !== null)
			.sort((a, b) => b.s - a.s)
			.map((x) => x.t);
	};

	it("every token must prefix match a word", () => {
		assert.equal(
			scoreMatch(["pou", "bla"], "blanc de poulet"),
			scoreMatch(["pou", "bla"], "blanc de poulet"),
		);
		assert.notEqual(scoreMatch(["pou", "bla"], "blanc de poulet"), null);
		assert.equal(scoreMatch(["oulet"], "blanc de poulet"), null);
		assert.equal(scoreMatch(["poulet", "riz"], "blanc de poulet"), null);
		assert.equal(scoreMatch([], "anything"), 0);
	});

	it("exact and early words first", () => {
		assert.deepEqual(
			rank("poulet", [
				"Pâtes au poulet",
				"Poulet, filet, cru",
				"Poulette rôtie",
			]),
			[
				"Poulet, filet, cru",
				"Pâtes au poulet", // a whole word beats a prefix
				"Poulette rôtie",
			],
		);
		assert.deepEqual(rank("poul", ["Pâtes au poulet", "Poulette rôtie"]), [
			"Poulette rôtie", // both prefixes: the earlier word wins
			"Pâtes au poulet",
		]);
		assert.deepEqual(
			rank("banane", ["Yaourt à la banane", "Banane, pulpe, crue", "Chips"]),
			["Banane, pulpe, crue", "Yaourt à la banane"],
		);
	});

	it("accents in the query do not matter", () => {
		assert.deepEqual(
			rank("creme legere", ["Crème épaisse légère 15 %", "Crème fraîche"]),
			["Crème épaisse légère 15 %"],
		);
		assert.deepEqual(rank("crème", ["Creme dessert"]), ["Creme dessert"]);
	});
});

describe("words inside parentheses are weak", () => {
	const pain = "Pain blanc (par ex. : baguette, boule…)";
	const sandwich = "Sandwich baguette (aliment moyen)";

	it("parentheticalWords: only the words that appear nowhere else in the name", () => {
		assert.deepEqual([...parentheticalWords(pain)].sort(), [
			"baguette",
			"boule",
			"ex",
			"par",
		]);
		assert.deepEqual([...parentheticalWords(sandwich)].sort(), [
			"aliment",
			"moyen",
		]);
		assert.deepEqual([...parentheticalWords("Riz blanc, cru")], []);
		// a word both inside and outside is not weak; an unclosed parenthesis runs to the end
		assert.deepEqual(
			[...parentheticalWords("Pain (pain de mie")],
			["de", "mie"],
		);
	});

	it("a token found only inside parentheses scores WEAK_MATCH, below any real match", () => {
		const tokens = queryTokens("baguette");
		assert.equal(scoreMatch(tokens, searchText(pain), pain), WEAK_MATCH);
		// without the name (old callers), unchanged
		assert.ok((scoreMatch(tokens, searchText(pain)) ?? 0) > 2);
		assert.equal(
			scoreMatch(queryTokens("moyen"), searchText(sandwich), sandwich),
			WEAK_MATCH,
		);
		// a word outside the parentheses keeps its full score
		assert.ok((scoreMatch(tokens, searchText(sandwich), sandwich) ?? 0) > 2);
		assert.ok(
			(scoreMatch(queryTokens("pain"), searchText(pain), pain) ?? 0) > 3,
		);
		// the brand is never weak
		const branded = searchText("Biscottes (au blé complet)", "Heudebert");
		assert.ok(
			(scoreMatch(
				queryTokens("heudebert"),
				branded,
				"Biscottes (au blé complet)",
			) ?? 0) > 2,
		);
	});

	it("rankMatches: a food named by the word leads, the parenthesised one trails", () => {
		const items = [pain, sandwich, "Boule de campagne"].map((name) => ({
			name,
			text: searchText(name),
			state: null,
		}));
		assert.deepEqual(
			rankMatches("boule", items).map((i) => i.name),
			["Boule de campagne", pain],
		);
		assert.deepEqual(
			rankMatches("baguette", items).map((i) => i.name),
			[sandwich, pain],
		);
		// "sandwich" is the head (2 + 1 + 0,5), "moyen" only adds WEAK_MATCH
		assert.equal(
			scoreMatch(queryTokens("sandwich moyen"), searchText(sandwich), sandwich),
			3.5 + WEAK_MATCH,
		);
	});
});

describe("rankMatches", () => {
	const item = (name: string, state: FoodState = null) => ({
		name,
		text: searchText(name),
		state,
	});
	const names = (xs: { name: string }[]) => xs.map((x) => x.name);
	const riz = [
		item("Riz blanc, cuit, sans sel ajouté", "cooked"),
		item("Riz blanc, cru", "raw"),
		item("Galette de riz soufflé"),
	];

	it("weighing raw: raw, dry, frozen, drained before cooked at equal relevance", () => {
		assert.deepEqual(names(rankMatches("riz blanc", riz, "raw")), [
			"Riz blanc, cru",
			"Riz blanc, cuit, sans sel ajouté",
		]);
		const poulet = [
			item("Poulet, filet sans peau grillé", "cooked"),
			item("Poulet, filet sans peau cru, préemballé", "raw"),
		];
		assert.deepEqual(names(rankMatches("poulet filet", poulet, "raw")), [
			"Poulet, filet sans peau cru, préemballé",
			"Poulet, filet sans peau grillé",
		]);
		const pates = [
			item("Pâtes sèches, cuites", "cooked"),
			item("Pâtes sèches, crues", "dry"),
			item("Pâtes fraîches"),
		];
		assert.deepEqual(names(rankMatches("pates", pates, "raw")), [
			"Pâtes sèches, crues",
			"Pâtes fraîches",
			"Pâtes sèches, cuites",
		]);
	});

	it("weighing cooked puts cooked first", () => {
		assert.deepEqual(names(rankMatches("riz blanc", riz, "cooked")), [
			"Riz blanc, cuit, sans sel ajouté",
			"Riz blanc, cru",
		]);
	});

	it("relevance first, then state, then fewer words, then the given order", () => {
		assert.deepEqual(names(rankMatches("riz", riz, "raw")), [
			"Riz blanc, cru",
			"Riz blanc, cuit, sans sel ajouté",
			"Galette de riz soufflé",
		]);
		const penne = [item("Penne Barilla bio complètes"), item("Penne Barilla")];
		assert.deepEqual(names(rankMatches("penne", penne)), [
			"Penne Barilla",
			"Penne Barilla bio complètes",
		]);
		const twins = [item("Banane"), item("Banane")];
		assert.deepEqual(rankMatches("ban", twins), twins);
		assert.deepEqual(rankMatches("kiwi", riz), []);
	});

	it("stateRank: raw, dry, then frozen, then drained and unknown, then cooked", () => {
		const all: FoodState[] = [
			"raw",
			"dry",
			"frozen",
			"drained",
			null,
			"cooked",
		];
		assert.deepEqual(
			all.map((s) => stateRank(s, "raw")),
			[0, 0, 1, 2, 2, 3],
		);
		assert.deepEqual(
			all.map((s) => stateRank(s, "cooked")),
			[3, 3, 2, 1, 2, 0],
		);
		assert.deepEqual(
			all.map((s) => stateBonus(s, "raw")),
			[0.25, 0.25, 0.125, 0, 0, -0.25],
		);
	});

	it("saumon: farmed raw before canned drained when weighing raw", () => {
		const saumon = [
			item("Saumon, appertisé, égoutté", "drained"),
			item("Saumon, élevage, cru", "raw"),
			item("Saumon, cuit à la vapeur", "cooked"),
		];
		assert.deepEqual(names(rankMatches("saumon", saumon, "raw")), [
			"Saumon, élevage, cru",
			"Saumon, appertisé, égoutté",
			"Saumon, cuit à la vapeur",
		]);
		assert.deepEqual(names(rankMatches("saumon", saumon, "cooked")), [
			"Saumon, cuit à la vapeur",
			"Saumon, appertisé, égoutté",
			"Saumon, élevage, cru",
		]);
	});
});

describe("vocabulary: common completions of a prefix", () => {
	const ciqual = CIQUAL.foods.map((r) => ({
		name: r.name,
		text: searchText(r.name),
		state: r.state,
	}));

	it("poul cru: chicken cuts before octopus", () => {
		const ranked = rankMatches(
			"poul cru",
			ciqual,
			"raw",
			CIQUAL_VOCABULARY,
		).map((x) => x.name);
		const octopus = ranked.indexOf("Poulpe, cru");
		assert.ok(octopus >= 0);
		assert.match(ranked[0] ?? "", /^Poulet/);
		const chickenBefore = ranked
			.slice(0, octopus)
			.filter((n) => n.startsWith("Poulet,"));
		assert.ok(chickenBefore.length >= 5, ranked.slice(0, 12).join(" | "));
		assert.ok(ranked.indexOf("Poulet, filet sans peau cru") < octopus);
		// without the vocabulary, octopus would lead ("cru" sits earlier in its name)
		assert.equal(
			rankMatches("poul cru", ciqual, "raw")[0]?.name,
			"Poulpe, cru",
		);
	});

	it("a known word is whole in its feminine forms, an unknown prefix is not", () => {
		const v = CIQUAL_VOCABULARY;
		assert.equal(
			scoreMatch(["cru"], "poulet viande crue", null, v),
			scoreMatch(["cru"], "poulet viande cru", null, v),
		);
		// "poul" is not a word: "poule" stays a prefix match, below a whole one
		assert.ok(
			(scoreMatch(["poul"], "poule", null, v) ?? 0) <
				(scoreMatch(["poule"], "poule", null, v) ?? 0),
		);
		// a prefix never beats a whole word
		assert.ok(
			(scoreMatch(["poul"], "poulet", null, v) ?? 0) <
				(scoreMatch(["poulet"], "poulet", null, v) ?? 0),
		);
	});

	it("wordFrequency and completionShare", async () => {
		const { wordFrequency, completionShare } = await import("./sources/ciqual");
		assert.ok(wordFrequency("poulet") > wordFrequency("poulpe"));
		assert.equal(wordFrequency("zzzz"), 0);
		assert.ok(completionShare("poul", "poulet") > 0.8);
		assert.ok(completionShare("poul", "poulpe") < 0.1);
		assert.equal(completionShare("pou", "riz"), 0);
	});
});

describe("plainBonus, the plain item before its variants", () => {
	const item = (name: string, state: FoodState = null) => ({
		name,
		text: searchText(name),
		state,
	});
	const names = (xs: { name: string }[]) => xs.map((x) => x.name);
	it("the query and plain words only", () => {
		const t = (q: string) => queryTokens(q);
		assert.equal(plainBonus(t("oeuf"), "Oeuf cru"), PLAIN_BONUS);
		assert.equal(plainBonus(t("oeufs"), "Oeuf dur"), PLAIN_BONUS);
		assert.equal(plainBonus(t("oeuf"), "Oeuf d'oie, cru"), 0);
		assert.equal(plainBonus(t("oeuf"), "Oeuf, blanc (blanc d'oeuf), cru"), 0);
		assert.equal(plainBonus(t("poulet"), "Poulet, viande crue"), PLAIN_BONUS);
		assert.equal(plainBonus(t("poulet"), "Poulet, pilon cru"), 0);
		assert.equal(plainBonus(t("pain"), "Pain (aliment moyen)"), PLAIN_BONUS);
		assert.equal(
			plainBonus(t("tomate"), "Tomate sans précision, crue (aliment moyen)"),
			PLAIN_BONUS,
		);
		// a prefix covers its word; nothing without a name or a query
		assert.equal(plainBonus(t("poul"), "Poulet, viande crue"), PLAIN_BONUS);
		assert.equal(plainBonus(t("oeuf"), null), 0);
		assert.equal(plainBonus([], "Oeuf cru"), 0);
	});

	it("rankMatches: after relevance and state, the plain item first", () => {
		const eggs = [
			item("Oeuf d'oie, cru", "raw"),
			item("Oeuf de caille, cru", "raw"),
			item("Oeuf cru", "raw"),
		];
		assert.equal(names(rankMatches("oeuf", eggs, "raw"))[0], "Oeuf cru");
		const chicken = [
			item("Poulet, pilon cru", "raw"),
			item("Poulet, viande crue", "raw"),
		];
		assert.deepEqual(names(rankMatches("poulet", chicken, "raw")), [
			"Poulet, viande crue",
			"Poulet, pilon cru",
		]);
	});
});

test("weighed fats (cream, butter, cheese, sauces), not fromage blanc", () => {
	assert.equal(isWeighedFat({ name: "Crème légère 15 % épaisse" }), true);
	assert.equal(isWeighedFat({ name: "Beurre doux" }), true);
	assert.equal(isWeighedFat({ name: "Emmental râpé" }), true);
	assert.equal(isWeighedFat({ name: "Sauce burger" }), true);
	assert.equal(isWeighedFat({ name: "Huile d'olive vierge extra" }), true);
	assert.equal(isWeighedFat({ name: "Fromage blanc 3 %, Rians" }), false);
	assert.equal(isWeighedFat({ name: "Saucisse de Toulouse" }), false);
	assert.equal(isWeighedFat({ name: "Poulet, filet sans peau cru" }), false);
});

test("a word the name says it has not ('sans sucre ajouté') never matches", () => {
	const muesli = "Muesli pomme noisette sans sucre ajouté";
	assert.deepEqual([...negatedWords(muesli)], ["sucre", "ajoute"]);
	// up to the comma: "cuit" is the rice's state, "sel" what it has not
	assert.deepEqual(
		[...negatedWords("Riz blanc, cuit, sans sel ajouté")],
		["sel", "ajoute"],
	);
	// a word also said outside the span still counts
	assert.deepEqual(
		[...negatedWords("Sucre, sans colorant, sucre roux")],
		["colorant"],
	);
	assert.equal(
		scoreMatch(queryTokens("sucre"), searchText(muesli, "Jordans"), muesli),
		null,
	);
	// they say the negation themselves: it matches
	assert.notEqual(
		scoreMatch(
			queryTokens("muesli sans sucre"),
			searchText(muesli, "Jordans"),
			muesli,
		),
		null,
	);
	// their own words for a food (no parentheses to weaken) keep the name's "sans"
	assert.equal(
		scoreMatch(
			queryTokens("sucre"),
			normalise(muesli),
			null,
			undefined,
			muesli,
		),
		null,
	);
	const ranked = rankMatches("sucre", [
		{ text: searchText(muesli, "Jordans"), state: null, name: muesli },
		{ text: searchText("Sucre blanc"), state: null, name: "Sucre blanc" },
	]);
	assert.deepEqual(
		ranked.map((r) => r.name),
		["Sucre blanc"],
	);
});

test("a state ends what 'sans' covers ('Poulet, filet sans peau cru' is raw)", () => {
	const name = "Poulet, filet sans peau cru";
	assert.deepEqual([...negatedWords(name)], ["peau"]);
	assert.notEqual(
		scoreMatch(queryTokens("poulet filet cru"), searchText(name), name),
		null,
	);
});

describe("one negation and state helper, and 'thé'", () => {
	it("isNegation: sans, without, no, non, and the MCP's singular 'san'", () => {
		for (const w of ["sans", "san", "without", "no", "non"])
			assert.ok(isNegation(w), w);
		for (const w of ["sel", "nos", "nature"]) assert.ok(!isNegation(w), w);
	});

	it("isStateWord: states in every form, never the food 'frites'", () => {
		for (const w of [
			"cru",
			"crues",
			"cuite",
			"grillee",
			"grilled",
			"frit",
			"secs",
			"vapeur",
			"dried",
		])
			assert.ok(isStateWord(w), w);
		for (const w of ["frite", "frites", "riz", "nature"])
			assert.ok(!isStateWord(w), w);
	});

	it("'non instantané' is negated: 'instantané' does not find the brewed coffee", () => {
		assert.ok(
			negatedWords("Café, non instantané, sans sucres ajoutés").has(
				"instantane",
			),
		);
		assert.equal(
			scoreMatch(["instantane"], "cafe non instantane", "Café, non instantané"),
			null,
		);
	});

	it("'thé' stays in the query tokens (it normalises to 'the')", () => {
		assert.deepEqual(queryTokens("thé sans sucre"), ["the", "sans", "sucre"]);
	});
});
