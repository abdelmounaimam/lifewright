// Search and filters of the rack, and one view of the fitting room: pure, for the screens and for the assistant's tools.
// Colour, price and sizes are read per colour: a piece matches through one of its colours and opens on it.

import {
	CATEGORY_LABEL,
	inColour,
	type Piece,
	SLOT_IDS,
	type SlotId,
	SLOTS,
	slotOf,
	stockInSize,
	type Style,
	type UserSizes,
} from "./contract";

export const FAMILIES = [
	"black",
	"grey",
	"white",
	"beige",
	"brown",
	"blue",
	"green",
	"red",
	"other",
] as const;
export type Family = (typeof FAMILIES)[number];

export const SORTS = ["featured", "price-asc", "price-desc"] as const;
export type Sort = (typeof SORTS)[number];

export type StyleFilter = Style | "all";

export type Filters = {
	q: string;
	brands: string[];
	families: Family[];
	/** highest price shown, or null for any */
	maxPrice: number | null;
	/** only what the page gave in the person's size */
	inSize: boolean;
	/** all, only what they own, only what they would buy */
	owned: "all" | "owned" | "new";
	/** in no outfit yet */
	unused: boolean;
	sort: Sort;
};

export const NO_FILTERS: Filters = {
	q: "",
	brands: [],
	families: [],
	maxPrice: null,
	inSize: false,
	owned: "all",
	unused: false,
	sort: "featured",
};

/** How many filters narrow the list (the words and the order are not counted). */
export const activeCount = (f: Filters) =>
	f.brands.length +
	f.families.length +
	Number(f.maxPrice !== null) +
	Number(f.inSize) +
	Number(f.owned !== "all") +
	Number(f.unused);

export const isFiltering = (f: Filters) =>
	f.q.trim() !== "" || activeCount(f) > 0;

/** Lower case, no accents, punctuation turned into spaces: "Écru / Bleu-marine" reads "ecru bleu marine". */
export const normalize = (s: string) =>
	s
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

/** Colour words in French and English, per family. Several in one name ("Black / White"): the first one wins. */
const FAMILY_WORDS: [Family, RegExp][] = [
	["black", /\b(noir|black|schwarz|nero|ebene|jet)\b/],
	[
		"grey",
		/\b(gris|grey|gray|anthracite|anthra|charcoal|graphite|ardoise|slate|silver|argent|acier|steel|castlerock|rain ?cloud)/,
	],
	[
		"white",
		/\b(blanc|blanche|white|ecru|creme|cream|ivoire|ivory|natural|naturel|chalk|craie|lait|milk|off white|moonbeam|sea salt|angora|sail|phantom)/,
	],
	[
		"beige",
		/\b(beige|sable|sand|camel|taupe|stone|pierre|oatmeal|avoine|mastic|biscuit|khaki beige|lin|linen)\b/,
	],
	[
		"brown",
		/\b(marron|brown|brun|chocolat|choco|cafe|coffee|espresso|cognac|tabac|tobacco|caramel|rouille|rust|moka|mocha|noisette|hazel|chestnut|chataigne|cuir|leather|tan)\b/,
	],
	[
		"blue",
		/\b(bleu|blue|navy|marine|indigo|denim|azur|ciel|sky|cobalt|petrole|petrol|turquoise|teal|ocean|obsidian)/,
	],
	[
		"green",
		/\b(vert|verte|green|olive|kaki|khaki|sauge|sage|forest|foret|menthe|mint|militaire|military|bottle|moss|mousse|thyme|leaf|opuntia)/,
	],
	[
		"red",
		/\b(rouge|red|bordeaux|burgundy|rose|pink|framboise|cerise|cherry|wine|vin|corail|coral|grenat|fuchsia|brique|brick)/,
	],
	[
		"other",
		/\b(jaune|yellow|orange|violet|purple|mauve|lilas|lilac|lavande|lavender|moutarde|mustard|gold|dore|ocre|ochre|tangerine|multi ?colou?red|multicolore)/,
	],
];

function familyOfHex(hex: string): Family {
	const n = Number.parseInt(hex.replace("#", ""), 16);
	const r = ((n >> 16) & 255) / 255;
	const g = ((n >> 8) & 255) / 255;
	const b = (n & 255) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	const d = max - min;
	const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
	if (l < 0.13) return "black";
	if (s < 0.14 || d < 0.06) return l > 0.82 ? "white" : "grey";
	let h = 0;
	if (max === r) h = ((g - b) / d) % 6;
	else if (max === g) h = (b - r) / d + 2;
	else h = (r - g) / d + 4;
	h = (h * 60 + 360) % 360;
	if (h < 15 || h >= 330) return l < 0.35 ? "brown" : "red";
	if (h < 45) return l > 0.7 ? "beige" : l < 0.5 ? "brown" : "beige";
	if (h < 65) return l > 0.75 ? "white" : s < 0.35 ? "beige" : "other";
	if (h < 170) return "green";
	if (h < 260) return "blue";
	return "other";
}

