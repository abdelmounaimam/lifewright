// An outfit: a piece in each place, laid flat until a picture of the person wearing it is made. Its views, its markers,
// the private collections, the list to buy.

import { z } from "zod";

import { agreedUsd, Quality } from "#/pictures/contract";
import type { FailureKind } from "#/pictures/failures";
import type { PersonMode } from "#/profile/contract";
import {
	type CategoryId,
	daySchema,
	idSchema,
	type PiecePhoto,
	type Picture,
	SLOT_IDS,
	SLOTS,
	type SlotId,
	SlotIdSchema,
} from "#/rack/contract";

export const Slots = z.object({
	shoes: idSchema.nullish(),
	bottom: idSchema.nullish(),
	base: idSchema.nullish(),
	knit: idSchema.nullish(),
	outer: idSchema.nullish(),
	/** the coat or jacket is worn open */
	outerOpen: z.boolean().default(true),
	/** the colour chosen in each place, by its code; left out: the first colour */
	colours: z
		.object({
			shoes: z.string().max(40).optional(),
			bottom: z.string().max(40).optional(),
			base: z.string().max(40).optional(),
			knit: z.string().max(40).optional(),
			outer: z.string().max(40).optional(),
		})
		.default({}),
});
export type Slots = z.infer<typeof Slots>;

/**
 * The places still to fill, in the order to fill them. A dress needs no top. `categoryOf` gives the category of a piece
 * by its id. The service refuses what this names, the screen shows it first.
 */
export function missingSlots(
	slots: Partial<Slots>,
	categoryOf: (id: string) => CategoryId | undefined,
): SlotId[] {
	const missing = SLOT_IDS.filter((s) => SLOTS[s].required && !slots[s]);
	const dress = slots.bottom && categoryOf(slots.bottom) === "dresses";
	if (!slots.base && !slots.knit && !dress) missing.push("base");
	return missing;
}
export const missingLabel = (slot: SlotId) =>
	slot === "base" ? "a base layer or a knit" : SLOTS[slot].label.toLowerCase();

export const Setting = z.enum(["studio", "street"]);
export type Setting = z.infer<typeof Setting>;
export const Angle = z.enum(["front", "three_quarter", "back"]);
export type Angle = z.infer<typeof Angle>;

/**
 * flat: kept without a picture. queued, then running, then done or failed. A flat or a failed one can be asked for
 * (`makePicture`), always by the person.
 */
export const OUTFIT_STATUSES = [
	"flat",
	"queued",
	"running",
	"done",
	"failed",
] as const;
export type OutfitStatus = (typeof OUTFIT_STATUSES)[number];
export const isBeingMade = (o: { status: OutfitStatus } | null | undefined) =>
	o?.status === "queued" || o?.status === "running";

export const Hotspot = z.object({
	pieceId: idSchema,
	/** 0 to 1, from the top left corner */
	x: z.number().min(0).max(1),
	y: z.number().min(0).max(1),
	/** placed by the person */
	manual: z.boolean().default(false),
});
export type Hotspot = z.infer<typeof Hotspot>;

/** A piece as it was when the outfit was made: which pieces are in a picture never changes afterwards. */
export type OutfitPiece = {
	slot: SlotId;
	pieceId: string;
	category: CategoryId;
	brand: string;
	name: string;
	/** the colour's code, name and swatch */
	colour: { code: string; name: string; hex: string | null };
	price: number | null;
	currency: string;
	url: string | null;
	photo: PiecePhoto | null;
	/** false: the photo shows another colour of the piece */
	ownPhoto: boolean;
	owned: boolean;
	/** still on the rack: false once it was removed */
	here: boolean;
};

export type Outfit = {
	id: string;
	createdAt: string;
	status: OutfitStatus;
	slots: Slots;
	pieces: OutfitPiece[];
	note: string;
	setting: Setting;
	angle: Angle;
	quality: Quality;
	/** the outfit it was made from: another view, a new take, a changed piece, or an outfit that was made flat */
	parentId: string | null;
	/** the place redrawn in the picture of the parent, the rest kept as it was */
	changedSlot: SlotId | null;
	/** the picture; its original for a download: `originalUrl` of src/lib/pictures.ts */
	picture: Picture | null;
	hotspots: Hotspot[];
	approved: boolean;
	liked: boolean;
	/** how the person was drawn; null for someone who dresses them, and before the picture */
	mode: PersonMode | null;
	/** queued: 1 is the next to start */
	place: number | null;
	startedAt: string | null;
	failure: { kind: FailureKind; title: string; message: string } | null;
	/** what was said before, and what was billed after */
	expectedUsd: number | null;
	costUsd: number;
	/** who made it, when it was someone who dresses the owner */
	styledBy: string | null;
	/** only for that someone: whose outfit it is. They see its picture and pieces, and nothing else of the person */
	styledFor: { id: string; name: string } | null;
	/** its owner, always; whoever made it for them, until it is approved */
	mayRemove: boolean;
	/** the conversation with the stylist it came from */
	conversationId: string | null;
};

