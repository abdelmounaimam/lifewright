// What a page says of a product for machines: JSON-LD (schema.org Product), then Open Graph. Nothing else of the page is
// read, no script is run and no other page is opened. Its text was written by a stranger: it fills fields that the person
// corrects, and nothing in it is followed.

import { appEnv } from "#/env.server";
import { storable } from "#/lib/plain";
import { server } from "#/server/app.server";

import {
	isPublic,
	type Network,
	openAddress,
	type Refusal,
	WebRefusal,
} from "./address.server";
import {
	type CategoryId,
	type NewPiece,
	RACK_LIMITS,
	SLOTS,
	slotOf,
} from "./contract";
import { normaliseSize, type SizeEntry, type SizeStock } from "./sizes";

type Found = Partial<Omit<NewPiece, "colours">> & {
	colour?: { name: string; hex: string | null };
	sizes: SizeEntry[];
};
export type PageRead = { url: string; found: Found; pictures: string[] };

const SCREENSHOT = "Add a screenshot instead.";
const SAID: Record<Refusal, string> = {
	address: "This is not the address of a web page.",
	private: "This address is not on the internet.",
	unknown: "This site was not found: look at the link again.",
	refused: `This site does not let its page be read. ${SCREENSHOT}`,
	gone: `This page does not exist any more. ${SCREENSHOT}`,
	slow: `This site did not answer in time. ${SCREENSHOT}`,
	big: `This page is too large to be read. ${SCREENSHOT}`,
	type: "This link is not a web page.",
	network: `This site could not be reached. ${SCREENSHOT}`,
};
export const NOTHING_FOUND = `This page says nothing of a piece that can be read. ${SCREENSHOT}`;
export const sayRefusal = (err: unknown) =>
	SAID[err instanceof WebRefusal ? err.why : "network"];

/** LINKS_FROM_THIS_COMPUTER=1, on a computer that is not on the internet: every site is this computer, for a test page. */
const network = (): Network | undefined => {
	const env = server.config.env;
	const online = env("PUBLIC_URL") || env("RAILWAY_PUBLIC_DOMAIN");
	if (appEnv.get("LINKS_FROM_THIS_COMPUTER") !== "1" || online)
		return undefined;
	return {
		resolve: async () => [{ address: "127.0.0.1", family: 4 }],
		allowed: (ip) => ip === "127.0.0.1" || isPublic(ip),
	};
};

const PAGE = {
	types: ["text/html", "application/xhtml+xml"],
	maxBytes: 6_000_000,
};

/** The page of a link, read once. Throws a WebRefusal. */
export async function readPage(
	address: string,
	on: Network | undefined = network(),
): Promise<PageRead> {
	const { url, body } = await openAddress(address, {
		...PAGE,
		timeoutMs: 12_000,
		network: on,
	});
	return { url: cleanAddress(url), ...readHtml(body.toString("utf8"), url) };
}

/** The pictures the page names, a few of them; one that cannot be read is left out. */
export async function readPictures(
	addresses: readonly string[],
	on: Network | undefined = network(),
): Promise<Buffer[]> {
	const read = await Promise.allSettled(
		addresses.slice(0, 4).map((a) =>
			openAddress(a, {
				types: ["image/"],
				maxBytes: RACK_LIMITS.uploadBytes,
				timeoutMs: 12_000,
				network: on,
			}),
		),
	);
	return read.flatMap((r) => (r.status === "fulfilled" ? [r.value.body] : []));
}

/** Without what follows a person around: the campaign, the click. */
export function cleanAddress(address: string): string {
	const url = new URL(address);
	for (const key of [...url.searchParams.keys()])
		if (
			/^(utm_|mc_|pk_|gclid|gbraid|wbraid|fbclid|msclkid|ttclid|igsh|ref$|srsltid|_gl$)/i.test(
				key,
			)
		)
			url.searchParams.delete(key);
	url.hash = "";
	return url.href;
}

// ---------- Reading the HTML ----------
//
// A page may be written to keep the server busy, and one process answers everyone. So the page is walked once, from its
// start to its end, and never searched again from a place already passed; no text meets a regular expression before it
// is cut; and there is a most of everything that is read.

