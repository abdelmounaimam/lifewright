// What a person never eats, in their own words ("pork, peanuts", "viande rouge et lactose"), against the
// names of what is in a recipe. It keeps those recipes out of the book and out of the ideas. It reads
// names, not labels: it is a filter of ideas and never a promise about an allergy, and the app never says so.
//
//   readNever     one or several things in each answer, each a family, a food with two names, or a word
//   neverIn       the first thing they never eat that one of these names has
//   neverUnknown  what they said and nothing here knows: no dish is left out for it, so it must be said

import { normalise } from "../text";

/** One thing they never eat: their words, and whether a name of a food has it. `known` is false for a
 * plain word, that only the names of foods can tell from a typing error. */
export type Never = {
	said: string;
	known: boolean;
	has: (name: string) => boolean;
};

const words = (list: string) => list.trim().split(/\s*\|\s*/);

/** Any of these words in a normalised name, singular or plural ("cherry" reads "cherries"). */
const anyOf = (...lists: string[]) => {
	const all = lists
		.flatMap(words)
		.map((w) =>
			w.endsWith("y")
				? `${w.slice(0, -1)}(?:y|ies)`
				: `${w}(?:${/(?:ch|sh|s|x|z|o)$/.test(w) ? "es" : "s|x"})?`,
		);
	return new RegExp(`\\b(?:${all.join("|")})\\b`);
};

// ---- the words of each family, normalised, in English and in French ----

const POULTRY =
	"poultry|volaille|chicken|poulet|poularde|coq|hen|turkey|dinde|dindonneau|duck|canard|goose|oie|quail|caille|guinea fowl|pintade|pigeon";
const RED_MEAT =
	"beef|boeuf|steak|rumsteck|veal|veau|lamb|agneau|mutton|mouton|horse|cheval|venison|chevreuil|cerf|game|gibier|wild boar|sanglier|kebab|merguez|kefta|meatball|boulette|minced meat|viande hachee|hachis|corned beef|bresaola|viande des grisons";
const PORK =
	"pork|porc|pig|cochon|lard|lardon|pancetta|coppa|prosciutto|mortadella|mortadelle|speck|gammon|andouille|andouillette|rillettes|saindoux";
/** pork unless the name says another animal ("turkey ham", "chicken sausage") */
const PORK_MOSTLY =
	"ham|jambon|bacon|sausage|saucisse|saucisson|salami|chorizo|rosette|frankfurter|chipolata";
const OTHER_MEAT =
	"meat|viande|rabbit|lapin|offal|abats|liver|foie|kidney|rognon|gizzard|gesier|tripe|boudin|charcuterie|gelatin|gelatine";
const FISH =
	"fish|poisson|cod|cabillaud|morue|coley|whiting|saithe|colin|pollock|lieu noir|lieu jaune|hake|merlu|haddock|eglefin|halibut|fletan|salmon|saumon|tuna|thon|sardine|anchovy|anchois|mackerel|maquereau|trout|truite|herring|hareng|sole|plaice|sea bass|sea bream|dorade|daurade|monkfish|lotte|tilapia|perch|perche|pike|carp|carpe|eel|anguille|swordfish|espadon|surimi|caviar|tarama|nuoc mam";
const SHELLFISH =
	"shellfish|crustacean|crustace|coquillage|mollusc|mollusk|fruits de mer|seafood|shrimp|prawn|crevette|gambas|crab|crabe|mussel|moule|oyster|huitre|scallop|saint jacques|petoncle|clam|palourde|coque|lobster|homard|langouste|langoustine|crayfish|ecrevisse|squid|calamari|calamar|calmar|octopus|poulpe|cuttlefish|seiche|whelk|bulot";
const DAIRY =
	"milk|lait|dairy|laitier|lactose|cheese|fromage|quark|butter|beurre|cream|creme|yogurt|yoghurt|yaourt|kefir|skyr|whey|lactoserum|ghee|ricotta|mascarpone|feta|emmental|cheddar|parmesan|mozzarella|gruyere|comte|gouda|camembert|roquefort|raclette|halloumi|burrata|paneer|petit suisse|bechamel";
const EGG = "egg|oeuf|omelette|mayonnaise|meringue";
const TREE_NUTS =
	"nut|noix|almond|amande|hazelnut|noisette|cashew|cajou|pistachio|pistache|walnut|pecan|macadamia|praline|marzipan|nougat|frangipane|granola|muesli";
const PEANUT = "peanut|cacahuete|cacahouete|arachide";
const GLUTEN =
	"gluten|bread|pain|toast|baguette|wheat|ble|rye|seigle|barley|orge|spelt|epeautre|oat|avoine|pasta|pate|spaghetti|spaghettis|macaroni|penne|lasagne|ravioli|gnocchi|noodle|nouille|couscous|semolina|semoule|bulgur|boulgour|tortilla|pitta|pita|bun|flour|farine|granola|muesli|breadcrumb|chapelure|biscuit|cracker|croissant|brioche|pizza|seitan|soy sauce|sauce soja|beer|biere";
