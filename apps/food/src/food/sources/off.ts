// Open Food Facts behind ProductSource.
//
//   product:  GET https://world.openfoodfacts.org/api/v2/product/{gtin}.json?fields=...
//             v2 is marked deprecated in favour of v3 (/api/v3/product/{code}); it answers, and this file is
//             the only place that knows, so moving to v3 changes nothing outside it.
//   search:   GET https://search.openfoodfacts.org/search?q=...&langs=en&page_size=...&fields=...  (search-a-licious;
//             the legacy cgi/search.pl answers an HTML "temporarily unavailable" page). The shops of the person's
//             country: q carries the filter countries:"en:<country>". A filter it does not know is refused
//             (HTTP 400) and a product of another country is not found: the words are then asked once more,
//             alone. A hit may lack
//             the serving or product_quantity: the same normaliser falls back on the free text `quantity`.
// A product's name is read in the person's language when the label has it, else in the label's own.
// Data licence: ODbL (attribution in index.ts). User-Agent: "Lifewright/<version>", never an address nor a
// name. Names and brands are public contributions: untrusted text, trimmed and capped here, wrapped by the
// MCP layer. Nothing is ever written back to Open Food Facts.
//
// Errors: not found (HTTP 404 or status 0) -> null. Local limiter full, HTML page, 429, 5xx, other HTTP errors,
// timeout, network failure, unreadable JSON -> SourceUnavailable (retryAfterSeconds from Retry-After when given).

import { parseScan } from "../barcode";
import {
	type Basis,
	type Food,
	type Market,
	type ProductSource,
	type Serving,
	SourceUnavailable,
} from "../contract";
import { finishNutrients, toAmount } from "./food";
import type { OutboundLimiter } from "./limiter";

export const OFF_PRODUCT_URL = "https://world.openfoodfacts.org/api/v2/product";
export const OFF_SEARCH_URL = "https://search.openfoodfacts.org/search";

/** The language of a market, as Open Food Facts writes it in a field name ("pt" from "pt-BR"). */
const langOf = (market?: Market): string => {
	const lang = (market?.language ?? "en").toLowerCase().split("-")[0] ?? "";
	return /^[a-z]{2,3}$/.test(lang) ? lang : "en";
};

/** Only what the normaliser reads, the names in this language. */
export const offFields = (market?: Market) =>
	[
		"code",
		"product_name",
		`product_name_${langOf(market)}`,
		`generic_name_${langOf(market)}`,
		"brands",
		"quantity",
		"product_quantity",
		"product_quantity_unit",
		"serving_size",
		"serving_quantity",
		"nutrition_data_per",
		"nutriments",
		"image_front_small_url",
	].join(",");

/** A single portion pack (a 125 g pot, a 330 ml can) becomes a serving below this size, in g or ml. */
const PACK_MAX = 500;
const NAME_MAX = 200;
const BRAND_MAX = 100;
const LABEL_MAX = 60;

export const offUserAgent = (version: string) => `Lifewright/${version}`;

/** The fields of an Open Food Facts product we read (product read or search hit). All optional, all untrusted. */
export interface OffProduct {
	code?: unknown;
	product_name?: unknown;
	/** the names by language */
	[name: `product_name_${string}` | `generic_name_${string}`]: unknown;
	brands?: unknown;
	quantity?: unknown;
	product_quantity?: unknown;
	product_quantity_unit?: unknown;
	serving_size?: unknown;
	serving_quantity?: unknown;
	nutrition_data_per?: unknown;
	nutriments?: Record<string, unknown>;
	image_front_small_url?: unknown;
}

// ---------------------------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------------------------

