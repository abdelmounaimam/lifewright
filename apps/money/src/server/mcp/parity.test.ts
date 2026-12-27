// The tools only call methods the FinanceService contract has, a tool that writes is annotated as a write,
// every write of the contract has its tool (or a reason to stay in the app), and every screen's numbers
// have a read tool.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { READS, SERVICE_METHODS, type ServiceMethod, WRITES } from "./parity";
import { connect, toolsOf } from "./test-kit";
import { createFakeService, SAMPLE_ARGS } from "./tools/fake-service";

const here = import.meta.dirname;
const TOOLS = toolsOf(createFakeService());
const names = new Set(TOOLS.map((t) => t.name));
const finance = TOOLS.filter((t) => t.name !== "get_status");
const isWrite = (m: string) => SERVICE_METHODS[m as ServiceMethod] === "write";

/** What each tool calls on the service, over all its sample calls. */
async function callsByTool() {
	const out = new Map<string, Set<string>>();
	for (const t of finance) {
		const seen = new Set<string>();
		for (const args of SAMPLE_ARGS[t.name] ?? []) {
			const c = await connect();
			const r = await c.call(t.name, args);
			assert.ok(!r.error, `${t.name}: ${r.out.join()}`);
			for (const m of c.fake.calls) seen.add(m);
			await c.close();
		}
		out.set(t.name, seen);
	}
	return out;
}

test("SERVICE_METHODS is exactly the FinanceService of the contract", () => {
	const src = fs.readFileSync(
		path.join(here, "../../finance/contract.ts"),
		"utf8",
	);
	const body =
		/export interface FinanceService \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? "";
	const declared = [...body.matchAll(/^\t(\w+)\(/gm)].map((m) => m[1]).sort();
	assert.ok(declared.length > 20, "contract not parsed");
	assert.deepEqual(Object.keys(SERVICE_METHODS).sort(), declared);
});

test("the tools' source calls only contract methods", () => {
	const dir = path.join(here, "tools");
	for (const f of fs
		.readdirSync(dir)
		.filter((f) => f.endsWith(".ts") && f !== "fake-service.ts")) {
		const src = fs.readFileSync(path.join(dir, f), "utf8");
		for (const m of src.matchAll(/\bsvc\.(\w+)\(/g))
			assert.ok(
				(m[1] ?? "") in SERVICE_METHODS,
				`${f} calls svc.${m[1]}, not in the contract`,
			);
	}
});

test("a tool that writes is annotated WRITE, a READ tool never writes", async () => {
	const calls = await callsByTool();
	for (const t of finance) {
		const used = [...(calls.get(t.name) ?? [])];
		assert.ok(used.length, `${t.name} never calls the service`);
		for (const m of used)
			assert.ok(m in SERVICE_METHODS, `${t.name} calls ${m}`);
		const writes = used.filter(isWrite);
		if (writes.length) {
			assert.equal(
				t.annotations?.readOnlyHint,
				false,
				`${t.name} calls ${writes.join(",")} but is not annotated as a write`,
			);
			// only the one that removes a written line destroys anything
			assert.equal(
				t.annotations?.destructiveHint,
				writes.includes("removeLines"),
				t.name,
			);
		} else
			assert.equal(
				t.annotations?.readOnlyHint,
				true,
				`${t.name} writes nothing but is not READ`,
			);
	}
});

test("every write of the contract: its tool calls it, or it stays in the app with a reason", async () => {
	const calls = await callsByTool();
	for (const [method, p] of Object.entries(WRITES)) {
		assert.ok(isWrite(method), `${method} is not a write`);
		if ("tool" in p) {
			assert.ok(names.has(p.tool), `${method} → ${p.tool}: no such tool`);
			assert.ok(
				calls.get(p.tool)?.has(method),
				`${p.tool} never calls ${method}`,
			);
		} else {
			assert.ok(
				p.appOnly.length > 20,
				`${method}: say why it stays in the app`,
			);
			for (const [tool, used] of calls)
				assert.ok(
					!used.has(method),
					`${tool} calls ${method}, listed as app only`,
				);
		}
	}
	for (const m of Object.keys(SERVICE_METHODS).filter(isWrite))
		assert.ok(m in WRITES, `${m} missing from WRITES`);
});

test("every screen's read tools exist, and every read tool serves a screen", () => {
	const listed = new Set(Object.values(READS).flat());
	for (const [screen, tools] of Object.entries(READS))
		for (const t of tools)
			assert.ok(names.has(t), `${screen} → ${t}: no such tool`);
	for (const t of TOOLS.filter((t) => t.annotations?.readOnlyHint))
		assert.ok(listed.has(t.name), `${t.name} serves no screen in READS`);
});