const ALCOHOL =
	"alcohol|alcool|wine|vin|beer|biere|rum|rhum|cognac|brandy|whisky|whiskey|vodka|liqueur|cider|cidre|champagne|porto|marsala";
const HONEY = "honey|miel";

// ---- names that sound like a family and are not in it ----

/** what follows the plant in English, what comes before it in French */
const PLANT_MILK =
	/\b(coconut|almond|soy|soya|oat|rice|peanut|cashew|hazelnut|nut|cocoa|butter) (milk|cream|butter|yogh?urt|drink|beans?)\b|\b(lait|creme|beurre|boisson|yaourt|haricots?) (a la |a l |au |de |d )?(noix de coco|coco|amandes?|soja|avoine|riz|cacahuetes?|cacao|cajou|noisettes?|beurre)\b/g;
const NOT_NUTS =
	/\bnoix (de )?(muscade|coco|veau|boeuf|jambon|(coquilles? )?(st|saint)( |s )jacques)\b|\b(saint jacques|petoncle|pecten)\b.*\bnoix\b|\b(rond|gite)s? (de|a la) noix\b/g;
const NOT_GLUTEN =
	/\b(rice|corn|maize|glass|soy|buckwheat|coconut|chickpea) (noodles?|vermicelli|flour|tortillas?|pasta|bread|crackers?)\b|\b(nouilles?|vermicelles?|farine|galettes?|tortillas?|pates?|pain) (de |d |au )?(riz|mais|soja|sarrasin|coco|pois chiches?)\b/g;
const NOT_EGG = /\bsans oeufs?\b|\begg free\b/g;
const NOT_MEAT =
	/\b(tuna|salmon|soy|vegetable) steaks?\b|\bsteaks? (de |au )?(thon|saumon|soja|vegetal)\b/g;
const NOT_FISH = /\b(vegetarian|vegan) fish\b/g;

type Has = (name: string) => boolean;
const has =
	(list: RegExp, not?: RegExp): Has =>
	(name) =>
		list.test(not ? name.replace(not, " ") : name);
const either =
	(...of: Has[]): Has =>
	(name) =>
		of.some((h) => h(name));

const isPoultry = has(anyOf(POULTRY));
const surePork = has(anyOf(PORK));
const maybePork = has(anyOf(PORK_MOSTLY));
const notPork = has(
	anyOf(POULTRY, RED_MEAT, FISH, "tofu|vegetarian|vegetal|vegan"),
);

const pork: Has = (n) => surePork(n) || (maybePork(n) && !notPork(n));
const redMeat = either(has(anyOf(RED_MEAT), NOT_MEAT), pork);
const meat = either(redMeat, isPoultry, has(anyOf(OTHER_MEAT, PORK_MOSTLY)));
const fish = has(anyOf(FISH), NOT_FISH);
const shellfish = has(anyOf(SHELLFISH));
const dairy = has(anyOf(DAIRY), PLANT_MILK);
const egg = has(anyOf(EGG), NOT_EGG);
const treeNuts = has(anyOf(TREE_NUTS), NOT_NUTS);
const peanut = has(anyOf(PEANUT));
const gluten = has(anyOf(GLUTEN), NOT_GLUTEN);
const alcohol = has(anyOf(ALCOHOL));

/** Everyday words for a family, and how to see one of its foods in a name. "Seafood" is fish and
 * shellfish; "fruits de mer" is shellfish only. */
const FAMILIES: [string, Has][] = [
	["meat|viande", meat],
	["red meat|viande rouge", redMeat],
	["poultry|volaille|white meat|viande blanche", isPoultry],
	["pork|porc|pig|cochon", pork],
	["ham|jambon", (n) => /\b(ham|jambon)s?\b/.test(n)],
	["fish|poisson", fish],
	["seafood|sea food|produits de la mer", either(fish, shellfish)],
	[
		"shellfish|crustacean|crustace|fruits de mer|coquillage|mollusc|mollusk",
		shellfish,
	],
	[
		"dairy|dairies|lactose|milk|lait|laitage|laitier|produits laitiers|milk protein",
		dairy,
	],
	[
		"cheese|fromage",
		has(
			anyOf(
				"cheese|fromage|ricotta|mascarpone|feta|emmental|cheddar|parmesan|mozzarella|gruyere|comte|gouda|camembert|roquefort|raclette|halloumi|burrata|paneer",
			),
		),
	],
	["butter|beurre", has(anyOf("butter|beurre"), PLANT_MILK)],
	["egg|oeuf", egg],
	["nut", either(treeNuts, peanut)],
	["tree nut|noix|fruit a coque|fruits a coques", treeNuts],
	["peanut|cacahuete|cacahouete|arachide", peanut],
	["gluten|wheat|ble|coeliac|celiac|coeliaque", gluten],
	["alcohol|alcool|alcoholic drink|booze", alcohol],
	["vegetarian|vegetarien|vegetarienne", either(meat, fish, shellfish)],
	["pescatarian|pescetarian|pescetarien|pescetarienne", meat],
	[
		"vegan|vegane|vegetalien|vegetalienne|animal product|produits animaux|produit animal|produits d origine animale",
		either(meat, fish, shellfish, dairy, egg, has(anyOf(HONEY))),
	],
];

