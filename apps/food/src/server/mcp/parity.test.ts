// The tools only call methods the FoodService contract has, a tool that writes is
// annotated as a write (and as destructive when it can delete), every write of the contract has its
// tool (or a reason to stay in the app), and every screen's numbers have a read tool. What each tool
// calls is traced on a fake service, so a new write without a mapping fails here.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
	READS,
	SERVICE_METHODS,
	type ServiceMethod,
	WRITES,
} from "./parity.ts";
import { ROBIN } from "./test-kit.ts";
import { TOOLS } from "./tools.ts";
import {
	createFakeService,
	SAMPLE_ARGS,
	seedEntry,
} from "./tools/fake-service.ts";
import { setClock, setServiceFactory } from "./tools/service.ts";

after(() => {
	setServiceFactory(null);
	setClock(null);
});

const here = path.dirname(fileURLToPath(import.meta.url));
const names = new Set(TOOLS.map((t) => t.name));
const isWrite = (m: string) => SERVICE_METHODS[m as ServiceMethod] === "write";
const DELETES = new Set([
	"deleteEntry",
	"clearMeal",
	"deleteBatch",
	"deleteFood",
	"deleteMeal",
	"deleteWeight",
	"deleteRecipe",
]);

/** What each tool calls on the service, over all its sample calls. */
async function callsByTool() {
	setClock(() => new Date("2026-11-21T12:30:00+01:00"));
	const out = new Map<string, Set<string>>();
	for (const t of TOOLS) {
		const seen = new Set<string>();
		const samples = SAMPLE_ARGS[t.name];
		assert.ok(samples?.length, `${t.name} has no SAMPLE_ARGS`);
		for (const args of samples) {
			const fake = createFakeService({ entries: [seedEntry()] });
			setServiceFactory(() => fake.service);
			const r = await t.run(args as never, ROBIN);
			assert.ok(!r.isError, `${t.name}: ${JSON.stringify(r.content)}`);
			for (const c of fake.calls) seen.add(c);
		}
		out.set(t.name, seen);
	}
	return out;
}

test("SERVICE_METHODS is exactly the FoodService of the contract", () => {
	const src = fs.readFileSync(
		path.join(here, "../../food/contract.ts"),
		"utf8",
	);
	const body =
		/export interface FoodService \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? "";
	const declared = [...body.matchAll(/^\t(\w+)\(/gm)].map((m) => m[1]).sort();
	assert.ok(declared.length > 20, "contract not parsed");
	assert.deepEqual(Object.keys(SERVICE_METHODS).sort(), declared);
});

test("the tools' source calls only contract methods", () => {
	const dir = path.join(here, "tools");
	for (const f of fs
		.readdirSync(dir)
		.filter(
			(f) =>
				f.endsWith(".ts") && f !== "fake-service.ts" && !f.endsWith(".test.ts"),
		)) {
		const src = fs.readFileSync(path.join(dir, f), "utf8");
		for (const m of src.matchAll(/\bsvc\.(\w+)\(/g))
			assert.ok(
				m[1] in SERVICE_METHODS,
				`${f} calls svc.${m[1]}, not in the contract`,
			);
	}
});

test("a tool that writes is annotated as a write, destructive when it deletes; a READ tool never writes", async () => {
	const calls = await callsByTool();
	for (const t of TOOLS) {
		const used = [...(calls.get(t.name) ?? [])];
		assert.ok(used.length, `${t.name} never calls the service`);
		const writes = used.filter(isWrite);
		if (writes.length) {
			assert.equal(
				t.annotations?.readOnlyHint,
				false,
				`${t.name} calls ${writes.join(",")} but is not a write`,
			);
			assert.equal(
				t.annotations?.destructiveHint,
				writes.some((w) => DELETES.has(w)),
				`${t.name}: destructiveHint must say whether it deletes (${writes.join(",")})`,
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
	// and no tool calls a write that WRITES maps to another tool without saying so
	for (const [tool, used] of calls)
		for (const m of [...used].filter(isWrite)) {
			const p = WRITES[m as keyof typeof WRITES];
			assert.ok("tool" in p, `${tool} calls ${m}, listed as app only`);
		}
});

test("every screen has its READS entry, its tools exist, and every read tool serves a screen", () => {
	const screens = Object.keys(READS);
	const layout = fs.readFileSync(
		path.join(here, "../../routes/_app.tsx"),
		"utf8",
	);
	const tabs = [...layout.matchAll(/^\t\tto: "([^"]+)"/gm)].map((m) => m[1]);
	assert.equal(tabs.length, 4, "the tabs were not read");
	for (const to of [...tabs, "/settings"])
		assert.ok(
			screens.some((s) => s.endsWith(`(${to})`)),
			`${to} missing from READS`,
		);
	const listed = new Set(Object.values(READS).flat());
	for (const [screen, tools] of Object.entries(READS))
		for (const t of tools)
			assert.ok(names.has(t), `${screen} → ${t}: no such tool`);
	for (const t of TOOLS.filter((t) => t.annotations?.readOnlyHint))
		assert.ok(listed.has(t.name), `${t.name} serves no screen in READS`);
});
