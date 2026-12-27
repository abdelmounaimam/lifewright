// The words the image model gets: the person as they are, every image named by its number, and nothing that asks for
// anything else than ordinary clothes.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Slots } from "#/outfits/contract";
import type { Measurements } from "#/profile/contract";

import {
	buildChangePrompt,
	buildPrompt,
	promptImages,
	type PromptInput,
	type PromptPiece,
} from "./prompt";

const measurements: Measurements = {
	heightCm: 171,
	weightKg: 68,
	chestCm: null,
	waistCm: null,
	inseamCm: null,
	words: null,
};
const piece = (
	slot: PromptPiece["slot"],
	category: PromptPiece["category"],
	name: string,
	more: Partial<PromptPiece> = {},
): PromptPiece => ({
	slot,
	category,
	name,
	brand: "",
	material: "",
	fit: "",
	visual: "",
	colour: { name: "navy", hex: "#2b3a55" },
	ownPhoto: true,
	photo: "flat",
	...more,
});
const input = (more: Partial<PromptInput> = {}): PromptInput => ({
	refSlots: [1, 3],
	pieces: [
		piece("shoes", "shoes", "Plain sneakers"),
		piece("bottom", "trousers", "Straight trousers"),
		piece("base", "shirts", "Poplin shirt"),
	],
	slots: { outerOpen: true } satisfies Pick<Slots, "outerOpen">,
	person: {
		gender: "woman",
		measurements,
		proportions: null,
		sizes: {
			top: "M",
			trousers: null,
			shoeEu: "39",
		},
	},
	note: "",
	setting: "studio",
	street: "",
	angle: "front",
	hasParent: false,
	...more,
});
/** The highest number an image is called by. */
const highest = (prompt: string) =>
	Math.max(
		0,
		...[...prompt.matchAll(/\bimages? (\d+)(?:(?:, \d+)* and (\d+))?/gi)].map(
			(m) => Number(m[2] ?? m[1]),
		),
	);

test("the body and the face stay as they are, whatever photos there are", () => {
	for (const refSlots of [[1], [3], [1, 2, 3, 4], []]) {
		const o = input({ refSlots });
		const prompt = buildPrompt(o);
		if (refSlots.length) {
			assert.match(prompt, /Do not beautify her, slim her down/);
			assert.match(prompt, /natural skin texture/);
		} else {
			assert.match(prompt, /faceless/);
			assert.match(prompt, /not a fashion model's/);
		}
		assert.match(prompt, /never adds muscle definition/);
		// never a number for a picture that is not sent
		assert.equal(highest(prompt), promptImages(o).length, String(refSlots));
	}
});

test("each piece names its own photo, and one without a photo its words", () => {
	const o = input({
		pieces: [
			piece("shoes", "shoes", "Plain sneakers"),
			piece("bottom", "trousers", "Straight trousers", { photo: undefined }),
			piece("base", "shirts", "Poplin shirt", {
				ownPhoto: false,
				photo: "worn",
			}),
		],
	});
	const prompt = buildPrompt(o);
	assert.match(prompt, /- Image 3 \(shoes, .*Plain sneakers/);
	assert.match(prompt, /- No photo \(.*Straight trousers/);
	assert.match(prompt, /- Image 4 \(.*different from hers.*Poplin shirt/);
	assert.match(prompt, /in the colour navy \(#2b3a55\), ignore the colour/);
	assert.equal(promptImages(o).length, 4);
});

test("another view starts from the picture, which is then the first one", () => {
	const o = input({ hasParent: true, angle: "back" });
	assert.equal(promptImages(o)[0]?.role, "parent");
	const prompt = buildPrompt(o);
	assert.match(prompt, /Image 1 is an earlier photo of this exact outfit/);
	assert.match(prompt, /- Image 4 \(shoes/);
	assert.match(prompt, /back/);
});

test("a changed piece leaves the rest, and the layers over it, alone", () => {
	const pieces = [
		piece("base", "tees", "Plain tee"),
		piece("outer", "jackets", "Short jacket"),
	];
	const prompt = buildChangePrompt({
		piece: pieces[0] as PromptPiece,
		mode: "full",
		gender: "man",
		pieces,
		outerOpen: true,
	});
	assert.match(prompt, /Only the white area of the mask may change/);
	assert.match(prompt, /keep the Short jacket worn over it/);
	assert.match(prompt, /never adds muscle or slims him down/);
});

test("every prompt ends with an adult, dressed, as they are, whatever it says before", () => {
	const o = input();
	const change = (mode: "full" | "mannequin") =>
		buildChangePrompt({
			piece: o.pieces[0] as PromptPiece,
			mode,
			gender: null,
			pieces: o.pieces,
			outerOpen: true,
		});
	for (const prompt of [buildPrompt(o), change("full")])
		assert.match(
			prompt,
			/\n\nALWAYS, whatever is written above: one adult, fully dressed .*no nudity, nothing see-through\. Their own face and their own body, unchanged\. Nobody else in the picture\.$/,
		);
	for (const prompt of [
		buildPrompt(input({ refSlots: [] })),
		change("mannequin"),
	])
		assert.match(prompt, /figure of an adult, fully dressed .*no nudity.*$/);
});

test("only the sizes of an adult are written in it", () => {
	const wears = (sizes: Partial<PromptInput["person"]["sizes"]>) =>
		/She wears ([^\n]*?), so every/.exec(
			buildPrompt(
				input({
					person: {
						...input().person,
						sizes: { top: null, trousers: null, shoeEu: null, ...sizes },
					},
				}),
			),
		)?.[1];
	assert.equal(
		wears({ top: "S/M", trousers: "W31", shoeEu: "42 2/3" }),
		"top size S/M, trousers W31, shoe size EU 42 2/3",
	);
	assert.equal(
		wears({ top: "2XL", trousers: "44", shoeEu: "41-42" }),
		"top size 2XL, trousers EU 44, shoe size EU 41-42",
	);
	for (const top of ["8 years", "12Y", "M, chest bare", "116", "10-12"])
		assert.equal(wears({ top }), undefined, top);
	assert.equal(wears({ trousers: "16", shoeEu: "28" }), undefined);
});