/** One food, the names people give it in either language. A name of a food that has any of them has it. */
const SAME_FOOD = [
	// one of these alone is itself, not everything it is made of
	"tofu",
	"hummus|houmous",
	"cilantro|coriander|coriandre",
	"bell pepper|sweet pepper|capsicum|poivron",
	"aubergine|eggplant|egg plant",
	"courgette|zucchini",
	"mushroom|champignon|cepe|girolle|shiitake",
	"onion|oignon",
	"garlic|ail",
	"tomato|tomate|passata",
	"spinach|epinard",
	"broccoli|brocoli",
	"cauliflower|chou fleur",
	"cucumber|concombre",
	"carrot|carotte",
	"pea|petit pois|petits pois",
	"mangetout|snow pea|pois gourmand|mange tout",
	"chickpea|garbanzo|pois chiche|hummus|houmous",
	"lentil|lentille",
	"bean|haricot",
	"corn|sweetcorn|maize|mais",
	"potato|pomme de terre|patate",
	"sweet potato|patate douce",
	"beef|boeuf|rumsteck|steak",
	"chicken|poulet",
	"turkey|dinde",
	"lamb|agneau|mutton|mouton",
	"veal|veau",
	"duck|canard",
	"rabbit|lapin",
	"liver|foie",
	"salmon|saumon",
	"tuna|thon",
	"cod|cabillaud|morue",
	"hake|merlu",
	"anchovy|anchois",
	"shrimp|prawn|crevette|gambas",
	"honey|miel",
	"mustard|moutarde",
	"soy|soya|soja|tofu|edamame",
	"sesame|tahini|tahin|hummus|houmous",
	"coconut|coco",
	"olive",
	"fennel|fenouil",
	"leek|poireau",
	"radish|radis",
	"celery|celeri",
	"cabbage|chou",
	"lettuce|laitue",
	"avocado|avocat",
	"beetroot|beet|betterave",
	"pumpkin|squash|courge|potiron|butternut",
	"rice|riz",
	"oat|avoine",
	"bread|pain|toast|baguette|pitta|pita",
	"pasta|pate|spaghetti|penne|macaroni|lasagne",
	"noodle|nouille",
	"bulgur|boulgour|bulghur",
	"cream|creme",
	"yogurt|yoghurt|yaourt",
	"apple|pomme",
	"pear|poire",
	"banana|banane",
	"strawberry|fraise",
	"raspberry|framboise",
	"blueberry|myrtille",
	"lemon|citron",
	"lime|citron vert",
	"mint|menthe",
	"dill|aneth",
	"parsley|persil",
	"basil|basilic",
	"thyme|thym",
	"ginger|gingembre",
	"cinnamon|cannelle",
	"nutmeg|muscade",
	"chilli|chili|chile|piment|hot pepper",
	"vinegar|vinaigre",
	"chocolate|chocolat|cocoa|cacao",
	"coffee|cafe",
];

/** What a word is compared by: "tomatoes" and "tomato", "berries" and "berry", "poireaux" and "poireau"
 * are the same. Both sides go through it, so it need not be a real word. */
const stem = (w: string) => {
	if (w.length <= 3) return w;
	const one = /(?:[^s]s|x)$/.test(w) ? w.slice(0, -1) : w;
	return one.replace(/(?<=..)e$/, "").replace(/y$/, "i");
};
const stems = (s: string) => normalise(s).split(" ").filter(Boolean).map(stem);
const key = (s: string) => stems(s).join(" ");

/** Words around the food that say nothing of it. Read with their accents: "the" is one, "thé" is tea. */
const FILLER = new Set(
	"any all no not never none the a an some of i am m im we don t dont do eat eating like je j ne n mange pas jamais suis aucun aucune plus de du des d la le les l un une aux au rien tout toute tous toutes sans allergic allergique to intolerant intolerante free anything everything with avec".split(
		" ",
	),
);
const bare = (s: string) => {
	const all = s
		.toLowerCase()
		.split(/[^\p{L}\p{N}\p{M}]+/u)
		.filter(Boolean);
	const rest = all.filter((w) => !FILLER.has(w));
	return normalise((rest.length ? rest : all).join(" "));
};
/** a phrase as it is said, and without its small words ("les pommes de terre") */
const keys = (s: string) => [key(s), key(bare(s))];