function familyOfWords(text: string): Family | null {
	let best: { family: Family; at: number } | null = null;
	for (const [family, re] of FAMILY_WORDS) {
		const m = re.exec(text);
		if (m && (!best || m.index < best.at)) best = { family, at: m.index };
	}
	return best?.family ?? null;
}

/** The family of a colour: from its name when it says one, else from its swatch. */
export function familyOf(name: string, hex: string | null): Family | null {
	return familyOfWords(normalize(name)) ?? (hex ? familyOfHex(hex) : null);
}

export type Match = {
	piece: Piece;
	/** the colour the tile opens on; null: the first one */
	colour: string | null;
	price: number | null;
};

/** A filter left out, so the sheet can count what each brand or colour would add. */
export type FacetFilter = "brands" | "families" | "price";

const available = (stock: string) => stock === "in_stock" || stock === "low";

/** The piece if it passes the filters, opened on the first colour that does. */
export function matchPiece(
	piece: Piece,
	f: Filters,
	sizes: UserSizes | null = null,
	skip?: FacetFilter,
): Match | null {
	if (skip !== "brands" && f.brands.length && !f.brands.includes(piece.brand))
		return null;
	if (f.owned !== "all" && piece.owned !== (f.owned === "owned")) return null;
	if (f.unused && piece.outfits > 0) return null;
	const tokens = normalize(f.q).split(" ").filter(Boolean);
	const text = tokens.length
		? normalize(
				[
					piece.brand,
					piece.name,
					piece.group,
					CATEGORY_LABEL[piece.category],
					piece.material,
					piece.fit,
					piece.note,
				].join(" "),
			)
		: "";
	for (const [i, c] of piece.colours.entries()) {
		const at = inColour(piece, c.code);
		if (
			tokens.length &&
			!tokens.every((t) => `${text} ${normalize(c.name)}`.includes(t))
		)
			continue;
		if (skip !== "families" && f.families.length) {
			const family = familyOf(c.name, c.hex);
			if (!family || !f.families.includes(family)) continue;
		}
		if (
			f.inSize &&
			!(sizes && available(stockInSize(piece.category, c.sizes, sizes)))
		)
			continue;
		if (
			skip !== "price" &&
			f.maxPrice !== null &&
			(at.price === null || at.price > f.maxPrice)
		)
			continue;
		return { piece, colour: i === 0 ? null : c.code, price: at.price };
	}
	return null;
}

/** Equal prices keep the order of the rack; a piece without a price comes last. */
export function sortMatches(list: Match[], sort: Sort): Match[] {
	if (sort === "featured") return list;
	const dir = sort === "price-asc" ? 1 : -1;
	return [...list].sort((a, b) =>
		a.price === null || b.price === null
			? Number(a.price === null) - Number(b.price === null)
			: dir * (a.price - b.price),
	);
}

// ---------- One view of the fitting room ----------

export type RackView = {
	slot: SlotId;
	style: StyleFilter;
	filters: Filters;
	/** a tab ("Sneakers", "Shirts · Oxford"), or "all" */
	group: string;
};

/** The tab a piece sits under in its slot: its group, after its category when the slot takes several. */
export function groupLabel(piece: Pick<Piece, "category" | "group">): string {
	const category = CATEGORY_LABEL[piece.category];
	const several = SLOTS[slotOf(piece.category)].categories.length > 1;
	if (!piece.group) return category;
	return several ? `${category} · ${piece.group}` : piece.group;
}

/** The styles the rack holds: the chips only show (and only filter) with two or more. */
export const stylesOf = (pieces: Piece[]): Style[] =>
	(["casual", "gym"] as const).filter((s) => pieces.some((p) => p.style === s));

const inView = (piece: Piece, slot: SlotId, style: StyleFilter) =>
	slotOf(piece.category) === slot && (style === "all" || piece.style === style);