const text = (v: unknown, max: number): string | null => {
	if (typeof v !== "string") return null;
	// control characters out, whitespace collapsed
	const s = v
		.replace(/[\p{Cc}\p{Cf}]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	return s === "" ? null : s.slice(0, max);
};

export function offName(p: OffProduct, market?: Market): string | null {
	const lang = langOf(market);
	return (
		text(p[`product_name_${lang}`], NAME_MAX) ??
		text(p.product_name, NAME_MAX) ??
		text(p[`generic_name_${lang}`], NAME_MAX)
	);
}

/** The countries Open Food Facts names otherwise than the runtime, from its own list of countries
 * (static.openfoodfacts.org/data/taxonomies/countries.json, read on 26/12/2026). */
const OFF_COUNTRY: Record<string, string> = {
	AG: "antigua-and-barbuda",
	AQ: "antarctic",
	BA: "bosnia-and-herzegovina",
	BL: "saint-barthelemy",
	BS: "the-bahamas",
	CD: "democratic-republic-of-the-congo",
	CG: "republic-of-the-congo",
	CZ: "czech-republic",
	FM: "federated-states-of-micronesia",
	GS: "south-georgia-and-the-south-sandwich-islands",
	HK: "hong-kong",
	HM: "heard-island-and-mcdonald-islands",
	KN: "saint-kitts-and-nevis",
	LC: "saint-lucia",
	MF: "saint-martin",
	MM: "myanmar",
	MO: "macau",
	PM: "saint-pierre-and-miquelon",
	PN: "pitcairn",
	PS: "state-of-palestine",
	SH: "saint-helena",
	SJ: "svalbard-and-jan-mayen",
	ST: "sao-tome-and-principe",
	SZ: "swaziland",
	TC: "turks-and-caicos-islands",
	TF: "french-southern-and-antarctic-lands",
	TR: "turkey",
	TT: "trinidad-and-tobago",
	UM: "united-states-minor-outlying-islands",
	VC: "saint-vincent-and-the-grenadines",
	VI: "virgin-islands-of-the-united-states",
	WF: "wallis-and-futuna",
};

/** The filter on what the shops of a country sell ("GB" -> countries:"en:united-kingdom"),
 * empty for a country the runtime cannot name. */
export function countryFilter(country: string | null | undefined): string {
	if (!country || !/^[A-Za-z]{2}$/.test(country)) return "";
	const code = country.toUpperCase();
	const known = OFF_COUNTRY[code];
	if (known) return `countries:"en:${known}"`;
	const name = new Intl.DisplayNames(["en"], { type: "region" }).of(code);
	if (!name || name === code) return "";
	const tag = name
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.toLowerCase()
		.replace(/[^a-z]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `countries:"en:${tag}"`;
}

export function offBrand(p: OffProduct): string | null {
	const first = Array.isArray(p.brands)
		? p.brands.find((b) => text(b, BRAND_MAX))
		: typeof p.brands === "string"
			? p.brands.split(",")[0]
			: null;
	// a search hit names the language first, "xx" for none: "xx:Oatly"
	return (
		text(first, BRAND_MAX + 3)
			?.replace(/^[a-z]{2}:\s*/, "")
			.slice(0, BRAND_MAX) || null
	);
}

type Unit = "g" | "ml";
interface Amount {
	amount: number;
	unit: Unit;
}

const UNIT_FACTOR: Record<string, { unit: Unit; factor: number }> = {
	g: { unit: "g", factor: 1 },
	gr: { unit: "g", factor: 1 },
	grs: { unit: "g", factor: 1 },
	kg: { unit: "g", factor: 1000 },
	mg: { unit: "g", factor: 0.001 },
	ml: { unit: "ml", factor: 1 },
	cl: { unit: "ml", factor: 10 },
	dl: { unit: "ml", factor: 100 },
	l: { unit: "ml", factor: 1000 },
};

const AMOUNT = String.raw`(\d+(?:[.,]\d+)?)\s*(kg|grs|gr|g|mg|ml|cl|dl|l)(?![\p{L}])`;

/** "1,5 kg" or "1.5 kg" -> 1500 g, "33 cl" -> 330 ml; the first amount found in the text. */
export function parseAmount(s: unknown): Amount | null {
	if (typeof s !== "string") return null;
	const m = new RegExp(AMOUNT, "iu").exec(s);
	if (!m) return null;
	const u = UNIT_FACTOR[m[2].toLowerCase()];
	const n = Number(m[1].replace(",", ".")) * u.factor;
	return n > 0 ? { amount: n, unit: u.unit } : null;
}

/** "4 x 125 g", "6x1l", "2 * 140g" -> one unit of the multipack, with the count. */
export function parseMultipack(
	s: unknown,
): (Amount & { count: number }) | null {
	if (typeof s !== "string") return null;
	const m = new RegExp(String.raw`(\d+)\s*[x×*]\s*${AMOUNT}`, "iu").exec(s);
	if (!m) return null;
	const count = Number(m[1]);
	const u = UNIT_FACTOR[m[3].toLowerCase()];
	const n = Number(m[2].replace(",", ".")) * u.factor;
	return count >= 2 && n > 0 ? { count, amount: n, unit: u.unit } : null;
}

const unitOf = (v: unknown): Unit | null => {
	if (typeof v !== "string") return null;
	return UNIT_FACTOR[v.trim().toLowerCase()]?.unit ?? null;
};

/** The whole pack, in g or ml: product_quantity (OFF stores it in g or ml) else the `quantity` text. */
function packAmount(p: OffProduct): Amount | null {
	const n = toAmount(p.product_quantity);
	const unit = unitOf(p.product_quantity_unit);
	if (n !== null && n > 0)
		return { amount: n, unit: unit ?? parseAmount(p.quantity)?.unit ?? "g" };
	return parseAmount(p.quantity);
}

/** What the per 100 figures are per: `nutrition_data_per` when it says "100g" or "100ml" (an ice
 * cream sold in ml is labelled per 100 g), else the pack's unit (a drink in ml: per 100 ml). */
export function offBasis(p: OffProduct): Basis {
	const per =
		typeof p.nutrition_data_per === "string"
			? p.nutrition_data_per.replace(/\s+/g, "").toLowerCase()
			: null;
	if (per === "100g") return "100g";
	if (per === "100ml") return "100ml";
	const unit = unitOf(p.product_quantity_unit) ?? parseAmount(p.quantity)?.unit;
	return unit === "ml" ? "100ml" : "100g";
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);

function servingLabel(size: string | null, amount: number, unit: Unit): string {
	const plain = `${fmt(amount)} ${unit}`;
	if (size === null || new RegExp(`^${AMOUNT}$`, "iu").test(size))
		return `1 serving (${plain})`;
	// "1 can (330 ml)" or "1 portion (170 g)" already say the amount; "2 biscuits" does not
	return new RegExp(AMOUNT, "iu").test(size) ? size : `${size} (${plain})`;
}

export function offServings(
	p: OffProduct,
	basis: Basis,
): { servings: Serving[]; defaultServingId: string | null } {
	const servings: Serving[] = [];
	const baseUnit: Unit = basis === "100ml" ? "ml" : "g";
	const size = text(p.serving_size, LABEL_MAX);
	const servingQty =
		toAmount(p.serving_quantity) ??
		(size ? (parseAmount(size)?.amount ?? null) : null);
	if (servingQty !== null && servingQty > 0 && servingQty < 5000)
		servings.push({
			id: "serving",
			label: servingLabel(size, servingQty, baseUnit),
			amount: servingQty,
		});

	const pack = packAmount(p);
	const multi = parseMultipack(p.quantity);
	const already = (amount: number) =>
		servings.some((s) => Math.abs(s.amount - amount) < 0.5);
	if (multi && multi.amount < PACK_MAX && !already(multi.amount)) {
		servings.push({
			id: "unit",
			label: `1 unit (${fmt(multi.amount)} ${baseUnit})`,
			amount: multi.amount,
		});
	} else if (
		!multi &&
		pack &&
		pack.amount < PACK_MAX &&
		!already(pack.amount)
	) {
		servings.push({
			id: "pack",
			label: `1 pack (${fmt(pack.amount)} ${baseUnit})`,
			amount: pack.amount,
		});
	}
	return {
		servings,
		defaultServingId: servings.some((s) => s.id === "serving")
			? "serving"
			: null,
	};
}

/**
 * Per 100 g or 100 ml, "as sold" values only. `*_prepared` values (cooked fries, a made up powder) are ignored:
 * they weigh what comes out of the pack. When only per serving values exist, they are brought back to 100.
 */
function offNutrients(p: OffProduct) {
	const n = p.nutriments ?? {};
	const servingQty = toAmount(p.serving_quantity);
	const has100 = [
		"proteins",
		"carbohydrates",
		"fat",
		"energy-kcal",
		"energy",
	].some((k) => toAmount(n[`${k}_100g`]) !== null);
	const scale =
		!has100 && servingQty !== null && servingQty > 0 ? 100 / servingQty : null;
	const read = (key: string): number | null => {
		const v = toAmount(n[`${key}_100g`]);
		if (v !== null || scale === null) return v;
		const s = toAmount(n[`${key}_serving`]);
		return s === null ? null : s * scale;
	};
	return finishNutrients({
		kcal: read("energy-kcal"),
		kj: read("energy-kj") ?? read("energy"), // energy_100g is always kJ
		protein: read("proteins"),
		carbs: read("carbohydrates"),
		fat: read("fat"),
		fiber: read("fiber"),
		sugars: read("sugars"),
		satFat: read("saturated-fat"),
		salt: read("salt"),
		alcohol: read("alcohol"),
	});
}

/** The only hosts an OFF image may come from: the product name and fields are untrusted, so an
 * arbitrary URL would let a product track whoever opens it. */
const OFF_IMAGE_HOSTS = new Set([
	"images.openfoodfacts.org",
	"static.openfoodfacts.org",
]);

/** The URL when it is https on an Open Food Facts image host, else null. */
export function offImageUrl(raw: string | null): string | null {
	if (raw === null) return null;
	try {
		const u = new URL(raw);
		return u.protocol === "https:" &&
			OFF_IMAGE_HOSTS.has(u.hostname) &&
			u.username === "" &&
			u.password === "" &&
			u.port === ""
			? u.href
			: null;
	} catch {
		return null;
	}
}

/** An Open Food Facts product (already known to exist) to a Food. gtin is the normalised barcode. */
export function normaliseOffProduct(
	p: OffProduct,
	gtin: string,
	updatedAt: string,
	market?: Market,
): Food {
	const basis = offBasis(p);
	const { per100, complete, energyCheck } = offNutrients(p);
	const { servings, defaultServingId } = offServings(p, basis);
	const image = text(p.image_front_small_url, 500);
	return {
		id: `off:${gtin}`,
		source: "off",
		name: offName(p, market) ?? "Unnamed product",
		brand: offBrand(p),
		barcode: gtin,
		basis,
		per100,
		servings,
		defaultServingId,
		imageUrl: offImageUrl(image),
		complete,
		energyCheck,
		state: null,
		updatedAt,
	};
}

// ---------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------

export interface OffSourceOptions {
	fetch?: typeof fetch;
	userAgent: string;
	limiter: OutboundLimiter;
	timeoutMs?: number;
	now?: () => Date;
	productUrl?: string;
	searchUrl?: string;
}

/** Bodies above this are not read (a product is ~10 KB, a 50 hit search ~300 KB). */
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** A 429 without Retry-After closes the kind for this long. */
export const DEFAULT_429_SECONDS = 60;

/** The body as text, reading at most `max` bytes: beyond, the stream is cancelled and null returned. */
export async function readCapped(
	res: Response,
	max: number = MAX_BODY_BYTES,
): Promise<string | null> {
	const declared = Number(res.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > max) {
		await res.body?.cancel();
		return null;
	}
	if (!res.body) return "";
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(value, { stream: true });
	}
	return text + decoder.decode();
}

/** Retry-After as seconds, from "120" or an HTTP date. */
export function parseRetryAfter(v: string | null, now: Date): number | null {
	if (!v) return null;
	const s = v.trim();
	if (/^\d+$/.test(s)) return Number(s);
	const t = Date.parse(s);
	return Number.isNaN(t)
		? null
		: Math.max(0, Math.ceil((t - now.getTime()) / 1000));
}

/** Free text for the search-a-licious query: no query syntax (field:, quotes, groups, wildcards, -negation). */
export function cleanQuery(q: string): string {
	return q
		.replace(/[^\p{L}\p{N}\s'%.,]/gu, " ")
		.replace(/\b(AND|OR|NOT)\b/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 100);
}

export function createOffSource(opts: OffSourceOptions): ProductSource {
	const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
	const timeoutMs = opts.timeoutMs ?? 6000;
	const now = opts.now ?? (() => new Date());
	const productUrl = opts.productUrl ?? OFF_PRODUCT_URL;
	const searchUrl = opts.searchUrl ?? OFF_SEARCH_URL;

	async function getJson(
		url: string,
		kind: "product" | "search",
	): Promise<{ status: number; body: unknown }> {
		if (!opts.limiter.take(kind))
			throw new SourceUnavailable(
				"Open Food Facts rate limit reached, try again shortly",
				opts.limiter.retryAfterSeconds(kind),
			);
		// one deadline for the whole exchange, headers and body (AbortSignal.timeout would not cover a slow body
		// once headers are in, and its unref'd timer lets a test process exit mid wait)
		const ctrl = new AbortController();
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			ctrl.abort();
		}, timeoutMs);
		try {
			return await exchange(url, kind, ctrl.signal);
		} catch (e) {
			if (e instanceof SourceUnavailable) throw e;
			throw new SourceUnavailable(
				timedOut
					? "Open Food Facts did not answer in time"
					: "Open Food Facts is unreachable",
			);
		} finally {
			clearTimeout(timer);
		}
	}

	async function exchange(
		url: string,
		kind: "product" | "search",
		signal: AbortSignal,
	): Promise<{ status: number; body: unknown }> {
		const res = await doFetch(url, {
			headers: { "User-Agent": opts.userAgent, Accept: "application/json" },
			signal,
		});
		let retry = parseRetryAfter(res.headers.get("retry-after"), now());
		// OFF asked us to wait: no call of this kind goes out before then
		if (res.status === 429) retry ??= DEFAULT_429_SECONDS;
		if (retry !== null && retry > 0 && res.status !== 404 && !res.ok)
			opts.limiter.block(kind, retry);
		if (res.status === 404) {
			await res.body?.cancel();
			return { status: 404, body: null };
		}
		if (res.status === 400 && kind === "search") {
			await res.body?.cancel();
			return { status: 400, body: null };
		}
		if (!res.ok) {
			await res.body?.cancel();
			throw new SourceUnavailable(
				`Open Food Facts answered HTTP ${res.status}`,
				retry,
			);
		}
		const raw = await readCapped(res);
		if (raw === null)
			throw new SourceUnavailable("Open Food Facts answered too much data");
		const type = res.headers.get("content-type") ?? "";
		if (!type.includes("json") || raw.trimStart().startsWith("<"))
			throw new SourceUnavailable(
				"Open Food Facts answered a web page instead of data",
				retry,
			);
		try {
			return { status: res.status, body: JSON.parse(raw) };
		} catch {
			throw new SourceUnavailable("Open Food Facts answered unreadable data");
		}
	}

	return {
		async product(gtin: string, market?: Market): Promise<Food | null> {
			if (!/^\d{8,14}$/.test(gtin)) return null;
			const { status, body } = await getJson(
				`${productUrl}/${gtin}.json?fields=${offFields(market)}`,
				"product",
			);
			if (status === 404 || body === null || typeof body !== "object")
				return null;
			const b = body as { status?: unknown; product?: unknown };
			if (b.status !== 1 && b.status !== "1") return null;
			if (!b.product || typeof b.product !== "object") return null;
			return normaliseOffProduct(
				b.product as OffProduct,
				gtin,
				now().toISOString(),
				market,
			);
		},

		async search(
			query: string,
			limit: number,
			market?: Market,
		): Promise<Food[]> {
			const q = cleanQuery(query);
			if (q.length < 2) return [];
			const size = Math.max(1, Math.min(50, Math.floor(limit) || 1));
			const url = new URL(searchUrl);
			url.searchParams.set("langs", langOf(market));
			url.searchParams.set("page_size", String(size));
			url.searchParams.set("fields", offFields(market));
			const ask = (words: string) => {
				url.searchParams.set("q", words);
				return getJson(url.toString(), "search");
			};
			const foodsOf = (hits: unknown): Food[] => {
				if (!Array.isArray(hits)) return [];
				const at = now().toISOString();
				const seen = new Set<string>();
				const out: Food[] = [];
				for (const hit of hits as OffProduct[]) {
					if (!hit || typeof hit !== "object" || offName(hit, market) === null)
						continue;
					// the same normalisation as a scan; in-store codes and bad check digits are dropped
					const scan =
						typeof hit.code === "string" ? parseScan(hit.code) : null;
					if (!scan?.ok || seen.has(scan.gtin)) continue;
					seen.add(scan.gtin);
					out.push(normaliseOffProduct(hit, scan.gtin, at, market));
				}
				return out.slice(0, size);
			};
			const shops = countryFilter(market?.country);
			const read = async (words: string, last: boolean) => {
				const { status, body } = await ask(words);
				if (status === 400 && last)
					throw new SourceUnavailable("Open Food Facts answered HTTP 400");
				return foodsOf((body as { hits?: unknown } | null)?.hits);
			};
			const here = shops ? await read(`${q} ${shops}`, false) : [];
			return here.length > 0 ? here : read(q, true);
		},
	};
}
