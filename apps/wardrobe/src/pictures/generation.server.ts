// One picture, from its row to the picture that is kept. What was billed is written the moment the service answers,
// before anything else can fail. The queue calls this and nothing else does.

import { eq } from "drizzle-orm";
import sharp from "sharp";

import { outfits } from "#/db/schema";
import { drawOutfit } from "#/demo/drawings.server";
import { appEnv, mockPictures, pictureProvider } from "#/env.server";
import { dresses } from "#/friends/access.server";
import { personModeOf, usablePhoto } from "#/profile/contract";
import { profileOf } from "#/profile/profile.server";
import type { Picture } from "#/rack/contract";
import { rackOf } from "#/rack/rack.server";
import type { Me } from "#/server/me";

import { keepPicture } from "./files.server";
import { findMarkers, findWhole, maskOf } from "./markers.server";
import { moneyOf, priceOf } from "./money.server";
import {
	buildChangePrompt,
	buildPrompt,
	promptImages,
	type PromptInput,
	type PromptPiece,
} from "./prompt";
import {
	type Bytes,
	draw,
	type Drawn,
	imageModel,
	ProviderError,
} from "./providers.server";
import { refusal } from "./refuse";

export type Job = typeof outfits.$inferSelect;

const FILE_MAX = 9_500_000;
/** The most pixels of a picture that is changed under a mask: 2K. */
const MASK_PIXELS = 1664 * 2496;

/** As the service gave it, unless it is too heavy to keep: then the same in JPEG. */
async function light({ type, bytes }: Bytes): Promise<Uint8Array> {
	if (type === "image/jpeg" && bytes.length <= FILE_MAX) return bytes;
	for (const quality of [94, 88, 80]) {
		const jpeg = await sharp(bytes)
			.flatten({ background: "#ffffff" })
			.jpeg({ quality })
			.toBuffer();
		if (jpeg.length <= FILE_MAX) return jpeg;
	}
	throw new Error("the picture is too heavy to keep");
}

/** The words of an outfit that a picture is made from, and nothing of them comes from anywhere else. */
type Asked = Pick<
	Job,
	"pieces" | "slots" | "note" | "setting" | "angle" | "usesParent"
>;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Everything the prompt is written from, for a picture asked now: `refusal` reads it, then the prompt is made of this very
 * object. Asked when the person taps, and again when the picture is made.
 */
export async function inputOf(owner: Me, o: Asked) {
	const profile = await profileOf(owner).read();
	const { street } = await profileOf(owner).choices();
	const photos = profile.photos.filter(usablePhoto);
	const rows = await rackOf(owner).rows(
		owner.owner,
		o.pieces.map((p) => p.pieceId),
	);
	const { measurements } = profile;
	return {
		photos,
		refSlots: photos.map((p) => p.slot),
		pieces: o.pieces.map((p): PromptPiece => {
			// what the piece says today of its shape; what the outfit was made of (its name, its colour, its photo) stays
			const row = rows.find((r) => r.id === p.pieceId);
			return {
				slot: p.slot,
				category: p.category,
				brand: oneLine(p.brand),
				name: oneLine(p.name),
				material: oneLine(row?.material ?? ""),
				fit: oneLine(row?.fit ?? ""),
				visual: oneLine(row?.visual ?? ""),
				colour: { ...p.colour, name: oneLine(p.colour.name) },
				ownPhoto: p.ownPhoto,
				photo: p.photo ? p.photo.kind : undefined,
			};
		}),
		slots: o.slots,
		person: {
			...profile,
			measurements: {
				...measurements,
				words: measurements.words && oneLine(measurements.words),
			},
		},
		note: oneLine(o.note),
		setting: o.setting,
		street: oneLine(street),
		angle: o.angle,
		hasParent: o.usesParent,
	} satisfies PromptInput & { photos: unknown };
}

class NotDrawn extends Error {
	readonly kind = "not_drawn";
}
/** The person ended it while the picture waited: their photos are not read. */
export class NoLongerDressed extends Error {}

/**
 * Makes the picture of `job` with the photos and the profile of `owner`, on the key and in the month of `maker` (the
 * same person, or someone who dresses them). An error says why there is none: `failureOf` reads it.
 */
