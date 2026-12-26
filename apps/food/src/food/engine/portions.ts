// Usual portions of common generic foods (Ciqual), for "une pomme", "un pot de yaourt nature", "un
// quart de baguette" when they have no house unit for that food: an estimate, always said as one ("1
// apple counted as 150 g"). Their own unit wins (a banana they weigh at 90 g, not these 120 g). The codes
// are checked against src/food/data/ciqual.json by portions.test.ts (code present, name as below).

/** Which portion a unit asks for: one piece ("une pomme", "1 unité", "un café"), a slice, a pot. */
export type PortionKind = "piece" | "slice" | "pot";

export interface UsualPortion {
	/** Grams (a drink: its ml, read as grams at 1 g per ml, as the Ciqual drinks are given per 100 g). */
	grams: number;
	/** The portion said in English, singular: "apple", "pot", "slice", "cup". */
	word: string;
	/** "ml": a drink's container, said in ml ("1 cup counted as 150 ml"). */
	unit?: "ml";
}

/**
 * Drink containers said with any food ("une tasse de café", "un verre de coca zéro", "une canette"):
 * their usual volume, always an estimate. A can is a standard 330 ml and an espresso a small 40 ml,
 * so they are logged at once; a cup, a glass or a bowl only for a drink under
 * CONTAINER_AT_ONCE_KCAL (coffee, tea, a zero cola: the volume barely changes the day), else its
 * volume is asked with this one offered.
 */
export const CONTAINERS = {
	cup: { ml: 150, word: "cup", fixed: false },
	espresso: { ml: 40, word: "espresso", fixed: true },
	glass: { ml: 200, word: "glass", fixed: false },
	can: { ml: 330, word: "can", fixed: true },
	bowl: { ml: 300, word: "bowl", fixed: false },
} as const;
export type ContainerKind = keyof typeof CONTAINERS;
/** Under this many kcal per 100 (g or ml), a container is logged at once whatever its size. */
export const CONTAINER_AT_ONCE_KCAL = 10;

/** Container words said in French or English (normalised, singular) → the container. */
export const CONTAINER_SAID: Record<string, ContainerKind> = {
	tasse: "cup",
	cup: "cup",
	mug: "cup",
	expresso: "espresso",
	espresso: "espresso",
	verre: "glass",
	glass: "glass",
	canette: "can",
	can: "can",
	bol: "bowl",
	bowl: "bowl",
};

interface UsualRow {
	/** Ciqual codes the portion applies to. */
	codes: number[];
	/** What every one of these Ciqual names starts with (checked by the test). */
	name: RegExp;
	portions: Partial<Record<PortionKind, UsualPortion>>;
}

const piece = (grams: number, word: string) => ({ piece: { grams, word } });
const POT_YAOURT = { grams: 125, word: "pot" };
const POT_PETIT_SUISSE = { grams: 60, word: "pot" };
const SLICE_BREAD = { grams: 30, word: "slice" };
const drink = (kind: ContainerKind) => ({
	piece: {
		grams: CONTAINERS[kind].ml,
		word: CONTAINERS[kind].word,
		unit: "ml" as const,
	},
});