const FOODS = SAME_FOOD.map((list) => ({
	keys: new Set(words(list).flatMap(keys)),
	list: words(list).map(stems),
}));

/** true when a name has these words, in this order and side by side */
const sideBySide = (name: readonly string[], food: readonly string[]) =>
	name.some((_, i) => food.every((w, j) => name[i + j] === w));

/** Names that hold the word of a food and are another one. */
const NOT_THAT_FOOD: Record<string, RegExp> = {
	potato: /\bsweet potato(es)?\b|\bpatates? douces?\b/g,
	pea: /\bpois chiches?\b/g,
	bean: /\b(cocoa|coffee) beans?\b/g,
	apple: /\bpine ?apples?\b|\bpommes? de terre\b/g,
	olive: /\bolive oil\b|\bhuile d olives?\b/g,
	cream: PLANT_MILK,
	cabbage: /\bchou(x)? fleurs?\b/g,
	beef: NOT_MEAT,
};

const FAMILY_BY_KEY = new Map(
	FAMILIES.flatMap(([say, h]) =>
		words(say).flatMap((w) => keys(w).map((k) => [k, h] as const)),
	),
);

const TAIL =
	/ (products?|produits?|foods?|dishes|plats?|things?|based|meals?)$/;
/** "Meat except chicken" is not read: half understood would be worse than said. */
const EXCEPT =
	/\b(except|unless|apart from|sauf|excepte|hormis|only|seulement|uniquement)\b/;

/** The things in one answer: "dairy, red meat and eggs" is three. */
function parts(answer: string): string[] {
	return answer

		.split(/[,;/+&\n•]|\.(?:\s|$)|\s(?:and|et|or|ou|nor|ni)\s/i)
		.map((s) => s.trim())
		.filter((s) => normalise(s) !== "");
}

function readOne(said: string): Never {
	const whole = normalise(said);
	const nothing: Never = { said, known: false, has: () => false };
	if (EXCEPT.test(whole)) return nothing;
	const short = bare(said);
	for (const phrase of [whole, short, short.replace(TAIL, "")]) {
		// "no peppers" is the vegetable: nobody names the spice that way
		const k =
			phrase === "pepper" || phrase === "peppers" ? "bell pepper" : phrase;
		const family = FAMILY_BY_KEY.get(key(k));
		if (family) return { said, known: true, has: (n) => family(normalise(n)) };
		const food = FOODS.find((f) => f.keys.has(key(k)));
		if (food) {
			const not = Object.entries(NOT_THAT_FOOD).find(([w]) =>
				food.keys.has(key(w)),
			)?.[1];
			return {
				said,
				known: true,
				has: (n) => {
					const name = normalise(n);
					const own = food.keys.has("bell pepper")
						? name.replace(/\bpeppers\b/g, "poivron")
						: name;
					const read = stems(not ? own.replace(not, " ") : own);
					return food.list.some((w) => sideBySide(read, w));
				},
			};
		}
	}
	const wanted = stems(short.replace(TAIL, ""));
	if (wanted.length === 0) return nothing;
	return {
		said,
		known: false,
		has: (n) => {
			const read = new Set(stems(n));
			return wanted.every((w) => read.has(w));
		},
	};
}

const asked = new Map<string, Never[]>();

/** Every thing they said they never eat, one by one. */
export function readNever(neverEat: readonly string[]): Never[] {
	const id = neverEat.join("\n");
	let out = asked.get(id);
	if (!out) {
		out = neverEat.flatMap((answer) => {
			// the whole answer first: "nuts and seeds" and "mac and cheese" are one thing
			const one = readOne(answer);
			return one.known ? [one] : parts(answer).map(readOne);
		});
		if (asked.size >= 500) asked.clear();
		asked.set(id, out);
	}
	return out;
}

/** The first of the things they never eat that one of these names has, in their words; null when none. */
export function neverIn(
	neverEat: readonly string[],
	names: readonly string[],
): string | null {
	return readNever(neverEat).find((x) => names.some(x.has))?.said ?? null;
}

/** What they said that is no family, no food with a known name and no word of `names` (the foods the app
 * knows, in both languages), in their words: nothing is left out for it. */
export function neverUnknown(
	neverEat: readonly string[],
	names: readonly string[],
): string[] {
	return readNever(neverEat)
		.filter((x) => !x.known && !names.some(x.has))
		.map((x) => x.said);
}
