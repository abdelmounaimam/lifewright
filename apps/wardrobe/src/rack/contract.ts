// What hangs on the rack: a piece, its colours, its photos, and the draft it is before it is kept. Types and
// limits for the service, the screens and the assistant's tools. No server code here: the browser reads this file.

import { isDay } from "@lifewright/app/dates";
import { z } from "zod";

import { storable } from "#/lib/plain";

import { SizeEntry } from "./sizes";

export * from "./sizes";

export const daySchema = z.string().refine(isDay, "A day is YYYY-MM-DD.");
export const idSchema = z
	.string()
	.min(1)
	.max(64)
	// what the database cannot hold names nothing
	.refine((s) => s === storable(s), "This is not an id.");

// ---------- Categories and slots ----------

export const CATEGORY_IDS = [
	"shoes",
	"trousers",
	"skirts",
	"dresses",
	"knits",
	"tees",
	"shirts",
	"coats",
	"jackets",
] as const;
export const CategoryId = z.enum(CATEGORY_IDS);
export type CategoryId = z.infer<typeof CategoryId>;

export const CATEGORY_LABEL: Record<CategoryId, string> = {
	shoes: "Shoes",
	trousers: "Trousers",
	skirts: "Skirts",
	dresses: "Dresses",
	knits: "Knits",
	tees: "T-shirts",
	shirts: "Shirts",
	coats: "Coats",
	jackets: "Jackets",
};

/** The five places of an outfit and what goes in each. Underwear and swimwear have none, on purpose. */
export const SLOTS = {
	shoes: { label: "Shoes", categories: ["shoes"], required: true },
	bottom: {
		label: "Bottom",
		categories: ["trousers", "skirts", "dresses"],
		required: true,
	},
	base: {
		label: "Base layer",
		categories: ["tees", "shirts"],
		required: false,
	},
	knit: { label: "Knit", categories: ["knits"], required: false },
	outer: {
		label: "Outerwear",
		categories: ["coats", "jackets"],
		required: false,
	},
} as const satisfies Record<
	string,
	{ label: string; categories: CategoryId[]; required: boolean }
>;
export type SlotId = keyof typeof SLOTS;
export const SLOT_IDS = Object.keys(SLOTS) as SlotId[];
export const SlotIdSchema = z.enum(SLOT_IDS as [SlotId, ...SlotId[]]);

export const slotOf = (category: CategoryId): SlotId =>
	SLOT_IDS.find((s) =>
		(SLOTS[s].categories as readonly CategoryId[]).includes(category),
	) as SlotId;

/** What a piece is for. Sport pieces share the same places. */
export const STYLES = ["casual", "gym"] as const;
export const Style = z.enum(STYLES);
export type Style = z.infer<typeof Style>;

// ---------- Photos ----------

/** The garment alone, on an invisible mannequin, worn by a model, or a close-up. */
export const PHOTO_KINDS = ["flat", "ghost", "worn", "detail"] as const;
export const PhotoKind = z.enum(PHOTO_KINDS);
export type PhotoKind = z.infer<typeof PhotoKind>;

/** A picture kept by the app. Its address, at the width a screen needs: `pictureUrl` of src/lib/pictures.ts. */
export const Picture = z.object({
	id: z.string(),
	w: z.number(),
	h: z.number(),
	/** a tiny blurred copy (base64 WebP, without the data: prefix), shown while the picture loads */
	blur: z
		.string()
		.regex(/^[\w+/=]*$/)
		.max(4000)
		.nullable(),
});
export type Picture = z.infer<typeof Picture>;

export const PiecePhoto = Picture.extend({
	kind: PhotoKind.nullable(),
	/** page: taken from the page of a shop, never shown to a stranger. person: their own photo or screenshot */
	from: z.enum(["page", "person"]),
});
export type PiecePhoto = z.infer<typeof PiecePhoto>;

/** Position of the photo to show first and to give to the image model: the garment alone before anything worn. */
export function bestPhoto(photos: Pick<PiecePhoto, "kind">[]): number {
	let best = 0;
	const rank = (i: number) => {
		const k = photos[i]?.kind;
		return k ? PHOTO_KINDS.indexOf(k) : 1.5;
	};
	for (let i = 1; i < photos.length; i++) if (rank(i) < rank(best)) best = i;
	return best;
}

// ---------- A piece ----------

const words = (max: number) => z.string().trim().max(max);
const amount = z.number().min(0).max(1_000_000);
const Currency = z.string().regex(/^[A-Z]{3}$/, "A currency is three letters.");
/** http or https and nothing else: an address is a link on a screen */
export const WebAddress = z.url({ protocol: /^https?$/ }).max(2000);