const ROWS: UsualRow[] = [
	{
		codes: [13039, 13396],
		name: /^Pomme, chair/,
		portions: piece(150, "apple"),
	},
	{ codes: [13005], name: /^Banane, chair/, portions: piece(120, "banana") },
	{ codes: [13034], name: /^Orange, chair/, portions: piece(150, "orange") },
	{
		codes: [13037, 13397],
		name: /^Poire, chair/,
		portions: piece(150, "pear"),
	},
	{ codes: [13021], name: /^Kiwi/, portions: piece(75, "kiwi") },
	{
		codes: [13024],
		name: /^Clémentine ou mandarine/,
		portions: piece(60, "clementine"),
	},
	{
		codes: [13043, 13193, 13194, 13195, 13398],
		name: /^Pêche/,
		portions: piece(150, "peach"),
	},
	{
		codes: [13148, 13149, 13399],
		name: /^Nectarine/,
		portions: piece(150, "nectarine"),
	},
	{
		codes: [13000],
		name: /^Abricot, dénoyauté, cru/,
		portions: piece(45, "apricot"),
	},
	{ codes: [13004], name: /^Avocat/, portions: piece(150, "avocado") },
	{ codes: [20009], name: /^Carotte, crue/, portions: piece(100, "carrot") },
	{
		codes: [20276, 20385, 20584, 20345],
		name: /^Tomate .*crue/,
		portions: piece(120, "tomato"),
	},
	{
		codes: [4008, 4003, 4026, 4002, 4048, 4028],
		name: /^Pomme de terre/,
		portions: piece(150, "potato"),
	},
	{
		codes: [22000, 22010, 22011, 22014, 22505],
		name: /^Oeuf/,
		portions: piece(50, "egg"),
	},
	{
		codes: [19593, 19594, 19596, 19599, 19600, 19624, 19723, 19726],
		name: /^Yaourt ou lait fermenté, nature/,
		portions: { piece: POT_YAOURT, pot: POT_YAOURT },
	},
	{
		codes: [19663, 19664, 19666],
		name: /^Fromage frais type petit suisse, nature/,
		portions: { piece: POT_PETIT_SUISSE, pot: POT_PETIT_SUISSE },
	},
	// a baguette (250 g, "un quart de baguette" is 62.5 g) or a slice of it
	{
		codes: [7001, 7007],
		name: /^Pain .*\(par ex\. : baguette/,
		portions: { piece: { grams: 250, word: "baguette" }, slice: SLICE_BREAD },
	},
	{
		codes: [7000, 7002, 7100, 7110, 7255, 7010],
		name: /^Pain/,
		portions: { slice: SLICE_BREAD },
	},
	{
		codes: [7603, 7615, 7616, 7619, 7620, 7621],
		name: /^Croissant/,
		portions: piece(60, "croissant"),
	},
	{
		codes: [7730, 7733],
		name: /^Pain au chocolat/,
		portions: piece(70, "pain au chocolat"),
	},
	{
		codes: [24015, 24021],
		name: /^Biscuit sec petit beurre/,
		portions: piece(8, "biscuit"),
	},
	// a drink named as its own unit ("un café", "un thé", "un coca", "un jus d'orange"): its usual
	// container
	{
		codes: [18004, 18070, 18072, 18073],
		name: /^Café.*prêt à boire/,
		portions: drink("cup"),
	},
	{ codes: [18071], name: /^Café expresso/, portions: drink("espresso") },
	{
		codes: [18020, 18154, 18155],
		name: /^Thé .*infusé|^Thé infusé/,
		portions: drink("cup"),
	},
	{
		codes: [18018, 18037, 18060, 18063, 18067, 18068],
		name: /^Cola/,
		portions: drink("can"),
	},
	{
		codes: [2012, 2013, 2070, 2377],
		name: /^Jus d'orange/,
		portions: drink("glass"),
	},
];

const BY_CODE = new Map<number, UsualRow>();
for (const row of ROWS) for (const code of row.codes) BY_CODE.set(code, row);

/** Every row, for the test that checks the codes against the Ciqual file. */
export const USUAL_PORTIONS: readonly Readonly<UsualRow>[] = ROWS;

/** The Ciqual code of a food id ("ciqual:13039" → 13039), null for any other food. */
function ciqualCode(foodId: string | null | undefined): number | null {
	const m = /^ciqual:(\d+)$/.exec(foodId ?? "");
	return m ? Number(m[1]) : null;
}

/**
 * The usual portion of this kind for a Ciqual food ("ciqual:13039", "piece" → 150 g apple), null when
 * the table has none. Only for a food they have no house unit for: the caller checks their units first.
 */
export function usualPortion(
	foodId: string | null | undefined,
	kind: PortionKind,
): UsualPortion | null {
	const code = ciqualCode(foodId);
	if (code === null) return null;
	return BY_CODE.get(code)?.portions[kind] ?? null;
}
