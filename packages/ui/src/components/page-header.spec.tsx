// The page title never cuts a long title on a phone: "September 2026" (the longest date title a screen
// with a switcher may show) next to three header buttons at 360 and 390px, with the base theme's type
// scale. Each app that uses the header repeats this with its own stylesheet (page-header.test.ts in
// its src/components/shell), since an app may change a size of the scale.

import { describe, expect, test } from "vite-plus/test";

import src from "./page-header.tsx?raw";

import theme from "../theme.css?raw";

/** "September 2026" in Inter semibold, tracking-tight, measured in Chromium: px per px of font size */
const SEPTEMBER_2026_PER_PX = 155.2 / 20;

/** A type scale token's size in px (`text-title` → --text-title in the theme). */
function tokenPx(cls: string) {
	const name = /^text-([a-z-]+)$/.exec(cls)?.[1];
	const rem = Number(
		new RegExp(`--text-${name}:\\s*([\\d.]+)rem;`).exec(theme)?.[1],
	);
	expect(rem, `no size for ${cls}`).toBeGreaterThan(0);
	return rem * 16;
}

describe("PageHeader", () => {
	test("a long date title fits beside three 44px header buttons at 360 and 390px", () => {
		const h1 = /<h1[\s\S]*?className="([^"]+)"/.exec(src)?.[1] ?? "";
		const row =
			/data-page-header[\s\S]*?<div className="([^"]+)"/.exec(src)?.[1] ?? "";
		const classes = h1.split(/\s+/);
		// the base size, and the step that applies from 380px
		const base = classes.find((c) => /^text-[a-z-]+$/.test(c));
		const step = classes
			.find((c) => c.startsWith("min-[380px]:text-"))
			?.replace("min-[380px]:", "");
		expect(base && step, h1).toBeTruthy();
		// no other step under 400px (it would undo the measure below)
		expect(classes.filter((c) => /^min-\[3\d\dpx\]:text/.test(c))).toHaveLength(
			1,
		);
		const gap = Number(/(?:^| )gap-(\d+)/.exec(row)?.[1]) * 4;
		expect(gap, row).toBeGreaterThan(0);
		for (const [width, cls] of [
			[360, base],
			[390, step],
		] as const) {
			// 16px gutters, prev, next and the Settings gear (44px), 6px inside a switcher
			const room = width - 2 * 16 - 3 * 44 - 6 - 2 * gap;
			const title = SEPTEMBER_2026_PER_PX * tokenPx(cls ?? "");
			expect(title, `${width}px`).toBeLessThanOrEqual(room);
		}
	});
});
