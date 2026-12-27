// Run: pnpm test. The MCP transport: tools bound to the caller, arguments checked strictly, a refusal
// told in its words and a crash as a generic one, two tools of one name refused, and /api/mcp answering only a valid token,
// at most 240 calls per label in 10 minutes. Each app tests its own tools.

import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { UserError } from "../http/server-fn-errors";
import { connectInMemory } from "../testing";
import { createToolKit, type McpTool, READ } from "./define";
import { createMcpServer } from "./server.server";

type FakeDb = { name: string };
const kit = createToolKit<FakeDb>({
	forChat: (t) => t.replaceAll("card", "advice"),
});

const echo = kit.defineTool({
	name: "echo",
	description: "Says who asks, from which database, and what.",
	inputSchema: { word: z.string() },
	annotations: READ,
	run: ({ word }, ctx) =>
		kit.data(`the card says ${word} for ${ctx.label}`, { db: ctx.db.name }),
});
const boom = kit.defineTool({
	name: "boom",
	description: "Always fails.",
	inputSchema: {},
	run: () => {
		throw new Error("relation secret_table does not exist");
	},
});

const json = (
	status: number,
	body: unknown,
	headers?: Record<string, string>,
) => Response.json(body, { status, headers });
const mcp = (tools: McpTool<FakeDb>[] = [echo, boom]) =>
	createMcpServer<FakeDb>({
		name: "test",
		version: "1",
		instructions: "Be brief.",
		tools,
		getDb: async () => ({ name: "main" }),
		oauth: {
			json,
			preflight: () => new Response(null, { status: 204 }),
			labelForToken: async (auth) => (auth === "Bearer good" ? "me" : null),
			unauthorized: () => json(401, { error: "invalid_token" }),
		},
	});
const ctx = {
	label: "me",
	db: { name: "test" },
	request: new Request("http://localhost/api/mcp"),
};

test("a tool gets the caller and its arguments; answers go through forChat", async () => {
	const c = await connectInMemory(await mcp().buildServer(ctx));
	try {
		const r = await c.call("echo", { word: "hi" });
		assert.equal(r.error, false);
		assert.equal(r.out[0], "the advice says hi for me");
		assert.deepEqual(JSON.parse(r.out[1] ?? "null"), { db: "test" });
		assert.equal(c.client.getInstructions(), "Be brief.");
	} finally {
		await c.close();
	}
});

test("an unknown argument is refused with its name; a crash is a generic refusal", async () => {
	const c = await connectInMemory(await mcp().buildServer(ctx));
	const error = console.error;
	console.error = () => {};
	try {
		const extra = await c.call("echo", { word: "hi", q: "x" });
		assert.equal(extra.error, true);
		assert.match(extra.out.join(" "), /q/);
		const crash = await c.call("boom");
		assert.equal(crash.error, true);
		assert.deepEqual(crash.out, [
			"boom failed on the server. Try again later.",
		]);
	} finally {
		console.error = error;
		await c.close();
	}
});

test("a refusal written for the person reaches the model, in its words", async () => {
	const refuse = kit.defineTool({
		name: "refuse",
		description: "Always refuses.",
		inputSchema: {},
		run: () => {
			throw new UserError("invalid", "Choose one of the times.");
		},
	});
	const limit = kit.defineTool({
		name: "limit",
		description: "Checks what it was given once more.",
		inputSchema: { word: z.string() },
		run: ({ word }) =>
			kit.text(z.string().max(3, "At most 3 letters").parse(word)),
	});
	const c = await connectInMemory(await mcp([refuse, limit]).buildServer(ctx));
	try {
		const said = await c.call("refuse");
		assert.deepEqual(said, { error: true, out: ["Choose one of the times."] });
		const long = await c.call("limit", { word: "long" });
		assert.deepEqual(long, { error: true, out: ["At most 3 letters"] });
	} finally {
		await c.close();
	}
});

test("two tools of one name are refused", async () => {
	await assert.rejects(
		mcp([echo, echo]).buildServer(ctx),
		/two tools named echo/,
	);
});

test("/api/mcp: a valid token only, and a ceiling of calls per label", async () => {
	const { handleMcp } = mcp();
	const call = (auth?: string) =>
		handleMcp(
			new Request("http://localhost/api/mcp", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
					...(auth ? { authorization: auth } : {}),
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			}),
		);
	assert.equal((await call()).status, 401);
	assert.equal((await call("Bearer bad")).status, 401);
	const ok = await call("Bearer good");
	assert.equal(ok.status, 200);
	assert.equal(ok.headers.get("access-control-allow-origin"), "*");
	const listed = (await ok.json()) as { result: { tools: { name: string }[] } };
	assert.deepEqual(
		listed.result.tools.map((t) => t.name),
		["echo", "boom"],
	);
	for (let i = 1; i < 240; i++) await call("Bearer good");
	const over = await call("Bearer good");
	assert.equal(over.status, 429);
	assert.equal(over.headers.get("retry-after"), "60");
	const options = await handleMcp(
		new Request("http://localhost/api/mcp", { method: "OPTIONS" }),
	);
	assert.equal(options.status, 204);
});