export const PieceColour = z.object({
	/** names the colour inside the piece ("navy", "09") */
	code: z.string().min(1).max(40),
	name: words(60).min(1),
	hex: z
		.string()
		.regex(/^#[0-9a-f]{6}$/i)
		.nullable(),
	/** null: the price of the piece */
	price: amount.nullable(),
	url: WebAddress.nullable(),
	/** empty: the photos of the first colour are shown, and the image model is told the colour in words */
	photos: z.array(PiecePhoto).max(8),
	/** as the page gave them, the day of `readDay`; empty when it gave none */
	sizes: z.array(SizeEntry).max(60),
});
export type PieceColour = z.infer<typeof PieceColour>;

const pieceShape = {
	category: CategoryId,
	name: words(160).min(1, "Give it a name."),
	brand: words(80),
	/** the tab it sits under in its slot: "Sneakers", "Jeans" */
	group: words(60),
	price: amount.nullable(),
	/** of the price; left out: the person's */
	currency: Currency.optional(),
	url: WebAddress.nullable(),
	material: words(200),
	fit: words(120),
	/** what the picture has to show: shape, collar, seams, details */
	visual: words(1200),
	style: Style,
	/** they own it already: it never enters the list to buy */
	owned: z.boolean(),
	note: words(500),
	/** the first one is the one shown */
	colours: z.array(PieceColour).min(1).max(24),
};

/** What a person or the assistant says about a piece; everything but the category, the name and a colour may be left out. */
export const PieceFields = z.object({
	...pieceShape,
	brand: pieceShape.brand.default(""),
	group: pieceShape.group.default(""),
	price: pieceShape.price.default(null),
	url: pieceShape.url.default(null),
	material: pieceShape.material.default(""),
	fit: pieceShape.fit.default(""),
	visual: pieceShape.visual.default(""),
	style: Style.default("casual"),
	owned: pieceShape.owned.default(false),
	note: pieceShape.note.default(""),
});
export type PieceFields = z.infer<typeof PieceFields>;
/** The same with the defaults left out. */
export type NewPiece = z.input<typeof PieceFields>;

/** Only what is sent changes: no default here. */
export const PieceChange = z.object(pieceShape).partial();
export type PieceChange = z.input<typeof PieceChange>;

export type Piece = PieceFields & {
	id: string;
	currency: string;
	/** when the price and the sizes were read or typed, YYYY-MM-DD */
	readDay: string;
	/** link: read from its page. picture: from a screenshot or a photo. typed: by hand. assistant */
	from: PieceSource;
	/** put away: kept, not shown on the rack */
	away: boolean;
	/** how many outfits have it: a piece in none is said */
	outfits: number;
	/** someone of the same copy who put it on this rack while dressing them */
	addedBy: string | null;
	/** may correct it, add a photo, remove it: its owner, and whoever added it while dressing them */
	mayChange: boolean;
	createdAt: string;
};
export const PIECE_SOURCES = ["link", "picture", "typed", "assistant"] as const;
export type PieceSource = (typeof PIECE_SOURCES)[number];

/** What a piece is in one of its colours: what a tile shows and what the image model gets. */
export type PieceInColour = PieceColour & {
	/** null only when neither the colour nor the piece has one */
	price: number | null;
	url: string | null;
	/** position in `photos` of the one to show first */
	ref: number;
	/** false: the photos are those of the first colour */
	ownPhotos: boolean;
	isDefault: boolean;
};

export function inColour(
	piece: Pick<Piece, "colours" | "price" | "url">,
	code?: string | null,
): PieceInColour {
	const first = piece.colours[0] as PieceColour;
	const c = piece.colours.find((x) => x.code === code) ?? first;
	const ownPhotos = c.photos.length > 0;
	const photos = ownPhotos ? c.photos : first.photos;
	return {
		...c,
		price: c.price ?? piece.price,
		url: c.url ?? piece.url,
		photos,
		ref: bestPhoto(photos),
		ownPhotos: ownPhotos || c === first,
		isDefault: c === first,
	};
}

/**
 * `of` someone they dress: what helps to dress them and no more. The notes are empty, the pieces put away are not here, a
 * piece that is owned already has no price nor link, and nothing says in how many outfits a piece is.
 */
export type Rack = {
	pieces: Piece[];
	/** the pieces put away, for the drawer */
	away: Piece[];
	/** whose rack it is, when it is not one's own (someone they dress) */
	of: { id: string; name: string } | null;
	/** the sizes the rack is read for */
	sizes: { top: string | null; trousers: string | null; shoeEu: string | null };
	/** currency of a price typed without one */
	currency: string;
	/** a screenshot can be read (there is a key for pictures) */
	reads: boolean;
};

// ---------- A draft: what was read, before it is kept ----------

/**
 * A piece read from a link or a picture, shown to be corrected. Nothing is on the rack before `keepDraft`. A draft
 * nobody keeps goes after a week, its pictures too.
 */
export type PieceDraft = {
	id: string;
	from: "link" | "picture";
	url: string | null;
	/** "example.com" */
	site: string | null;
	/** what was found; a field that was not found is left out, and the person fills it */
	found: Partial<PieceFields>;
	/** the pictures of the draft: from the page, or theirs. Some may be left out when it is kept */
	photos: PiecePhoto[];
	/** one sentence when the page or the picture could not be read: shown as it is, with "add a screenshot instead" */
	problem: string | null;
	/** the same address is already on the rack */
	already: { id: string; name: string } | null;
	/** what reading a picture cost, in dollars; 0 for a link */
	costUsd: number;
	createdAt: string;
};

export const KeepDraft = z.object({
	id: idSchema,
	piece: PieceFields,
	/** put it on the rack of someone they dress */
	forOwner: idSchema.optional(),
});

/** What reading the page of a piece again gave. */
export type ReadAgain = {
	piece: Piece;
	/** in words: "Price: 89 to 75", "Sizes"; empty: the page says the same */
	changed: string[];
	/** for Undo, with `changePiece`; null when nothing changed */
	before: PieceChange | null;
	/** the page could not be read: one sentence, and the piece stays as it was */
	problem: string | null;
};

export const RACK_LIMITS = {
	pieces: 600,
	photosPerPiece: 24,
	/** bytes of one picture sent */
	uploadBytes: 20_000_000,
	draftDays: 7,
} as const;
