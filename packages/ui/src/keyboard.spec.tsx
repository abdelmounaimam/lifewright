// The keyboard reading of the shell (keyboard.ts): when the `kb:` variant hides the tab bar.

import { expect, test, vi } from "vite-plus/test";

import { keyboardOpen, type Reading, watchKeyboard } from "./keyboard";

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
	expect(keyboardOpen(b, read({ height: 400 }))).toBe(false);
});

test("iOS: the visible box shrinks under a focused field, the layout keeps its height", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	expect(keyboardOpen(b, read({ focused: true, height: 470 }))).toBe(true);
});

test("Android: the layout itself shrinks", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	expect(
		keyboardOpen(b, read({ focused: true, height: 470, layoutHeight: 470 })),
	).toBe(true);
});

test("the first reading is taken with the keyboard already up: the screen size still tells", () => {
	const b = new Map<number, number>();
	expect(
		keyboardOpen(b, read({ focused: true, height: 470, layoutHeight: 470 })),
	).toBe(true);
});

test("just focused: open before iOS reports the new size, so the page jumps once", () => {
	const b = new Map<number, number>();
	expect(keyboardOpen(b, read({ focused: true, sinceFocus: 100 }))).toBe(true);
});

test("a hardware keyboard: focused, still full height after a second, so closed", () => {
	const b = new Map<number, number>();
	expect(keyboardOpen(b, read({ focused: true, sinceFocus: 1500 }))).toBe(
		false,
	);
});

test("Safari toolbars are not a keyboard", () => {
	const b = new Map<number, number>();
	expect(
		keyboardOpen(b, read({ focused: true, height: 714, layoutHeight: 714 })),
	).toBe(false);
});

test("pinch zoom is not a keyboard", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	expect(keyboardOpen(b, read({ focused: true, height: 300, scale: 2 }))).toBe(
		false,
	);
});

test("each orientation keeps its own baseline, and a rotation back keeps the first one", () => {
	const b = new Map<number, number>();
	keyboardOpen(b, phone);
	// landscape: iOS keeps reporting the portrait screen size
	const land = { width: 844, height: 390, layoutHeight: 390 };
	expect(keyboardOpen(b, read(land))).toBe(false);
	expect(keyboardOpen(b, read({ ...land, focused: true, height: 180 }))).toBe(
		true,
	);
	expect(b.get(844)).toBe(390);
	// back to portrait, the keyboard already up
	expect(
		keyboardOpen(b, read({ focused: true, height: 470, layoutHeight: 470 })),
	).toBe(true);
	expect(b.get(390)).toBe(844);
});

test("a window narrower than the screen (desktop) only trusts the heights it saw", () => {
	const b = new Map<number, number>();
	const desk = {
		screen: [1920, 1080] as const,
		height: 844,
		layoutHeight: 844,
	};
	expect(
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
	).toBe(false);
	expect(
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
	).toBe(true);
});

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

test("the screen keeps its shape between a press and its release", async () => {
	vi.spyOn(window, "matchMedia").mockReturnValue({
		matches: true,
	} as MediaQueryList);
	document.body.innerHTML = "<input /><button>Save</button>";
	const field = document.querySelector("input");
	const save = document.querySelector("button");
	const html = document.documentElement;
	const stop = watchKeyboard();

	field?.focus();
	expect(html.dataset.keyboard).toBe("");

	// the press takes the focus from the field
	save?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
	save?.focus();
	await frame();
	await frame();
	expect(html.dataset.keyboard).toBe("");

	save?.dispatchEvent(new Event("pointerup", { bubbles: true }));
	await frame();
	await frame();
	expect(html.dataset.keyboard).toBeUndefined();
	stop?.();
});

test("a tap that takes the focus from a field finds Save where it was", async () => {
	vi.spyOn(window, "matchMedia").mockReturnValue({
		matches: true,
	} as MediaQueryList);
	document.body.innerHTML = "<input /><button>Save</button>";
	const save = document.querySelector("button");
	const html = document.documentElement;
	const stop = watchKeyboard();
	document.querySelector("input")?.focus();

	// a finger: down and up, then the focus moves, and the click follows at once
	save?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
	save?.dispatchEvent(new Event("pointerup", { bubbles: true }));
	save?.focus();
	expect(html.dataset.keyboard).toBe("");
	await frame();
	await frame();
	expect(html.dataset.keyboard).toBeUndefined();
	stop?.();
});
