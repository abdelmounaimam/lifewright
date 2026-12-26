import assert from "node:assert/strict";
import { test } from "node:test";

import { keyboardOpen, type Reading } from "./keyboard.ts";

// an iPhone 13 in portrait, home-screen app, nothing focused
const phone: Reading = {
	width: 390,
	height: 844,
	scale: 1,
	layoutHeight: 844,
	screen: [390, 844],
	focused: false,
	sinceFocus: 60_000,
};
const read = (r: Partial<Reading>): Reading => ({ ...phone, ...r });

test("no field focused: no keyboard, whatever the height", () => {
	const b = new Map<number, number>();
	assert.equal(keyboardOpen(b, read({ height: 400 })), false);
});

test("iOS: the visible box shrinks under a focused field, the layout keeps its height", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	assert.equal(keyboardOpen(b, read({ focused: true, height: 470 })), true);
});

test("Android: the layout itself shrinks", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	assert.equal(
		keyboardOpen(b, read({ focused: true, height: 470, layoutHeight: 470 })),
		true,
	);
});

test("the first reading is taken with the keyboard already up: the screen size still tells", () => {
	const b = new Map<number, number>();
	assert.equal(
		keyboardOpen(b, read({ focused: true, height: 470, layoutHeight: 470 })),
		true,
	);
});

test("just focused: open before iOS reports the new size, so the page jumps once", () => {
	const b = new Map<number, number>();
	assert.equal(keyboardOpen(b, read({ focused: true, sinceFocus: 100 })), true);
});

test("a hardware keyboard: focused, still full height after a second, so closed", () => {
	const b = new Map<number, number>();
	assert.equal(
		keyboardOpen(b, read({ focused: true, sinceFocus: 1500 })),
		false,
	);
});

test("Safari toolbars are not a keyboard", () => {
	const b = new Map<number, number>();
	assert.equal(
		keyboardOpen(b, read({ focused: true, height: 714, layoutHeight: 714 })),
		false,
	);
});

test("pinch zoom is not a keyboard", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	assert.equal(
		keyboardOpen(b, read({ focused: true, height: 300, scale: 2 })),
		false,
	);
});

test("each orientation keeps its own baseline, and a rotation back keeps the first one", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	// landscape: iOS keeps reporting the portrait screen size
	const land = { width: 844, height: 390, layoutHeight: 390 };
	assert.equal(keyboardOpen(b, read(land)), false);
	assert.equal(
		keyboardOpen(b, read({ ...land, focused: true, height: 180 })),
		true,
	);
	assert.equal(b.get(844), 390);
	// back to portrait, the keyboard already up
	assert.equal(
		keyboardOpen(b, read({ focused: true, height: 470, layoutHeight: 470 })),
		true,
	);
	assert.equal(b.get(390), 844);
});

test("a window narrower than the screen (desktop) only trusts the heights it saw", () => {
	const b = new Map<number, number>();
	const desk = {
		screen: [1920, 1080] as const,
		height: 844,
		layoutHeight: 844,
	};
	assert.equal(
		keyboardOpen(
			b,
			read({
				...desk,
				focused: true,
				height: 800,
				layoutHeight: 800,
				sinceFocus: 5000,
			}),
		),
		false,
	);
	assert.equal(
		keyboardOpen(
			b,
			read({
				...desk,
				focused: true,
				height: 500,
				layoutHeight: 500,
				sinceFocus: 5000,
			}),
		),
		true,
	);
});