/** The grid of one view: the tabs with their counts, the tab shown (one the filters emptied falls back to all). */
export function viewMatches(
	pieces: Piece[],
	view: RackView,
	sizes: UserSizes | null,
) {
	const styles = stylesOf(pieces);
	const style = styles.length < 2 ? "all" : view.style;
	const pool = pieces.filter((p) => inView(p, view.slot, style));
	const matches = sortMatches(
		pool.flatMap((p) => matchPiece(p, view.filters, sizes) ?? []),
		view.filters.sort,
	);
	const counts = new Map<string, number>();
	for (const m of matches) {
		const g = groupLabel(m.piece);
		counts.set(g, (counts.get(g) ?? 0) + 1);
	}
	const group = counts.has(view.group) ? view.group : "all";
	return {
		/** pieces of the slot before the words and the filters: 0 means nothing there yet */
		pool: pool.length,
		styles,
		groups: [...counts].map(([label, count]) => ({ label, count })),
		group,
		matches,
		shown:
			group === "all"
				? matches
				: matches.filter((m) => groupLabel(m.piece) === group),
	};
}

/** What the filter sheet and the "Also in" line show. */
export function viewFacets(
	pieces: Piece[],
	view: RackView,
	sizes: UserSizes | null,
) {
	const styles = stylesOf(pieces);
	const style = styles.length < 2 ? "all" : view.style;
	const f = view.filters;
	const pool = pieces.filter((p) => inView(p, view.slot, style));
	const brands = new Map<string, number>();
	for (const p of pool)
		if (p.brand)
			brands.set(
				p.brand,
				(brands.get(p.brand) ?? 0) +
					Number(matchPiece(p, f, sizes, "brands") !== null),
			);
	const prices = pool.flatMap(
		(p) => matchPiece(p, f, sizes, "price")?.price ?? [],
	);
	return {
		brands: [...brands].map(([brand, count]) => ({ brand, count })),
		families: FAMILIES.map((family) => ({
			family,
			count: pool.filter((p) =>
				matchPiece(p, { ...f, families: [family] }, sizes),
			).length,
		})),
		slots: SLOT_IDS.map((slot) => ({
			slot,
			count: pieces.filter(
				(p) => inView(p, slot, style) && matchPiece(p, f, sizes),
			).length,
		})),
		price: prices.length
			? { min: Math.min(...prices), max: Math.max(...prices) }
			: null,
	};
}

// ---------- Words that rank ----------

/** "a black jacket for work" searches "black jacket work". */
const EMPTY_WORDS = new Set(
	"a an and or the for with to of in on my me some any un une des de du le la les et ou pour avec en mon ma mes".split(
		" ",
	),
);

const FIELDS: [number, (p: Piece) => string][] = [
	[3, (p) => `${p.name} ${p.group} ${CATEGORY_LABEL[p.category]}`],
	[2, (p) => p.brand],
	[2, (p) => `${p.material} ${p.fit}`],
	[1, (p) => `${p.visual} ${p.note}`],
];
const COLOUR_WEIGHT = 3;

/** A whole word, or the start of one: "chin" finds "chinos". */
const wordScore = (token: string, text: string) =>
	` ${text} `.includes(` ${token} `)
		? 1
		: token.length >= 3 && ` ${text}`.includes(` ${token}`)
			? 0.6
			: 0;

/**
 * The pieces that answer a few words, the best first: each word counts once, where it says the most. The filters hold;
 * a word that nothing has does not empty the answer.
 */
export function rankPieces(
	pieces: readonly Piece[],
	o: {
		words?: string;
		slot?: SlotId;
		style?: Style;
		filters?: Partial<Omit<Filters, "q" | "sort">>;
	},
	sizes: UserSizes | null,
): Match[] {
	const tokens = normalize(o.words ?? "")
		.split(" ")
		.filter((t) => t.length > 1 && !EMPTY_WORDS.has(t));
	const filters = { ...NO_FILTERS, ...o.filters };
	const found = pieces.flatMap((piece) => {
		if (o.slot && slotOf(piece.category) !== o.slot) return [];
		if (o.style && piece.style !== o.style) return [];
		const fields = FIELDS.map(
			([weight, read]) => [weight, normalize(read(piece))] as const,
		);
		let best: (Match & { score: number }) | null = null;
		for (const colour of piece.colours) {
			if (!matchPiece({ ...piece, colours: [colour] }, filters, sizes))
				continue;
			const all = [...fields, [COLOUR_WEIGHT, normalize(colour.name)] as const];
			const score = tokens.reduce(
				(sum, t) =>
					sum + Math.max(...all.map(([w, text]) => w * wordScore(t, text))),
				0,
			);
			if (!best || score > best.score)
				best = {
					piece,
					colour: colour.code,
					price: inColour(piece, colour.code).price,
					score,
				};
		}
		return best && (!tokens.length || best.score > 0) ? [best] : [];
	});
	return found
		.sort((a, b) => b.score - a.score)
		.map(({ score: _score, ...m }) => m);
}
