// A file of the bank read by the assistant: who sorts each shop, what is kept for the next file, a refund, and
// two equal payments split over two calls. An invented barista of Montréal, with the shops of a real street.

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import type { CategoryCode } from "#/bank/categorize";
import { categorize } from "#/bank/categorize";
import { cleanMerchant, merchantKey } from "#/bank/merchant";
import { engine } from "#/finance/engine";
import { server } from "#/server/app.server";
import { on } from "#/server/mcp/test-kit";

import { createFinanceService } from "./core.server";
import { person } from "./test-kit";

delete process.env.BANK_PROVIDER;
after(server.closeDb);

const barista = async (owner: string) => {
	const me = await person(
		owner,
		{
			monthlyPay: 1_400,
			payDay: 31,
			housing: 650,
			balance: 500,
		},
		{ currency: "CAD", locale: "fr-CA", country: "CA" },
	);
	// they started before the pay of November, and give their file on the 27th
	const from = (day: string) =>
		createFinanceService(me, {
			engine,
			now: () => new Date(`${day}T17:00:00Z`),
			cacheMs: 0,
		});
	await from("2026-11-28").today();
	return from("2026-12-27");
};
type Service = Awaited<ReturnType<typeof barista>>;
const l = (
	day: string,
	amount: number,
	label: string,
	category?: CategoryCode,
) => ({ day, amountCents: Math.round(amount * 100), label, category });
const read = (svc: Service, lines: ReturnType<typeof l>[], more = {}) =>
	svc.importLines({ lines, dryRun: false, ...more });
const all = async (svc: Service) =>
	(await svc.snapshot()).transactions.map((t) => ({
		what: t.merchant,
		as: t.category,
		cents: t.amountCents,
	}));
const as = async (svc: Service, merchant: string) => [
	...new Set(
		(await all(svc)).filter((t) => t.what === merchant).map((t) => t.as),
	),
];

describe("who sorts a shop", () => {
	test("the big names are a first guess, and a supermarket is not an underground", () => {
		const guess = (label: string) =>
			categorize({
				description: label,
				merchant: cleanMerchant(label),
				amountCents: -1_000,
				internalTransfer: false,
			}).category;
		for (const [label, want] of [
			["CARTE METRO PLUS MONTREAL", "GROCERIES"],
			["CARTE MAXI MONTREAL", "GROCERIES"],
			["CARTE PROVIGO MONTREAL", "GROCERIES"],
			["CARTE TIM HORTONS 2214", "EATING_OUT"],
			["CARTE SKIP THE DISHES", "EATING_OUT"],
			["METRO STATION LISBOA", "TRANSPORT"],
			["RATP PASS NAVIGO", "TRANSPORT"],
			// nobody knows: it is asked, never guessed
			["METRO 4512", "OTHER"],
			["LE COIN DU ROI", "OTHER"],
		])
			assert.equal(guess(label as string), want, label);
	});

	test("the dry run says each shop and who sorted it, and writes nothing", async () => {
		const svc = await barista("dry");
		await svc.recordManual({
			kind: "expense",
			day: "2026-12-01",
			amountCents: 500,
			label: "Dollarama",
			envelope: null,
			note: null,
		});
		const mine = (await svc.snapshot()).transactions[0]?.id as string;
		await svc.categorize({ txId: mine, category: "GROCERIES", always: true });
		const r = await svc.importLines({
			dryRun: true,
			lines: [
				l("2026-12-02", -20, "BAR LE STE ELISABETH", "EATING_OUT"),
				l("2026-12-03", -30, "DOLLARAMA 114", "SHOPPING"),
				l("2026-12-04", -40, "CARTE MAXI MONTREAL"),
				l("2026-12-05", -50, "SAQ 23101"),
				l("2026-12-06", -10, "SAQ 23101"),
			],
		});
		assert.deepEqual(
			r.shops.map((s) => [s.merchant, s.count, s.cents, s.category, s.by]),
			[
				["Saq", 2, -6_000, "OTHER", "nobody"],
				["Maxi Montreal", 1, -4_000, "GROCERIES", "guess"],
				["Bar le Ste Elisabeth", 1, -2_000, "EATING_OUT", "assistant"],
				["Dollarama", 1, -3_000, "GROCERIES", "person"],
			],
		);
		assert.equal((await all(svc)).length, 1);
	});

	test("what the assistant said is kept for the next file, and the person comes first", async () => {
		const svc = await barista("kept");
		await read(svc, [l("2026-12-01", -9, "SAQ 23101")]);
		assert.deepEqual(await as(svc, "Saq"), ["OTHER"]);
		await read(svc, [l("2026-12-05", -50, "SAQ 23101", "SHOPPING")]);
		// the line nobody had sorted follows
		assert.deepEqual(await as(svc, "Saq"), ["SHOPPING"]);
		const next = await read(svc, [l("2026-12-12", -20, "SAQ 23044")]);
		assert.equal(next.shops[0]?.by, "remembered");
		assert.deepEqual(await as(svc, "Saq"), ["SHOPPING"]);

		// their word, on one line and for the shop: it goes over what was said, now and later
		const one = (await svc.snapshot()).transactions.find(
			(t) => t.amountCents === -2_000,
		)?.id as string;
		await svc.categorize({ txId: one, category: "LEISURE", always: true });
		await read(svc, [l("2026-12-20", -33, "SAQ 23101", "GROCERIES")]);
		assert.deepEqual(await as(svc, "Saq"), ["LEISURE"]);
		// and a change of the settings takes nothing back
		await svc.updateSettings({ payday: { rule: 5 } });
		assert.deepEqual(await as(svc, "Saq"), ["LEISURE"]);
	});

	test("a shop with two categories in one file is not remembered as one of them", async () => {
		const svc = await barista("two");
		await read(svc, [
			l("2026-12-01", -9, "COOP UQAM", "SHOPPING"),
			l("2026-12-02", -12, "COOP UQAM", "EATING_OUT"),
		]);
		const next = await svc.importLines({
			dryRun: true,
			lines: [l("2026-12-05", -7, "COOP UQAM")],
		});
		assert.equal(next.shops[0]?.by, "nobody");
	});
});

