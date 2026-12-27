import assert from "node:assert/strict";
import { test } from "node:test";

import sharp from "sharp";

import { anchors, maskOf } from "./markers.server";

test("a marker is on its own piece, out of the way of the others", () => {
	const jacket = { id: "jacket", x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.6 };
	const shirt = { id: "shirt", x0: 0.4, y0: 0.2, x1: 0.6, y1: 0.5 };
	const at = anchors([
		jacket,
		shirt,
		{ id: "nothing", x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5 },
	]);
	const [x, y] = at.get("jacket") as [number, number];
	assert.ok(x < 0.4 || x > 0.6 || y > 0.5, `${x}, ${y} is on the shirt`);
	assert.ok(x > 0.2 && x < 0.8 && y > 0.2 && y < 0.6);
	// all of it is under the jacket: the middle is the best there is
	assert.deepEqual(at.get("shirt"), [0.5, 0.35]);
	assert.equal(at.has("nothing"), false);
});

test("the mask is white on the piece and a little around, black elsewhere", async () => {
	const { data, info } = await sharp(
		await maskOf(100, 200, [{ x0: 0.4, y0: 0.4, x1: 0.6, y1: 0.6 }]),
	)
		.greyscale()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const at = (x: number, y: number) =>
		data[(y * info.width + x) * info.channels];
	assert.deepEqual([info.width, info.height], [100, 200]);
	assert.equal(at(50, 100), 255);
	assert.equal(at(36, 76), 255);
	assert.equal(at(30, 100), 0);
	assert.equal(at(50, 60), 0);
});
