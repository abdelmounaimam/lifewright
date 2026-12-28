// The connector on the app's own database: who the person is decides which tools and which words the assistant gets.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { connectTools } from "@lifewright/app/testing";

import { server } from "#/server/app.server";
import { financeOf } from "#/server/finance/service.server";

import { SAMPLE_ARGS } from "./tools/fake-service";

after(server.closeDb);
// the demo: every tool has something to answer
process.env.BANK_PROVIDER ??= "mock";

test("get_status answers with a healthy database and the bank's state", async () => {
	const c = await connectTools(server, "alex");
	try {
		const { tools } = await c.client.listTools();
		assert.ok(tools.some((t) => t.name === "get_status"));
		const r = await c.call("get_status");
		assert.equal(r.error, false, r.out.join());
		assert.equal(JSON.parse(r.out[1] ?? "{}").database, "ok");
		assert.equal(JSON.parse(r.out[1] ?? "{}").signedInAs, "alex");
	} finally {
		await c.close();
	}
});

/** Everything the assistant is given about the app before asking anything, and what every read tool answers. */
async function heard(owner: string) {
	const c = await connectTools(server, owner);
	try {
		const { tools } = await c.client.listTools();
		const given = JSON.stringify([c.client.getInstructions(), tools]);
		const answers: string[] = [];
		for (const t of tools)
			if (t.annotations?.readOnlyHint && t.name !== "get_status")
				for (const args of SAMPLE_ARGS[t.name] ?? []) {
					const r = await c.call(t.name, args);
					assert.equal(r.error, false, `${t.name}: ${r.out[0]}`);
					answers.push(...r.out);
				}
		return { names: tools.map((t) => t.name), given, answers };
	} finally {
		await c.close();
	}
}

test("no loan, no zakat, no vouchers, no rule against interest: not a word of them anywhere", async () => {
	const { names, given, answers } = await heard("alex");
	assert.ok(!names.includes("get_zakat"));
	assert.equal(names.length, 15);
	// the one rule everybody gets
	const rule = "Never push a loan, a credit nor a named product.";
	assert.ok(given.includes(rule));
	const said = [given, ...answers].join("\n").replaceAll(rule, "");
	for (const word of [
		/zakat|nisab|hawl/i,
		/\bloan|lender|\brepa(y|id)/i,
		/voucher/i,
		/interest[- ]free|against interest|no interest/i,
	])
		assert.doesNotMatch(said, word);
});

test("who has a loan, vouchers and these rules gets the tools, the arguments and the words for them", async () => {
	const svc = financeOf(await server.as("sam"));
	await svc.updateSettings({
		mealVouchersMonthlyCents: 9_000,
		rules: { interestFree: true, zakat: true },
		loan: { name: "Robin", initialCents: 80_000, matchers: ["Robin"] },
	});
	const { names, given, answers } = await heard("sam");
	assert.ok(names.includes("get_zakat"));
	for (const word of [
		"zakat",
		"the loan (Robin)",
		"repays_loan",
		"meal_vouchers",
		"never suggest anything with interest",
	])
		assert.ok(given.includes(word), word);
	assert.ok(answers.join().includes("Robin"));
	// the other person still hears nothing of it
	assert.ok(!(await heard("alex")).given.includes("Robin"));
});
