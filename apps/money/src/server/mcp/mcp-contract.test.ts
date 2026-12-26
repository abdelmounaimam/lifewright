// The MCP contract: unknown or nested arguments refused by name, texts that point to nothing a chat does
// not have, and the fake service reading back what it wrote.

import assert from "node:assert/strict";
import { test } from "node:test";

import { at, on } from "./test-kit";

test("an unknown argument is refused with its name, never ignored", async () => {
	const c = await on(at("2026-11-20"));
	const r = await c.call("can_i_afford", { amount: 20, day: "2026-12-01" });
	assert.equal(r.error, true);
	assert.match(r.out[0] ?? "", /Invalid arguments for tool can_i_afford/);
	assert.match(r.out[0] ?? "", /"day"/);
	const ok = await c.call("can_i_afford", { amount: 20, date: "2026-12-01" });
	assert.equal(ok.error, false, ok.out[0]);
	await c.close();
});

test("nested objects are strict: an unknown key is refused by name", async () => {
	const c = await on(at("2026-12-05"));
	const move = await c.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 10, month: "2026-12" },
		reason: "cover",
	});
	assert.equal(move.error, true);
	assert.match(move.out.join(" "), /month/);
	const lines = await c.call("update_plan", {
		envelopes: [{ envelope: "personal", amount: 90, from_month: "2027-01" }],
		reason: "more",
	});
	assert.equal(lines.error, true);
	assert.match(lines.out.join(" "), /from_month/);
	await c.close();
});

test("the tools' texts never point to a card: there is none in a chat", async () => {
	// 20 Nov 2026 is short: a reserved pot paying for another envelope is refused with the move rule's words
	const c = await on(at("2026-11-20"));
	const r = await c.call("update_plan", {
		move: { from: "unexpected", to: "personal", amount: 10 },
		reason: "test",
	});
	assert.equal(r.error, true);
	const said = r.out.join(" ");
	assert.doesNotMatch(said, /card/);
	await c.close();
});

test("the fake service built from a snapshot reads back what it wrote", async () => {
	const c = await on(at("2026-12-05"));
	await c.call("update_plan", {
		envelopes: [{ envelope: "going_out", amount: 260 }],
		reason: "more outings",
	});
	const m = await c.fake.service.month("2026-12");
	const going = m.envelopes.find((e) => e.envelope === "going_out");
	assert.equal((going?.planCents ?? 0) - (going?.movedCents ?? 0), 26_000);
	const plans = await c.fake.service.plans();
	assert.equal(plans.at(-1)?.reason, "more outings");
	await c.close();
});
