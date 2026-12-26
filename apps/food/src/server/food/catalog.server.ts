// The food catalogue: reading foods an owner may see (their custom foods, the global cache of Open Food
// Facts products and Ciqual), the barcode lookup with its cache, local and remote search, and the
// Ciqual import. The FoodService (core.server.ts) builds on these.

import { and, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";

import {
	foodServings,
	foods,
	foodUsage,
	remoteSearchCache,
	savedMeals,
} from "#/db/schema";
import { parseScan } from "#/food/barcode";
import type {
	BarcodeResult,
	Food,
	FoodHit,
	GenericFoodSource,
	Market,
	ProductSource,
} from "#/food/contract";
import { everydayFood } from "#/food/everyday";
import type { FoodLanguage } from "#/food/language";
import { CIQUAL_VOCABULARY, CIQUAL_VOCABULARY_EN } from "#/food/sources/ciqual";
import { alternatives } from "#/food/synonyms";
import {
	CUT_WORDS,
	plainBonus,
	queryKey,
	queryTokens,
	scoreMatch,
	stateBonus,
} from "#/food/text";

import { FoodError, isUnavailable } from "./errors";
import type { Db } from "./me";
import {
	type FoodPlus,
	type FoodInsert,
	type FoodRow,
	foodFromRow,
	hitFromFood,
	lastUseFromRow,
	namesOf,
	readNutrients,
	rowFromSourceFood,
	type ServingsRow,
	storeNutrients,
	type UsageRow,
} from "./rows";

const DAY_MS = 86_400_000;
/** A cached product older than this is refreshed in the background when read. */
export const PRODUCT_TTL_MS = 30 * DAY_MS;
/** A remote search is kept this long per normalised query. */
export const SEARCH_TTL_MS = DAY_MS;
/** Fewer local hits than this (and a query of 3 characters or more): ask the source too, when the
 * caller passed remote "auto". */
export const AUTO_REMOTE_BELOW = 5;
export const CIQUAL_VERSION_KEY = "food:ciqual_version";
/** The Ciqual import's transaction lock: two instances booting together import once. */
const CIQUAL_LOCK = 7_265_414;
/** A synonym rewrite ranks just under the words they typed, at equal match. */
const ALTERNATIVE_PENALTY = 0.05;
/** Above every other generic food, under what they ate lately (ORIGIN_BONUS). */
const USUAL_BONUS = 0.5;

export const UNAVAILABLE_MESSAGE =
	"Open Food Facts is not answering. Try again or add it from the label.";

/** Whose foods, and the language they read them in. */
export type Who = { owner: string; language: FoodLanguage };

export type CatalogDeps = {
	db: Db;
	who: Who;
	/** where they shop, and the language of the labels */
	market: Market;
	products: ProductSource;
	now: () => Date;
	/** where background work goes (a refresh after a read); tests collect and await it */
	background: (work: Promise<unknown>) => void;
};

/** Rows the owner may see: the global cache and their own foods. */
export const visibleTo = (owner: string) =>
	or(isNull(foods.owner), eq(foods.owner, owner)) as SQL;

/** The owner's house units and usage for these foods. */
async function extrasFor(db: Db, owner: string, ids: string[]) {
	if (ids.length === 0)
		return {
			servings: new Map<string, ServingsRow>(),
			usage: new Map<string, UsageRow>(),
		};
	const [s, u] = await Promise.all([
		db
			.select()
			.from(foodServings)
			.where(
				and(eq(foodServings.owner, owner), inArray(foodServings.foodId, ids)),
			),
		db
			.select()
			.from(foodUsage)
			.where(and(eq(foodUsage.owner, owner), inArray(foodUsage.foodId, ids))),
	]);
	return {
		servings: new Map(s.map((r) => [r.foodId, r])),
		usage: new Map(u.map((r) => [r.foodId, r])),
	};
}

export type LoadedFood = {
	food: FoodPlus;
	row: FoodRow;
	usage: UsageRow | null;
};

/** Foods by id as the owner sees them (house units merged), deleted ones included when asked. */
export async function loadFoods(
	db: Db,
	{ owner, language }: Who,
	ids: readonly string[],
	opts: { includeDeleted?: boolean } = {},
): Promise<Map<string, LoadedFood>> {
	const unique = [...new Set(ids)];
	const out = new Map<string, LoadedFood>();
	if (unique.length === 0) return out;
	const rows = await db
		.select()
		.from(foods)
		.where(and(inArray(foods.id, unique), visibleTo(owner)));
	const extra = await extrasFor(
		db,
		owner,
		rows.map((r) => r.id),
	);
	for (const row of rows) {
		if (row.deletedAt && !opts.includeDeleted) continue;
		out.set(row.id, {
			row,
			food: foodFromRow(row, extra.servings.get(row.id), language),
			usage: extra.usage.get(row.id) ?? null,
		});
	}
	return out;
}

/** One food the owner may log or read; FoodError not_found otherwise. */
export async function loadFood(
	db: Db,
	who: Who,
	id: string,
	opts: { includeDeleted?: boolean } = {},
): Promise<LoadedFood> {
	const found = (await loadFoods(db, who, [id], opts)).get(id);
	if (!found) throw new FoodError("not_found", "That food is gone.");
	return found;
}

/** A product found by a search, on top of the one already known: a search gives less than a scan, so what it
 * does not say stays as it was. */
export function keepKnown(found: FoodInsert, known: FoodRow): FoodInsert {
	const kept = {
		...found,
		brand: found.brand ?? known.brand,
		imageUrl: found.imageUrl ?? known.imageUrl,
		// it is not a full read: the product is still read again when that one is old
		fetchedAt: known.fetchedAt,
	};
	const values = {
		basis: known.basis,
		per100: known.per100,
		servings: known.servings,
		defaultServingId: known.defaultServingId,
		complete: known.complete,
		energyCheck: known.energyCheck,
		kcalOrigin: known.kcalOrigin,
		missingMacros: known.missingMacros,
	};
	if (known.complete && !found.complete) return { ...kept, ...values };
	if (known.basis !== found.basis) return kept;
	const { kcal, protein, carbs, fat, ...extras } = readNutrients(found.per100);
	const before = readNutrients(known.per100);
	const macros = { kcal, protein, carbs, fat };
	// an incomplete product stores what it does not know as 0
	if (!found.complete)
		for (const k of ["kcal", "protein", "carbs", "fat"] as const)
			macros[k] ||= before[k];
	for (const k of ["fiber", "sugars", "satFat", "salt"] as const)
		extras[k] ??= before[k];
	const label = (list: FoodInsert["servings"]) =>
		list?.some((s) => s.id === "serving") ?? false;
	return {
		...kept,
		per100: storeNutrients({ ...macros, ...extras }),
		// the portion of the label, when only the scan gave it
		...(label(known.servings) && !label(found.servings)
			? {
					servings: known.servings,
					defaultServingId: known.defaultServingId,
				}
			: {}),
	};
}

/** Stores (or refreshes) products from the source in the global cache. `searched`: they come from a search,
 * which never takes away what is known of a product. */
export async function cacheProducts(
	db: Db,
	list: Food[],
	now: Date,
	searched = false,
) {
	const ids = searched ? list.map((f) => f.id) : [];
	const known = new Map(
		(ids.length
			? await db.select().from(foods).where(inArray(foods.id, ids))
			: []
		).map((r) => [r.id, r]),
	);
	for (const food of list) {
		if (food.source !== "off") continue;
		const had = known.get(food.id);
		const read = rowFromSourceFood(food, now);
		const row = had ? keepKnown(read, had) : read;
		const { id: _id, owner: _owner, ...set } = row;
		await db
			.insert(foods)
			.values(row)
			.onConflictDoUpdate({ target: foods.id, set });
	}
}

// ---- barcode ----

export async function lookupBarcode(
	deps: CatalogDeps,
	raw: string,
): Promise<BarcodeResult> {
	const scan = parseScan(raw);
	if (!scan.ok) {
		if (scan.reason === "store_code" && "gtin" in scan)
			return { status: "store_code", barcode: String(scan.gtin) };
		return { status: "invalid", raw };
	}
	const gtin = scan.gtin;
	const { db, who, market } = deps;
	const { owner } = who;

	// 1. their own food with this barcode (a label typed by hand, a corrected product)
	const [mine] = await db
		.select({ id: foods.id })
		.from(foods)
		.where(
			and(
				eq(foods.owner, owner),
				eq(foods.barcode, gtin),
				isNull(foods.deletedAt),
			),
		)
		.orderBy(sql`${foods.updatedAt} desc`)
		.limit(1);
	if (mine) {
		const { food, usage } = await loadFood(db, who, mine.id);
		return food.complete
			? { status: "found", food, lastUse: lastUseFromRow(usage) }
			: { status: "incomplete", food };
	}

	// 2. the cache
	const id = `off:${gtin}`;
	const cached = (await loadFoods(db, who, [id])).get(id);
	if (cached) {
		const age = deps.now().getTime() - (cached.row.fetchedAt?.getTime() ?? 0);
		if (age > PRODUCT_TTL_MS)
			deps.background(
				refreshProduct(deps, gtin).catch((err) =>
					console.error(
						"[food] refresh failed",
						err instanceof Error ? err.message : err,
					),
				),
			);
		return cached.food.complete
			? {
					status: "found",
					food: cached.food,
					lastUse: lastUseFromRow(cached.usage),
				}
			: { status: "incomplete", food: cached.food };
	}

	// 3. the source
	let product: Food | null;
	try {
		product = await deps.products.product(gtin, market);
	} catch (err) {
		if (isUnavailable(err)) return { status: "unavailable", barcode: gtin };
		throw err;
	}
	if (!product) return { status: "not_found", barcode: gtin };
	await cacheProducts(
		db,
		[{ ...product, barcode: product.barcode ?? gtin }],
		deps.now(),
	);
	const { food, usage } = await loadFood(db, who, product.id);
	return food.complete
		? { status: "found", food, lastUse: lastUseFromRow(usage) }
		: { status: "incomplete", food };
}

/** Reads a product again from the source and updates the cache (a product gone stays as it was). */
export async function refreshProduct(deps: CatalogDeps, gtin: string) {
	try {
		const product = await deps.products.product(gtin, deps.market);
		if (product) await cacheProducts(deps.db, [product], deps.now());
	} catch (err) {
		if (!isUnavailable(err)) throw err;
	}
}

// ---- search ----

const ORIGIN_BONUS: Record<FoodHit["origin"], number> = {
	mine: 1,
	recent: 0.75,
	ciqual: 0,
	off_cache: -0.1,
	off_remote: -0.2,
};

/** Every word is the start of a word of `col`. */
const allWords = (
	col: SQL | typeof foods.searchText | typeof foods.searchTextEn,
	tokens: string[],
) =>
	and(
		...tokens.map(
			(t) => sql`(' ' || ${col}) like ${`% ${t.replace(/[\\%_]/g, "\\$&")}%`}`,
		),
	) as SQL;

/** Global rows read per query: a short word ("pa") matches thousands of Ciqual and cached products. The
 * cut comes after a cheap relevance order (globalOrder), never at random. */
export const GLOBAL_CANDIDATES = 600;

/** The order of the global candidates before the cut: the name starts with the first word typed, then
 * any word starts with the whole query, then the shortest texts (the generic "Riz blanc, cru" before
 * its long variants), then the id (stable). */
function globalOrder(tokens: string[]) {
	const esc = (t: string) => t.replace(/[\\%_]/g, "\\$&");
	const first = tokens[0] ?? "";
	const phrase = tokens.join(" ");
	const either = (test: (col: SQL) => SQL) =>
		sql`(${test(sql`${foods.searchText}`)} or coalesce(${test(sql`${foods.searchTextEn}`)}, false)) desc`;
	return [
		either((col) => sql`${col} like ${`${esc(first)}%`}`),
		either((col) => sql`(' ' || ${col}) like ${`% ${esc(phrase)}%`}`),
		sql`length(${foods.searchText})`,
		foods.id,
	];
}

/** The candidate rows for a query: every word starts a word of the food's search_text, in either language, or
 * of their own words for it (food_servings.search_text). Their own foods (custom
 * rows, and every food they have a layer on) are read without a cap, so the cap on the global rows never
 * drops one of them. */
async function candidates(db: Db, owner: string, tokens: string[]) {
	const theirLayer = db
		.select({ id: foodServings.foodId })
		.from(foodServings)
		.where(eq(foodServings.owner, owner));
	const theirWords = db
		.select({ id: foodServings.foodId })
		.from(foodServings)
		.where(
			and(
				eq(foodServings.owner, owner),
				allWords(sql`${foodServings.searchText}`, tokens),
			),
		);
	const matches = or(
		allWords(foods.searchText, tokens),
		allWords(foods.searchTextEn, tokens),
		inArray(foods.id, theirWords),
	) as SQL;
	const [their, global] = await Promise.all([
		db
			.select()
			.from(foods)
			.where(
				and(
					visibleTo(owner),
					isNull(foods.deletedAt),
					or(eq(foods.owner, owner), inArray(foods.id, theirLayer)),
					matches,
				),
			),
		db
			.select()
			.from(foods)
			.where(and(isNull(foods.owner), isNull(foods.deletedAt), matches))
			.orderBy(...globalOrder(tokens))
			.limit(GLOBAL_CANDIDATES),
	]);
	return [...their, ...global];
}

/** Foods in their saved meals: "their foods" in search, like their custom foods and house units. */
async function savedMealFoods(db: Db, owner: string): Promise<Set<string>> {
	const rows = await db
		.select({ items: savedMeals.items })
		.from(savedMeals)
		.where(and(eq(savedMeals.owner, owner), isNull(savedMeals.deletedAt)));
	return new Set(rows.flatMap((r) => r.items.map((i) => i.foodId)));
}

export type SearchOptions = {
	query: string;
	remote: boolean | "auto";
	limit?: number;
	weighMode: "raw" | "cooked";
};

export async function searchFoods(
	deps: CatalogDeps,
	q: SearchOptions,
): Promise<FoodHit[]> {
	const { db, who } = deps;
	const { owner, language } = who;
	const limit = q.limit ?? 25;
	const tokens = queryTokens(q.query);
	if (tokens.length === 0) return [];
	// the words they typed, then their rewrites ("blanc de poulet" is Ciqual's "poulet filet")
	// A rewrite has its own word count ("blanc de poulet" is 3 words, "poulet filet" 2): its score is
	// scaled to the typed count so both compare, then put just under at an equal match.
	const alts: { tokens: string[]; scale: number; penalty: number }[] = [];
	const seenAlt = new Set<string>();
	for (const [i, a] of alternatives(q.query).entries()) {
		const t = i === 0 ? tokens : queryTokens(a);
		const key = t.join(" ");
		if (t.length === 0 || seenAlt.has(key)) continue;
		seenAlt.add(key);
		alts.push({
			tokens: t,
			scale: tokens.length / t.length,
			penalty: i === 0 ? 0 : ALTERNATIVE_PENALTY,
		});
	}

	const byId = new Map<string, FoodRow>();
	for (const a of alts)
		for (const row of await candidates(db, owner, a.tokens))
			byId.set(row.id, row);
	// a cut word ("filet de cabillaud", "pavé de saumon", "aiguillettes de poulet"): the food without
	// the cut is always searched too, a little lower: one cached "Filets de saumon" product must not
	// hide every generic salmon
	const uncut = tokens.filter((t) => !CUT_WORDS.has(t));
	if (uncut.length > 0 && uncut.length < tokens.length) {
		alts.push({
			tokens: uncut,
			scale: tokens.length / uncut.length,
			penalty: ALTERNATIVE_PENALTY,
		});
		for (const row of await candidates(db, owner, uncut)) byId.set(row.id, row);
	}
	// the food everyone means by the word alone ("banana"): among the results, first of the generic ones
	const usual = everydayFood(q.query, q.weighMode);
	if (usual && !byId.has(usual)) {
		const [row] = await db
			.select()
			.from(foods)
			.where(and(eq(foods.id, usual), isNull(foods.deletedAt)));
		if (row) byId.set(row.id, row);
	}
	const rows = [...byId.values()];
	const [extra, inMeals] = await Promise.all([
		extrasFor(
			db,
			owner,
			rows.map((r) => r.id),
		),
		savedMealFoods(db, owner),
	]);
	// their corrected copy (same barcode) hides the product it corrects, local or remote
	const mineBarcodes = new Set(
		(
			await db
				.select({ barcode: foods.barcode })
				.from(foods)
				.where(
					and(
						eq(foods.owner, owner),
						isNull(foods.deletedAt),
						sql`${foods.barcode} is not null`,
					),
				)
		).map((r) => r.barcode as string),
	);
	const scored: { hit: FoodHit; score: number; words: number }[] = [];
	for (const row of rows) {
		if (row.source === "off" && row.barcode && mineBarcodes.has(row.barcode))
			continue;
		const own = extra.servings.get(row.id);
		const names = namesOf(row, language);
		let base: number | null = null;
		let baseTokens: string[] = tokens;
		for (const a of alts) {
			for (const { text, name, vocabulary } of [
				{ text: row.searchText, name: row.name, vocabulary: CIQUAL_VOCABULARY },
				{
					text: row.searchTextEn,
					name: row.nameEn,
					vocabulary: CIQUAL_VOCABULARY_EN,
				},
				{ text: own?.searchText, name: null, vocabulary: CIQUAL_VOCABULARY },
			]) {
				if (!text) continue;
				// words only inside parentheses ("(aliment moyen)", "Sandwich baguette (…)") score weak
				const m = scoreMatch(
					a.tokens,
					text,
					name,
					vocabulary,
					// "sans sucre ajouté" in the name or their short name for it holds for their words too
					own?.aka ? `${name ?? row.name}, ${own.aka}` : (name ?? row.name),
				);
				if (m === null) continue;
				const s = m * a.scale - a.penalty;
				if (base === null || s > base) {
					base = s;
					baseTokens = a.tokens;
				}
			}
		}
		if (row.id === usual) base = Math.max(base ?? 1, 1) + USUAL_BONUS;
		if (base === null) continue;
		const usage = extra.usage.get(row.id) ?? null;
		// "their foods": their custom foods, the foods they gave a portion or a state to, and every
		// food of their saved meals
		const origin: FoodHit["origin"] =
			row.owner === owner || own || inMeals.has(row.id)
				? "mine"
				: usage
					? "recent"
					: row.source === "ciqual"
						? "ciqual"
						: "off_cache";
		const food = foodFromRow(row, own, language);
		scored.push({
			// aka: their short display name, from their layer (foodFromRow); ownWords: their search words
			hit: {
				...hitFromFood(food, origin, lastUseFromRow(usage)),
				ownWords: own?.searchText ?? null,
			},
			score:
				base +
				ORIGIN_BONUS[origin] +
				// at equal relevance, the state they weigh in comes first
				stateBonus(food.state, q.weighMode) +
				// and the plain item before its variants ("Poulet, viande crue" before "Poulet, pilon cru")
				Math.max(
					plainBonus(baseTokens, names.name),
					plainBonus(baseTokens, names.otherName),
				) +
				Math.min(usage?.count ?? 0, 20) * 0.02,
			words: row.searchText.split(" ").length,
		});
	}
	// a Ciqual food with no values yet ("No values yet") cannot be logged: after every other hit
	const empty = (h: FoodHit) => (h.source === "ciqual" && !h.complete ? 1 : 0);
	scored.sort(
		(a, b) =>
			empty(a.hit) - empty(b.hit) ||
			b.score - a.score ||
			a.words - b.words ||
			a.hit.name.localeCompare(b.hit.name, language) ||
			(a.hit.id < b.hit.id ? -1 : 1),
	);
	const local = scored.map((s) => s.hit);

	// remote: true asks the source; false never does (the screens while they type); "auto" asks it only
	// when the local hits are thin
	const askRemote =
		q.remote === true ||
		(q.remote === "auto" &&
			local.filter((h) => h.complete).length < AUTO_REMOTE_BELOW &&
			q.query.trim().length >= 3);
	if (!askRemote) return local.slice(0, limit);

	let remote: FoodHit[] = [];
	try {
		remote = await remoteHits(deps, q.query, tokens);
	} catch (err) {
		if (!isUnavailable(err)) throw err;
		// asked for explicitly: say so; asked automatically: the local hits are the answer
		if (q.remote === true)
			throw new FoodError("unavailable", UNAVAILABLE_MESSAGE);
	}
	const seen = new Set(local.map((h) => h.id));
	const merged = [...local];
	for (const h of remote) {
		if (seen.has(h.id) || mineBarcodes.has(h.id.slice(4))) continue;
		seen.add(h.id);
		merged.push(h);
	}
	return merged.slice(0, Math.max(limit, Math.min(local.length, limit) + 10));
}

/** Open Food Facts hits for a query, from the 24 h cache or the source (stored as they come). */
async function remoteHits(
	deps: CatalogDeps,
	query: string,
	tokens: string[],
): Promise<FoodHit[]> {
	const { db, who, market } = deps;
	const key = [
		market.country ?? "world",
		market.language,
		queryKey(query) || tokens.join(" "),
	].join("|");
	const now = deps.now();
	const [cached] = await db
		.select()
		.from(remoteSearchCache)
		.where(eq(remoteSearchCache.queryKey, key));
	let ids: string[];
	if (cached && now.getTime() - cached.fetchedAt.getTime() < SEARCH_TTL_MS) {
		ids = cached.foodIds;
	} else {
		const found = (await deps.products.search(query, 20, market)).filter(
			(f) => f.source === "off",
		);
		await cacheProducts(db, found, now, true);
		ids = found.map((f) => f.id);
		await db
			.insert(remoteSearchCache)
			.values({ queryKey: key, foodIds: ids, fetchedAt: now })
			.onConflictDoUpdate({
				target: remoteSearchCache.queryKey,
				set: { foodIds: ids, fetchedAt: now },
			});
	}
	const loaded = await loadFoods(db, who, ids);
	const out: FoodHit[] = [];
	for (const id of ids) {
		const f = loaded.get(id);
		if (f) out.push(hitFromFood(f.food, "off_remote", lastUseFromRow(f.usage)));
	}
	return out;
}

// ---- Ciqual ----

/** The frame's table of small server state (server.tables.appMeta): it keeps the version imported. */
export type AppMeta = NonNullable<Db["_"]["fullSchema"]>["appMeta"];

async function importedVersion(db: Db, meta: AppMeta) {
	const [row] = await db
		.select({ value: meta.value })
		.from(meta)
		.where(eq(meta.key, CIQUAL_VERSION_KEY));
	return row?.value ?? null;
}

/** Loads every Ciqual food when the version differs from the one stored, in one transaction under an
 * advisory lock: the version is read again inside it, so two instances booting together import once.
 * Foods no longer in the source are marked deleted, never removed (entries and meals point at them).
 * Returns the number of foods written (0 when already up to date). */
export async function seedCiqual(
	db: Db,
	source: GenericFoodSource,
	meta: AppMeta,
	now = new Date(),
): Promise<number> {
	// the cheap check first: on every boot but the one after a new version, nothing to lock
	if ((await importedVersion(db, meta)) === source.version) return 0;
	const all = source.all().filter((f) => f.source === "ciqual");
	const written = await db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(${CIQUAL_LOCK})`);
		if ((await importedVersion(tx as unknown as Db, meta)) === source.version)
			return 0;
		const ids = new Set(all.map((f) => f.id));
		for (let i = 0; i < all.length; i += 250) {
			const batch = all.slice(i, i + 250).map((f) => ({
				...rowFromSourceFood(f, now),
				source: "ciqual" as const,
				fetchedAt: null,
			}));
			await tx
				.insert(foods)
				.values(batch)
				.onConflictDoUpdate({
					target: foods.id,
					set: {
						name: sql`excluded.name`,
						nameEn: sql`excluded.name_en`,
						brand: sql`excluded.brand`,
						basis: sql`excluded.basis`,
						per100: sql`excluded.per100`,
						servings: sql`excluded.servings`,
						defaultServingId: sql`excluded.default_serving_id`,
						complete: sql`excluded.complete`,
						energyCheck: sql`excluded.energy_check`,
						state: sql`excluded.state`,
						kcalOrigin: sql`excluded.kcal_origin`,
						missingMacros: sql`excluded.missing_macros`,
						searchText: sql`excluded.search_text`,
						searchTextEn: sql`excluded.search_text_en`,
						updatedAt: sql`excluded.updated_at`,
						deletedAt: sql`null`,
					},
				});
		}
		const existing = await tx
			.select({ id: foods.id })
			.from(foods)
			.where(and(eq(foods.source, "ciqual"), isNull(foods.deletedAt)));
		const gone = existing.map((r) => r.id).filter((id) => !ids.has(id));
		if (gone.length)
			await tx
				.update(foods)
				.set({ deletedAt: now })
				.where(inArray(foods.id, gone));
		const value = source.version;
		await tx
			.insert(meta)
			.values({ key: CIQUAL_VERSION_KEY, value, updatedAt: now })
			.onConflictDoUpdate({
				target: meta.key,
				set: { value, updatedAt: now },
			});
		return all.length;
	});
	if (written) console.log(`[food] Ciqual ${source.version}: ${written} foods`);
	return written;
}
