import assert from "node:assert/strict";
import { test } from "node:test";

import type { FoodState } from "../contract";
import { CIQUAL } from "./ciqual";
import { ciqualState } from "./ciqual-state";

const row = (code: number) => {
	const r = CIQUAL.foods.find((f) => f.code === code);
	assert.ok(r, `Ciqual ${code}`);
	return r;
};

test("the state read from the name", () => {
	const expected: [number, string, FoodState][] = [
		[36017, "Poulet, filet sans peau cru", "raw"],
		[36018, "Poulet, filet sans peau grillé/poêlé", "cooked"],
		[6250, "Boeuf, steak haché 5% MG cru", "raw"],
		[6251, "Boeuf, steak haché 5% MG cuit", "cooked"],
		[9810, "Pâtes sèches, standard, crues", "dry"],
		[9811, "Pâtes sèches, standard, cuites, sans sel ajouté", "cooked"],
		[9100, "Riz blanc, cru", "dry"],
		[9104, "Riz blanc, cuit, sans sel ajouté", "cooked"],
		[
			4044,
			"Frites de pommes de terre, surgelées, préfrites, pour cuisson au four",
			"frozen",
		],
		[
			4030,
			"Frites de pommes de terre, surgelées, rôties/cuites au four",
			"cooked",
		],
		[20524, "Haricot rouge, appertisé, égoutté", "drained"],
		[20503, "Haricot rouge, bouilli/cuit à l'eau", "cooked"],
		[26043, "Cabillaud, cru", "raw"],
		[26023, "Cabillaud, rôti/cuit au four", "cooked"],
	];
	for (const [code, name, state] of expected) {
		const r = row(code);
		assert.equal(r.name, name);
		assert.equal(r.state, state, `${code} ${name}`);
		assert.equal(ciqualState(r.name, r.group), state, `${code} recomputed`);
	}
});

test("names that look like a state but are not", () => {
	assert.equal(ciqualState("Camembert au lait cru ou thermisé"), null);
	assert.equal(ciqualState("Jambon cru"), null);
	assert.equal(
		ciqualState("Fromage à pâte pressée cuite (aliment moyen)"),
		null,
	);
	assert.equal(ciqualState("Petit pain grillé suédois au froment"), null);
	assert.equal(ciqualState("Biscuit sec, petit beurre"), null);
	assert.equal(ciqualState("Huile d'olive vierge extra"), null);
	assert.equal(ciqualState("Lait demi-écrémé (aliment moyen)"), null);
	assert.equal(
		ciqualState("Pain blanc précuit, à finir de cuire, préemballé"),
		null,
	);
});

test("frozen, drained, dry and fresh", () => {
	assert.equal(ciqualState("Crevette, surgelée, crue"), "frozen");
	assert.equal(
		ciqualState("Pomme de terre noisette, surgelée, à cuire"),
		"frozen",
	);
	assert.equal(
		ciqualState("Pomme de terre dauphine, surgelée, cuite"),
		"cooked",
	);
	assert.equal(ciqualState("Thon, au naturel, appertisé, égoutté"), "drained");
	assert.equal(
		ciqualState(
			"Abricot pays, au sirop, appertisé, non égoutté, prélevé à la Martinique",
		),
		null,
		"non égoutté is not drained",
	);
	assert.equal(ciqualState("Lentille verte, sèche", "légumineuses"), "dry");
	assert.equal(ciqualState("Haricot vert, cru", "légumes"), "raw");
	assert.equal(
		ciqualState("Pâtes fraîches, aux oeufs, crues", "pâtes, riz et céréales"),
		"raw",
	);
	assert.equal(ciqualState("Vermicelles de riz sèches, crues"), "dry");
	assert.equal(ciqualState("Sole, cuite à la vapeur"), "cooked");
	assert.equal(
		ciqualState("Flocons d'avoine bouillis/cuits à l'eau"),
		"cooked",
	);
});

test("every state in the table is one of the contract's", () => {
	const allowed = new Set<FoodState>([
		"raw",
		"dry",
		"cooked",
		"frozen",
		"drained",
		null,
	]);
	const counts = new Map<FoodState, number>();
	for (const f of CIQUAL.foods) {
		assert.ok(allowed.has(f.state), `${f.code} ${f.state}`);
		counts.set(f.state, (counts.get(f.state) ?? 0) + 1);
	}
	for (const s of ["raw", "dry", "cooked", "frozen", "drained"] as const)
		assert.ok((counts.get(s) ?? 0) > 20, `${s}: ${counts.get(s)}`);
});