const note = z.string().trim().max(400);

/** Keeps an outfit laid flat. It costs nothing. */
export const KeepOutfit = z.object({
	slots: Slots,
	note: note.default(""),
	setting: Setting.default("studio"),
	/** for someone they dress */
	forOwner: idSchema.optional(),
});
export type KeepOutfit = z.input<typeof KeepOutfit>;

/** Makes a picture of a new outfit. The same request sent twice while the first is waiting gives the same outfit. */
export const CreateOutfit = KeepOutfit.extend({
	quality: Quality.default("medium"),
	agreedUsd,
});
export type CreateOutfit = z.input<typeof CreateOutfit>;

/** Makes the picture of an outfit kept flat, or asks again for one that failed. */
export const MakePicture = z.object({
	id: idSchema,
	quality: Quality.optional(),
	agreedUsd,
});
export type MakePicture = z.input<typeof MakePicture>;

/** From an outfit that has its picture. */
export const NewTake = z.discriminatedUnion("kind", [
	/** the same picture from another side */
	z.object({
		kind: z.literal("angle"),
		id: idSchema,
		angle: Angle,
		quality: Quality.optional(),
		agreedUsd,
	}),
	/** made again, with a note to follow */
	z.object({
		kind: z.literal("again"),
		id: idSchema,
		note: note.optional(),
		quality: Quality.optional(),
		agreedUsd,
	}),
	/** one piece redrawn in the same picture, the rest untouched (Google only: `Money.changeUsd`) */
	z.object({
		kind: z.literal("change"),
		id: idSchema,
		slot: SlotIdSchema,
		pieceId: idSchema,
		colour: z.string().max(40).optional(),
		agreedUsd,
	}),
]);
export type NewTake = z.input<typeof NewTake>;

// ---------- Collections ----------

export const COLLECTION_NAME_MAX = 60;
export type Collection = {
	id: string;
	name: string;
	createdAt: string;
	updatedAt: string;
	/** in the order they were put in */
	outfitIds: string[];
};
const collectionName = z.string().trim().min(1).max(COLLECTION_NAME_MAX);
const outfitIds = z.array(idSchema).max(500);
export const NewCollection = z.object({
	name: collectionName,
	outfitIds: outfitIds.default([]),
});
export const CollectionChange = z.object({
	id: idSchema,
	name: collectionName.optional(),
	add: outfitIds.optional(),
	remove: outfitIds.optional(),
});

// ---------- The list to buy ----------

export type ListLine = {
	pieceId: string;
	colour: { code: string; name: string; hex: string | null };
	brand: string;
	name: string;
	category: CategoryId;
	price: number | null;
	currency: string;
	/** when that price was read or typed */
	readDay: string;
	url: string | null;
	photo: PiecePhoto | null;
	/** the approved outfits that need it */
	outfitIds: string[];
	/** the day it was bought, null while it is to buy */
	boughtDay: string | null;
};

export type ShoppingList = {
	/** each piece and colour once, what they own left out; what is bought comes last */
	lines: ListLine[];
	approvedOutfits: number;
	/** the budget of the question, in the person's currency; null: no bar */
	budget: { amount: number; by: string | null; currency: string } | null;
	/** in the currency of the budget: what is left to buy, and what was bought */
	toBuy: number;
	bought: number;
	/** sums in other currencies: said beside, never converted */
	others: { currency: string; toBuy: number; bought: number }[];
	/** lines without a price: the sums do not hold them */
	unpriced: number;
};

export const Bought = z.object({
	pieceId: idSchema,
	colour: z.string().max(40),
	/** null takes it back */
	day: daySchema.nullable(),
	/** what it really cost, when it was not the price read */
	price: z.number().min(0).max(1_000_000).nullable().optional(),
});
export type Bought = z.input<typeof Bought>;