const READS = {
	/** characters of one tag, and of one text */
	tag: 4000,
	text: 4000,
	/** characters of JSON-LD in one page */
	json: 1_500_000,
	/** blocks of JSON-LD: one that is wrong costs more than its size */
	blocks: 200,
	metas: 500,
	/** objects in the JSON-LD, variants of one piece, pictures it names */
	objects: 5000,
	variants: 400,
	pictures: 20,
} as const;

const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	eacute: "é",
	egrave: "è",
	agrave: "à",
	euro: "€",
};
const char = (code: number) =>
	code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
const decode = (s: string) =>
	s
		.slice(0, READS.text)
		.replace(/&#x([0-9a-f]{1,8});/gi, (_, h: string) =>
			char(Number.parseInt(h, 16)),
		)
		.replace(/&#(\d{1,8});/g, (_, d: string) => char(Number(d)))
		.replace(
			/&([a-z]{1,8});/gi,
			(all, n: string) => NAMED[n.toLowerCase()] ?? all,
		);

/** One line of plain words, whatever it came as. */
const line = (x: unknown, max: number): string =>
	typeof x === "string" || typeof x === "number"
		? storable(decode(String(x)))
				.replace(/<[^<>]*>/g, " ")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, max)
				.trim()
		: "";

type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null;
const many = (x: unknown): unknown[] =>
	Array.isArray(x) ? x : x === undefined || x === null ? [] : [x];