export async function makePicture(job: Job, owner: Me, maker: Me) {
	const stillDressed = async () => {
		if (maker.owner !== owner.owner && !(await dresses(maker, owner.owner)))
			throw new NoLongerDressed("they do not dress this person any more");
	};
	await stillDressed();
	const { photos, ...input } = await inputOf(owner, job);
	const mode = personModeOf(input.refSlots);
	// the last word before anything leaves, on the words that leave
	const against = refusal(input);
	if (against) throw new NotDrawn("the app does not draw these words");

	const read = async (id: string | undefined): Promise<Bytes> => {
		const file = id ? await owner.files.read(id) : null;
		if (!file) throw new Error("a photo of this outfit is missing");
		return file;
	};
	const parentOf = async (): Promise<Picture> => {
		const [parent] = job.parentId
			? await owner.db
					.select({ picture: outfits.picture })
					.from(outfits)
					.where(eq(outfits.id, job.parentId))
			: [];
		if (!parent?.picture)
			throw new Error("the picture it was made from is missing");
		return parent.picture;
	};

	/** One picture asked of the service, and counted: at the price expected when nothing says what it cost. */
	const paid = async (ask: () => Promise<Drawn>) => {
		const bill = (usd: number | null) =>
			moneyOf(maker).spent({
				what: "picture",
				about: job.id,
				model: mockPictures() ? "drawn" : imageModel(),
				usd,
				expected: job.expectedUsd ?? priceOf(job.quality),
			});
		await stillDressed();
		try {
			const made = await ask();
			await bill(made.usd);
			return made.picture;
		} catch (err) {
			if (err instanceof ProviderError) await bill(err.usd);
			throw err;
		}
	};

	let made: Bytes;
	if (mockPictures()) {
		made = await paid(async () => {
			await new Promise((r) =>
				setTimeout(r, appEnv.get("IMAGE_MOCK_DELAY_MS")),
			);
			if (Math.random() < appEnv.get("IMAGE_MOCK_FAIL_RATE"))
				throw new ProviderError("a drawn failure: timeout", 0);
			return {
				picture: {
					type: "image/jpeg",
					bytes: await drawOutfit(
						job.pieces.map((p) => ({
							category: p.category,
							hex: p.colour.hex,
						})),
						{
							outerOpen: job.slots.outerOpen,
							angle: job.angle,
							street: job.setting === "street",
						},
					),
				},
				// nobody pays it; the screens and the limit work as with a key
				usd: Math.round((job.expectedUsd ?? 0) * 900) / 1000,
				model: "drawn",
			};
		});
	} else if (job.changedSlot) {
		if (pictureProvider() !== "google")
			throw new Error("only Google changes one piece of a picture");
		const at = job.pieces.findIndex((p) => p.slot === job.changedSlot);
		const [piece, kept] = [input.pieces[at], job.pieces[at]];
		if (!piece || !kept) throw new Error(`nothing in ${job.changedSlot}`);
		const parent = await parentOf();
		const scale = Math.min(
			1,
			Math.sqrt(MASK_PIXELS / Math.max(1, parent.w * parent.h)),
		);
		const base = await sharp((await read(parent.id)).bytes)
			.autoOrient()
			.resize({ width: Math.round(parent.w * scale) })
			.png()
			.toBuffer({ resolveWithObject: true });
		// what is worn there in the picture now, which is not the new piece
		const [before] = await owner.db
			.select({ pieces: outfits.pieces })
			.from(outfits)
			.where(eq(outfits.id, job.parentId ?? ""));
		const worn = before?.pieces.find((p) => p.slot === job.changedSlot);
		const boxes = await findWhole(maker, job.id, base.data, worn ?? kept);
		if (!boxes.length)
			throw new Error("no image: the piece to change was not found in it");
		made = await paid(async () =>
			draw({
				prompt: buildChangePrompt({
					piece,
					mode,
					gender: input.person.gender,
					pieces: input.pieces,
					outerOpen: job.slots.outerOpen,
				}),
				pictures: [
					{ type: "image/png", bytes: base.data },
					...(kept.photo ? [await read(kept.photo.id)] : []),
				],
				mask: {
					type: "image/png",
					bytes: await maskOf(base.info.width, base.info.height, boxes),
				},
				quality: "medium",
			}),
		);
	} else {
		const pictures: Bytes[] = [];
		for (const image of promptImages(input))
			pictures.push(
				await read(
					image.role === "parent"
						? (await parentOf()).id
						: image.role === "reference"
							? photos.find((p) => p.slot === image.slot)?.picture?.id
							: job.pieces[image.index]?.photo?.id,
				),
			);
		made = await paid(() =>
			draw({ prompt: buildPrompt(input), pictures, quality: job.quality }),
		);
	}

	const bytes = await light(made);
	const picture = await keepPicture(owner, bytes);
	return {
		picture,
		mode,
		hotspots: await findMarkers(maker, job.id, bytes, job.pieces),
	};
}
