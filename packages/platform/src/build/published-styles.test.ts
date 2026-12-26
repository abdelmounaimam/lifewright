import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { missingStyles } from "./published-styles";

function output(files: Record<string, string>) {
	const root = mkdtempSync(join(tmpdir(), "published-styles-"));
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), content);
	}
	return root;
}

test("a stylesheet the server names and nobody publishes is reported, once", (t) => {
	const root = output({
		"public/assets/styles-aaa.css": "",
		"public/assets/index-ccc.css": "",
		"server/index.mjs": 'const a = "/assets/index-ccc.css"',
		"server/_ssr/router.mjs": 'const css = "/assets/styles-bbb.css"',
		"server/_ssr/other.mjs": 'const css = "/assets/styles-bbb.css"',
	});
	t.after(() => rmSync(root, { recursive: true }));
	assert.deepEqual(missingStyles(join(root, "server"), join(root, "public")), [
		"/assets/styles-bbb.css",
	]);
});

test("published stylesheets, packages and other files raise nothing", (t) => {
	const root = output({
		"public/assets/styles-aaa.css": "",
		"server/index.mjs": 'const css = "/assets/styles-aaa.css"',
		"server/node_modules/x/index.mjs": '"/assets/theirs.css"',
		"server/index.mjs.map": '"/assets/old.css"',
	});
	t.after(() => rmSync(root, { recursive: true }));
	assert.deepEqual(
		missingStyles(join(root, "server"), join(root, "public")),
		[],
	);
});