const nodes = (x: unknown) => many(x).slice(0, READS.variants).filter(isNode);
const typeIs = (n: Node, name: string) =>
	many(n["@type"])
		.slice(0, 10)
		.some(
			(t) =>
				typeof t === "string" &&
				t.slice(0, 200).replace(/^.*[/#:]/, "") === name,
		);
const nameIn = (x: unknown, max: number) =>
	line(isNode(x) ? (x.name ?? x["@id"]) : x, max);

/** Every object of the JSON-LD of a page, at any depth that a shop uses. */
function* objects(x: unknown, depth = 0): Generator<Node> {
	if (depth > 6) return;
	if (Array.isArray(x)) {
		for (const y of x) if (isNode(y)) yield* objects(y, depth + 1);
	} else if (isNode(x)) {
		yield x;
		for (const key of [
			"@graph",
			"mainEntity",
			"mainEntityOfPage",
			"itemListElement",
			"item",
		])
			if (x[key]) yield* objects(x[key], depth + 1);
	}
}

/** The value of an attribute of a tag, quoted or not. */
function attribute(tag: string, name: string): string | null {
	const m = new RegExp(
		`[\\s"'/]${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
		"i",
	).exec(tag);
	return m ? decode(m[1] ?? m[2] ?? m[3] ?? "") : null;
}

/** What the page says for machines: the objects of its JSON-LD and its meta tags. */
function walk(html: string): { all: Node[]; metas: Map<string, string[]> } {
	const all: Node[] = [];
	const metas = new Map<string, string[]>();
	let json = 0;
	let blocks = 0;
	let tags = 0;
	const opens = /<(script|meta)(?=[\s/>])/gi;
	const closes = /<\/script/gi;
	for (let m = opens.exec(html); m; m = opens.exec(html)) {
		const end = html.indexOf(">", m.index);
		if (end < 0) break;
		opens.lastIndex = end + 1;
		const tag = html.slice(m.index, Math.min(end, m.index + READS.tag));
		if (m[1]?.toLowerCase() === "meta") {
			if (++tags > READS.metas) continue;
			const key = (
				attribute(tag, "property") ?? attribute(tag, "name")
			)?.toLowerCase();
			const value = attribute(tag, "content");
			if (key && value) metas.set(key, [...(metas.get(key) ?? []), value]);
			continue;
		}
		closes.lastIndex = end;
		const close = closes.exec(html);
		if (!close) break;
		opens.lastIndex = close.index;
		if (attribute(tag, "type")?.toLowerCase() !== "application/ld+json")
			continue;
		json += close.index - end;
		if (json > READS.json || ++blocks > READS.blocks) break;
		try {
			const text = html
				.slice(end + 1, close.index)
				.replace(/^\s*<!--|<!\[CDATA\[|\]\]>/g, "")
				.trim()
				.replace(/-->$/, "");
			for (const x of objects(JSON.parse(text))) {
				if (all.length >= READS.objects) break;
				all.push(x);
			}
		} catch {
			// a shop that writes its own data wrong: the other blocks still count
		}
	}
	return { all, metas };
}

/** 89, "89.00", "1 299,50", "1.299,50 €": the last comma or dot with one or two figures after it is the decimal. */
export function amountOf(x: unknown): number | null {
	const s = line(x, 40).replace(/[^\d.,]/g, "");
	if (!/\d/.test(s)) return null;
	const cut = /[.,](\d{1,2})$/.exec(s);
	const n = cut
		? Number(`${s.slice(0, cut.index).replace(/[.,]/g, "")}.${cut[1]}`)
		: Number(s.replace(/[.,]/g, ""));
	return Number.isFinite(n) && n > 0 && n < 1_000_000 ? n : null;
}
const currencyOf = (x: unknown) => {
	const c = line(x, 8).toUpperCase();
	return /^[A-Z]{3}$/.test(c) ? c : undefined;
};
const stockOf = (x: unknown): SizeStock => {
	const s = line(x, 100);
	if (/OutOfStock|SoldOut|Discontinued/i.test(s)) return "out";
	if (/LimitedAvailability/i.test(s)) return "low";
	return /InStock|OnlineOnly|PreOrder|BackOrder/i.test(s)
		? "in_stock"
		: "unknown";
};

/** Words of a kind of clothes, in the languages of most shops, the narrow ones first. */
const KINDS: [CategoryId, RegExp][] = [
	[
		"shoes",
		/\b(shoes?|sneakers?|trainers|boots?|loafers?|sandals?|heels|derb(?:y|ies)|oxfords|ballerinas|mules|chaussures?|baskets|bottines?|bottes|mocassins?|sandales?|escarpins?|schuhe?|stiefel|zapatos|zapatillas|botas|scarpe|stivali)\b/,
	],
	[
		"dresses",
		/\b(dress(?:es)?(?! (?:shirts?|pants|trousers|shoes))|gown|jumpsuit|robes?|combinaison|kleid(?:er)?|vestidos?|abiti?)\b/,
	],
	["skirts", /\b(skirts?|jupes?|faldas?|gonn[ae])\b/],
	[
		"coats",
		/\b(coats?|overcoat|parka|trench|peacoat|duffle|manteaux?|mantel|abrigos?|cappott[oi])\b/,
	],
	[
		"jackets",
		/\b(jackets?|blazers?|bomber|gilet|vest|windbreaker|puffer|overshirt|vestes?|blousons?|doudoune|jacke|chaquetas?|giacc(?:a|he))\b/,
	],
	[
		"trousers",
		/\b(trousers|pants|jeans?|chinos?|leggings?|joggers?|shorts?|sweatpants|pantalons?|hosen?|pantalones|pantaloni|vaqueros)\b/,
	],
	[
		"knits",
		/\b(knit(?:wear|ted)?|sweaters?|jumpers?|cardigans?|pullovers?|sweatshirts?|hoodies?|turtleneck|roll ?neck|fleece|pulls?|gilet en maille|maille|pullunder|strick\w*|maglion[ei])\b/,
	],
	[
		"tees",
		/\b(t-?shirts?|tees?|tank|polos?|top|debardeur|camisetas?|magliett[ae])\b/,
	],
	[
		"shirts",
		/\b(shirts?|blouses?|chemises?|chemisiers?|hemd(?:en)?|blusas?|camisas?|camici[ae])\b/,
	],
];
/** The kind of clothes a text speaks of: a "shirt dress" is a dress, a "knit polo" a knit. */
export function categoryOf(text: string): CategoryId | undefined {
	const s = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
	for (const [category, words] of KINDS) if (words.test(s)) return category;
	return undefined;
}

type Read = Omit<PageRead, "url">;

/** Exported for the tests: the HTML of a page, and the address it came from. */
export function readHtml(html: string, base: string): Read {
	const { all, metas: meta } = walk(html);
	const first = (...keys: string[]) => {
		for (const k of keys) {
			const v = meta.get(k)?.[0];
			if (v) return v;
		}
		return undefined;
	};
	const group = all.find((n) => typeIs(n, "ProductGroup"));
	const products = all.filter((n) => typeIs(n, "Product"));
	const variants = [
		...nodes(group?.hasVariant),
		...(products.length > 1 && group ? products : []),
	].slice(0, READS.variants);
	const product = group ?? products[0];
	const one = variants[0] ?? product;

	const offers = (n?: Node) =>
		nodes(n?.offers).flatMap((o) =>
			typeIs(o, "AggregateOffer") && nodes(o.offers).length
				? nodes(o.offers)
				: [o],
		);
	const offer = [...offers(product), ...offers(one)].find((o) =>
		amountOf(o.price ?? o.lowPrice ?? nodes(o.priceSpecification)[0]?.price),
	);
	const isPiece =
		product !== undefined || /product/.test(first("og:type") ?? "");

	const name =
		line(product?.name, 160) ||
		(isPiece || first("product:price:amount")
			? line(first("og:title", "twitter:title"), 160)
			: "");
	const colourName =
		nameIn(one?.color ?? product?.color, 60) ||
		line(first("product:color"), 60);
	const about = `${nameIn(product?.category, 200).replace(/[>/]/g, " ")} ${name}`;
	// the name knows better than the shelf of the shop
	const category =
		categoryOf(name) ??
		categoryOf(about) ??
		categoryOf(new URL(base).pathname.slice(0, 500).replace(/[-_/]/g, " "));

	const sizes: SizeEntry[] = [];
	for (const v of variants.length ? variants : nodes(product)) {
		const label = nameIn(v.size, 30);
		const colour = nameIn(v.color, 60);
		if (!label || sizes.length >= 60) continue;
		if (colourName && colour && colour !== colourName) continue;
		if (sizes.some((s) => s.label === label)) continue;
		const norm = category && normaliseSize(category, label);
		sizes.push({
			label,
			...(norm && norm !== label ? { norm } : {}),
			stock: stockOf(offers(v)[0]?.availability),
		});
	}

	const pictures = [
		...many(one?.image),
		...many(product?.image),
		...(meta.get("og:image:secure_url") ?? []),
		...(meta.get("og:image") ?? []),
	]
		.slice(0, READS.pictures)
		.flatMap((x) => {
			const at = isNode(x) ? (x.contentUrl ?? x.url) : x;
			if (typeof at !== "string" || at.length > READS.text) return [];
			try {
				const url = new URL(decode(at), base);
				return /^https?:$/.test(url.protocol) ? [url.href] : [];
			} catch {
				return [];
			}
		});

	const material = nameIn(product?.material ?? one?.material, 200);
	const brand =
		nameIn(product?.brand, 80) || line(first("product:brand", "og:brand"), 80);
	const price =
		amountOf(
			offer?.price ??
				offer?.lowPrice ??
				nodes(offer?.priceSpecification)[0]?.price,
		) ?? amountOf(first("product:price:amount", "og:price:amount"));
	const currency = currencyOf(
		offer?.priceCurrency ??
			nodes(offer?.priceSpecification)[0]?.priceCurrency ??
			first("product:price:currency", "og:price:currency"),
	);
	const visual =
		line(product?.description, 1200) ||
		(name ? line(first("og:description", "description"), 600) : "");

	const found: Found = { sizes };
	if (name) {
		found.name = name;
		if (category) found.category = category;
		if (brand) found.brand = brand;
		if (price !== null) found.price = price;
		if (price !== null && currency) found.currency = currency;
		if (material) found.material = material;
		if (visual) found.visual = visual;
		if (colourName) found.colour = { name: colourName, hex: null };
	}
	return { found, pictures: name ? [...new Set(pictures)] : [] };
}

/** "Shoes", for a sentence. */
export const slotLabel = (category: CategoryId) =>
	SLOTS[slotOf(category)].label;
