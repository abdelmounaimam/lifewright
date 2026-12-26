#!/usr/bin/env node
// Compares two capture folders (capture.mjs), pixel by pixel: one line per capture, identical or the
// number of differing pixels. Exit code 1 on any difference, a missing capture or a size change.
//
//   node tools/screens/diff.mjs <before folder> <after folder> [--out <diff folder>]
//
// A difference writes <out>/<capture>.png (pixelmatch: differing pixels in red). Strict on purpose:
// any pixel whose color changed counts, antialiasing included.

import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: { out: { type: "string" } },
});
if (positionals.length !== 2) {
	console.error(
		"usage: diff.mjs <before folder> <after folder> [--out <diff folder>]",
	);
	process.exit(2);
}
const [before, after] = positionals.map((p) => path.resolve(p));
const out = path.resolve(args.out ?? path.join(after, "..", "diff"));

const pngs = (dir) =>
	existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".png")) : [];
const names = [...new Set([...pngs(before), ...pngs(after)])].sort((a, b) =>
	a.localeCompare(b),
);
if (!names.length) {
	console.error("no capture found");
	process.exit(2);
}

let failed = 0;
for (const name of names) {
	const a = path.join(before, name);
	const b = path.join(after, name);
	if (!existsSync(a) || !existsSync(b)) {
		console.log(`${name}: missing in ${existsSync(a) ? "after" : "before"}`);
		failed++;
		continue;
	}
	const imgA = PNG.sync.read(readFileSync(a));
	const imgB = PNG.sync.read(readFileSync(b));
	if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
		console.log(
			`${name}: size ${imgA.width}x${imgA.height} before, ${imgB.width}x${imgB.height} after`,
		);
		failed++;
		continue;
	}
	const { width, height } = imgA;
	const diff = new PNG({ width, height });
	const pixels = pixelmatch(imgA.data, imgB.data, diff.data, width, height, {
		threshold: 0,
		includeAA: true,
	});
	if (pixels === 0) {
		console.log(`${name}: identical`);
		continue;
	}
	failed++;
	mkdirSync(out, { recursive: true });
	writeFileSync(path.join(out, name), PNG.sync.write(diff));
	console.log(`${name}: ${pixels} pixels differ`);
}
console.log(
	failed
		? `${failed} of ${names.length} captures differ (diff images in ${out})`
		: `${names.length} captures identical`,
);
process.exit(failed ? 1 : 0);