describe("a refund goes back where it was spent", () => {
	const spent = async (svc: Service, envelope: string) =>
		(await svc.month()).envelopes.find((e) => e.envelope === envelope)
			?.spentCents;

	test("the same shop, however the bank writes it, in one file or the next", async () => {
		for (const label of [
			"REMBOURSEMENT SIMONS MONTREAL",
			"REFUND FROM SIMONS MONTREAL",
			"SIMONS MONTREAL AVOIR",
		])
			assert.equal(
				merchantKey(cleanMerchant(label)),
				merchantKey(cleanMerchant("CARTE SIMONS MONTREAL")),
				label,
			);
		const svc = await barista("refund");
		await read(svc, [
			l("2026-12-21", 45, "REMBOURSEMENT LA VIEILLE FRIPE"),
			l("2026-12-19", -89.9, "CARTE LA VIEILLE FRIPE", "SHOPPING"),
		]);
		assert.equal(await spent(svc, "personal"), 4_490);
		await read(svc, [l("2026-12-23", 10, "REMBOURSEMENT LA VIEILLE FRIPE")]);
		assert.equal(await spent(svc, "personal"), 3_490);
		// nothing came in
		assert.equal((await svc.month()).flow.inCents, 0);
	});

	test("from a shop nobody knows, it is to sort, never an income", async () => {
		const svc = await barista("refund-unknown");
		await read(svc, [l("2026-12-21", 45, "REMBOURSEMENT ZYX")]);
		assert.deepEqual(await as(svc, "Zyx"), ["OTHER"]);
		assert.equal((await svc.month()).flow.inCents, 0);
	});

	test("a loan paid back is not a refund", () => {
		assert.equal(
			categorize({
				description: "REMBOURSEMENT PRET 0042",
				amountCents: -10_000,
				internalTransfer: false,
			}).category,
			"DEBT",
		);
	});

	test("a shop that sends more than it was paid may be who employs them: asked", async () => {
		const svc = await barista("works-there");
		await read(svc, [
			l("2026-12-05", -4.75, "TIM HORTONS 2214"),
			l("2026-12-10", 670, "TIM HORTONS 2214"),
		]);
		const t = await svc.today();
		assert.ok(t.nudges.some((n) => n.rule === "P1"));
		assert.equal((await svc.month()).flow.inCents, 67_000);
		assert.equal(await spent(svc, "going_out"), 475);
	});

	test("the question on the pay comes before every warning, and the assistant is told how to answer it", async () => {
		const svc = await barista("asks-first");
		await read(svc, [
			l("2026-12-10", 670, "VIREMENT CAFE DU PARC"),
			l("2026-12-11", -700, "CARTE POULET ROUGE", "EATING_OUT"),
			l("2026-12-12", -500, "CARTE RENAUD BRAY", "SHOPPING"),
			l("2026-12-13", -600, "CARTE MAXI"),
		]);
		const { nudges } = await svc.today();
		assert.equal(nudges[0]?.rule, "P1");
		assert.ok(nudges.some((n) => n.status === "alert"));

		const assistant = await on(await svc.snapshot());
		const { out } = await assistant.call("get_overview", {});
		const [asked] = JSON.parse(String(out[1])).nudges;
		const pay = (await svc.snapshot()).transactions.find(
			(t) => t.amountCents > 0,
		);
		assert.equal(asked.rule, "P1");
		assert.equal(asked.answer_with.tool, "categorize");
		assert.equal(asked.answer_with.transaction_id, pay?.id);
		await assistant.close();
	});
});

describe("two equal payments of one day", () => {
	const coffee = l("2026-12-22", -4.75, "CARTE CAFE OLIMPICO MONTREAL");
	const coffees = async (svc: Service) => (await all(svc)).length;

	test("in one file both count, and the file read again adds none", async () => {
		const svc = await barista("coffees");
		assert.equal((await read(svc, [coffee, coffee])).newCount, 2);
		const again = await read(svc, [coffee, coffee]);
		assert.deepEqual([again.newCount, again.knownCount], [0, 2]);
		assert.equal(await coffees(svc), 2);
	});

	test("split over two calls, the second is said as a doubt, and kept when they say so", async () => {
		const svc = await barista("split");
		const other = l("2026-12-20", -18.95, "CARTE POULET ROUGE");
		await read(svc, [coffee]);
		const r = await read(svc, [coffee, other]);
		assert.deepEqual([r.newCount, r.knownCount], [1, 1]);
		assert.deepEqual(
			r.known.map((k) => [k.day, k.amountCents]),
			[["2026-12-22", -475]],
		);
		const kept = await read(svc, [coffee], { addSame: true });
		assert.equal(kept.newCount, 1);
		assert.equal(await coffees(svc), 3);
		// the whole file again: all three are known now
		const whole = await read(svc, [coffee, coffee, other]);
		assert.equal(whole.newCount, 0);
	});
});
