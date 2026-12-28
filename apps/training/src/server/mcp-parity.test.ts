// Every action of the app has a tool that exists (the type of PARITY already forces an entry per action),
// every screen's read tool exists, and every write tool of the server stands for an action.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { actions } from "#/gym/actions";

import { PARITY, READS } from "./mcp-parity";
import { PACK, PACK_TEXT } from "./pack.test-util";
import { people } from "./people.test-util";

process.env.BACKUP_TOKEN = "a-token-made-for-this-test-only-0123456789";
const { server, close } = await people("alice");
after(close);
const { toolsFor } = await import("./mcp.server");
await server.knowledge.take(
	new Request("http://localhost/api/knowledge?subject=lifting", {
		method: "PUT",
		headers: { authorization: `Bearer ${process.env.BACKUP_TOKEN}` },
		body: PACK_TEXT,
	}),
);
/** the app's own, as the assistant sees them once the app holds what a coach said */
const own = await toolsFor(await server.as("alice"));
const registered = new Set(own.map((t) => t.name));
// and the frame's (packages/app/src/server/knowledge.ts)
const { knowledgeTools } =
	await import("../../../../packages/app/src/server/knowledge");
const all = new Set([
	...registered,
	...knowledgeTools([{ subject: "lifting", about: PACK.subject } as never]).map(
		(t: { name: string }) => t.name,
	),
]);

test("every action has an entry, and its tool exists", () => {
	for (const name of Object.keys(actions))
		assert.ok(name in PARITY, `action ${name} has no PARITY entry`);
	for (const [action, tool] of Object.entries(PARITY))
		assert.ok(all.has(tool), `${action} → ${tool}: no such tool`);
});

test("every screen's read tools exist", () => {
	for (const [screen, tools] of Object.entries(READS))
		for (const t of tools)
			assert.ok(all.has(t), `${screen} → ${t}: no such tool`);
});

test("every write tool of the server stands for an action", () => {
	const covered = new Set(Object.values(PARITY));
	// tools that call an action under another tool's entry (edit_set: updateSet; revise_plan with
	// apply: applyPlan), and the draft tools: a plan draft lives on the server only (table
	// plan_drafts), the app has no draft and so no action for it
	const extra = new Set([
		"edit_set",
		"propose_plan",
		"revise_plan",
		"discard_draft",
	]);
	for (const t of own)
		assert.ok(
			t.annotations?.readOnlyHint || covered.has(t.name) || extra.has(t.name),
			`${t.name} is neither a read nor in PARITY`,
		);
});

test("the tappable cards stay in the app", () => {
	for (const card of ["ask_questions", "offer_exercises"])
		assert.ok(!registered.has(card), card);
});
