import assert from "node:assert/strict";
import { test } from "node:test";

import { type HNode, rehypeAnswer, smartQuotes } from "./rehype-answer.ts";

const cite = (t: string): HNode => ({
	type: "element",
	tagName: "a",
	properties: { href: `https://cite.invalid/abcdefghijk/${t}` },
	children: [],
});

test("the last word and its punctuation are wrapped with the chip in a nowrap span", () => {
	const p: HNode = {
		type: "element",
		tagName: "p",
		children: [
			{ type: "text", value: "lunges and slow step-ups.⁠" },
			cite("13:09"),
			{ type: "text", value: " Avoid it." },
		],
	};
	rehypeAnswer()({ type: "root", children: [p] });
	assert.equal(p.children?.[0].value, "lunges and slow ");
	const glue = p.children?.[1];
	assert.deepEqual(glue?.properties, { className: ["cite-glue"] });
	assert.equal(glue?.children?.[0].value, "step-ups.⁠");
	assert.equal(glue?.children?.[1].tagName, "a");
});

test("a titled chip is glued to the word before it and to the period after it", () => {
	const p: HNode = {
		type: "element",
		tagName: "p",
		children: [
			{ type: "text", value: "For more, see " },
			cite("06:03"),
			{ type: "text", value: ". Then rest." },
		],
	};
	rehypeAnswer()({ type: "root", children: [p] });
	assert.equal(p.children?.[0].value, "For more, ");
	const glue = p.children?.[1];
	assert.equal(glue?.children?.[0].value, "see ");
	assert.equal(glue?.children?.[2].value, ".");
	assert.equal(p.children?.[2].value, " Then rest.");
});

test("the uncited label becomes a span", () => {
	const p: HNode = {
		type: "element",
		tagName: "p",
		children: [
			{ type: "text", value: "Not from your coach directly: eat more." },
		],
	};
	rehypeAnswer()({ type: "root", children: [p] });
	assert.deepEqual(p.children?.[0].properties, { className: ["uncited"] });
	assert.equal(p.children?.[1].value, " eat more.");
});

test("straight quotes become curly, code is left alone", () => {
	assert.equal(
		smartQuotes('she said "assuming it\'s a step I can stand on."'),
		"she said “assuming it’s a step I can stand on.”",
	);
	assert.equal(
		smartQuotes("'A Month on the Stairs'"),
		"‘A Month on the Stairs’",
	);
	const code: HNode = {
		type: "element",
		tagName: "code",
		children: [{ type: "text", value: '"x"' }],
	};
	rehypeAnswer()({ type: "root", children: [code] });
	assert.equal(code.children?.[0].value, '"x"');
});

test("a paragraph that holds only a watch link becomes the link itself", () => {
	const watch: HNode = {
		type: "element",
		tagName: "a",
		properties: { href: "https://watch.invalid/abcdefghijk/02:15?c=Setup" },
		children: [{ type: "text", value: "Watch" }],
	};
	const alone: HNode = {
		type: "element",
		tagName: "p",
		children: [{ type: "text", value: "\n" }, watch],
	};
	const mixed: HNode = {
		type: "element",
		tagName: "p",
		children: [{ type: "text", value: "See " }, { ...watch }],
	};
	const root: HNode = { type: "root", children: [alone, mixed] };
	rehypeAnswer()(root);
	assert.equal(root.children?.[0], watch);
	assert.equal(root.children?.[1].tagName, "p");
});
