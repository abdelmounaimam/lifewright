// Builds src/food/data/ciqual.json from the ANSES Ciqual 2025 XML tables.
//
//   node scripts/ciqual-import.mjs                 downloads the pinned files from Zenodo into a fresh temporary directory
//   node scripts/ciqual-import.mjs --from <dir>    uses files already downloaded (same names, same hashes)
//
// Source: Zenodo record 17550133 ("Ciqual French food composition table 2025", published by Ciqual, CC BY 4.0),
// the same files as the official repository (Recherche Data Gouv, DOI 10.57745/RDMHWY). Each file is checked against a pinned SHA-256 before
// it is parsed: the downloads are untrusted data and never land inside the repo.
//
// Value rules (Ciqual XML, UTF-8 with BOM in 2025; windows-1252 is decoded too for older editions):
//   "12,5"        French decimal comma          -> 12.5
//   "traces"      present in a tiny amount      -> 0
//   "< 0,5"       below the detection bound     -> 0 (not half the bound: these are tiny amounts, and 0 keeps
//                                                  totals honest; the bound is not kept in v1)
//   "-", empty, or a missing teneur              -> null (unknown, never 0)
// Energy is the EU Regulation 1169/2011 kcal column (328); when it is missing, kJ (327) / 4.184.
// Protein is "N x facteur de Jones" (25000), the column Ciqual uses in its own energy figures; N x 6.25 (25003)
// only when 25000 is missing. Carbs are "Glucides" (31000), available carbohydrates as on French labels.
// Every food has its French name and its English one, as the table gives them.
// Alcohol (60000) is kept because it counts 7 kcal/g in the 4/4/9 check.
// state comes from the French name (src/food/sources/ciqual-state.ts).

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ciqualState } from "../src/food/sources/ciqual-state.ts";

const EDITION = {
	version: "ciqual-2025",
	date: "2025-11-03",
	published: "2025-11-19",
	source: "https://zenodo.org/records/17550133",
	doi: "10.57745/RDMHWY",
	license: "CC BY 4.0",
	citation: "Anses. 2025. Ciqual French food composition table",
};

const FILES = {
	alim: {
		name: "alim_2025_11_03.xml",
		sha256: "e0b1de25b3039028205e9d54a96892e403e1b313c2efeb41180fabe132627478",
	},
	grp: {
		name: "alim_grp_2025_11_03.xml",
		sha256: "e216928be1001aed15ba1b120405b70a98145da2a1a76026d6e33542bd5e39dc",
	},
	compo: {
		name: "compo_2025_11_03.xml",
		sha256: "8c46a9032ece4eab4ffccc9dfcb0c490ec2f416aa664cc1ee013b241c6bdd4af",
	},
	const: {
		name: "const_2025_11_03.xml",
		sha256: "3a231ea3e9836e4ac0b6ff94511e010210b2523d1b8b486c6b29e211066ba3f3",
	},
};

/** Constituent codes kept, with the French label each code must still carry (fails loudly if Ciqual renumbers). */
const CONSTS = {
	kj: { code: "327", label: "Energie, Règlement UE N° 1169/2011 (kJ/100 g)" },
	kcal: {
		code: "328",
		label: "Energie, Règlement UE N° 1169/2011 (kcal/100 g)",
	},
	protein: {
		code: "25000",
		label: "Protéines, N x facteur de Jones (g/100 g)",
	},
	protein625: { code: "25003", label: "Protéines, N x 6.25 (g/100 g)" },
	carbs: { code: "31000", label: "Glucides (g/100 g)" },
	fat: { code: "40000", label: "Lipides (g/100 g)" },
	fiber: { code: "34100", label: "Fibres alimentaires (g/100 g)" },
	sugars: { code: "32000", label: "Sucres (g/100 g)" },
	satFat: { code: "40302", label: "AG saturés (g/100 g)" },
	salt: { code: "10004", label: "Sel chlorure de sodium (g/100 g)" },
	alcohol: { code: "60000", label: "Alcool (éthanol) (g/100 g)" },
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "src/food/data/ciqual.json");
const USER_AGENT = "Lifewright";

async function download(dir) {
	for (const f of Object.values(FILES)) {
		const url = `https://zenodo.org/api/records/17550133/files/${encodeURIComponent(f.name)}/content`;
		const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
		if (!res.ok) throw new Error(`${f.name}: HTTP ${res.status} from Zenodo`);
		writeFileSync(path.join(dir, f.name), Buffer.from(await res.arrayBuffer()));
		console.log(`downloaded ${f.name}`);
	}
}

function readVerified(dir, f) {
	const buf = readFileSync(path.join(dir, f.name));
	const sha = createHash("sha256").update(buf).digest("hex");
	if (sha !== f.sha256)
		throw new Error(
			`${f.name}: SHA-256 ${sha} does not match the pinned ${f.sha256}`,
		);
	return decode(buf);
}

/** UTF-8 (BOM stripped), or windows-1252 when the XML declaration says so. */
function decode(buf) {
	const head = buf.subarray(0, 120).toString("latin1");
	const enc = /encoding="([^"]+)"/i.exec(head)?.[1]?.toLowerCase() ?? "utf-8";
	const label =
		enc === "windows-1252" || enc === "iso-8859-1" ? "windows-1252" : "utf-8";
	return new TextDecoder(label).decode(buf).replace(/^﻿/, "");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s) =>
	s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e) => {
		if (e[0] === "#")
			return String.fromCodePoint(
				e[1] === "x" || e[1] === "X"
					? Number.parseInt(e.slice(2), 16)
					: Number(e.slice(1)),
			);
		return ENTITIES[e.toLowerCase()];
	});

/** The records of a flat Ciqual table: <TABLE><TAG><field> value </field>...</TAG>...</TABLE>. */
function* records(xml, tag) {
	const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
	const field = /<([a-zA-Z_]+)(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/\1>)/g;
	for (const m of xml.matchAll(re)) {
		const rec = {};
		for (const f of m[1].matchAll(field))
			rec[f[1]] = f[2] === undefined ? null : unescape(f[2]).trim();
		yield rec;
	}
}

/** A Ciqual value to a number per 100 g, following the rules in the header. */
export function parseValue(raw) {
	if (raw === null || raw === undefined) return null;
	const s = raw.trim().toLowerCase();
	if (s === "" || s === "-") return null;
	if (s === "traces") return 0;
	if (s.startsWith("<")) return 0;
	const n = Number(s.replace(/\s/g, "").replace(",", "."));
	return Number.isFinite(n) ? n : null;
}

const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const round = (n) => (n === null ? null : Math.round(n * 1000) / 1000);

async function main() {
	const args = process.argv.slice(2);
	const fromIdx = args.indexOf("--from");
	let dir;
	if (fromIdx >= 0) {
		dir = path.resolve(args[fromIdx + 1]);
	} else {
		dir = mkdtempSync(path.join(tmpdir(), "ciqual-"));
		console.log(`downloading into ${dir}`);
		await download(dir);
	}

	const constXml = readVerified(dir, FILES.const);
	const constNames = new Map();
	for (const r of records(constXml, "CONST"))
		constNames.set(r.const_code, clean(r.const_nom_fr));
	for (const [key, c] of Object.entries(CONSTS)) {
		if (constNames.get(c.code) !== c.label)
			throw new Error(
				`constituent ${c.code} (${key}) is now "${constNames.get(c.code)}", expected "${c.label}"`,
			);
	}

	const groups = new Map(); // ssgrp code -> name, grp code -> name
	for (const r of records(readVerified(dir, FILES.grp), "ALIM_GRP")) {
		groups.set(`g${r.alim_grp_code}`, clean(r.alim_grp_nom_fr));
		if (r.alim_ssgrp_nom_fr && r.alim_ssgrp_nom_fr !== "-")
			groups.set(`s${r.alim_ssgrp_code}`, clean(r.alim_ssgrp_nom_fr));
	}

	const foods = new Map();
	for (const r of records(readVerified(dir, FILES.alim), "ALIM")) {
		const code = Number(r.alim_code);
		if (!Number.isInteger(code))
			throw new Error(`bad alim_code ${r.alim_code}`);
		if (foods.has(code)) throw new Error(`duplicate alim_code ${code}`);
		const group =
			groups.get(`s${r.alim_ssgrp_code}`) ??
			groups.get(`g${r.alim_grp_code}`) ??
			null;
		foods.set(code, {
			code,
			name: clean(r.alim_nom_fr),
			nameEn: clean(r.alim_nom_eng),
			group,
			values: {},
		});
	}

	const wanted = new Map(Object.entries(CONSTS).map(([k, c]) => [c.code, k]));
	let rows = 0;
	for (const r of records(readVerified(dir, FILES.compo), "COMPO")) {
		rows++;
		const key = wanted.get(r.const_code);
		if (!key) continue;
		const food = foods.get(Number(r.alim_code));
		if (!food) throw new Error(`composition for unknown food ${r.alim_code}`);
		if (key in food.values)
			throw new Error(`duplicate value ${r.alim_code}/${r.const_code}`);
		food.values[key] = parseValue(r.teneur);
	}

	const out = [];
	for (const f of foods.values()) {
		const v = f.values;
		const kcal = v.kcal ?? (v.kj != null ? v.kj / 4.184 : null);
		out.push({
			code: f.code,
			name: f.name,
			nameEn: f.nameEn || f.name,
			group: f.group,
			kcal: round(kcal),
			protein: round(v.protein ?? v.protein625 ?? null),
			carbs: round(v.carbs ?? null),
			fat: round(v.fat ?? null),
			fiber: round(v.fiber ?? null),
			sugars: round(v.sugars ?? null),
			satFat: round(v.satFat ?? null),
			salt: round(v.salt ?? null),
			alcohol: round(v.alcohol ?? null),
			state: ciqualState(f.name, f.group),
		});
	}
	out.sort((a, b) => a.code - b.code);

	const json = { ...EDITION, foods: out };
	writeFileSync(OUT, `${JSON.stringify(json)}\n`);
	const complete = out.filter((f) =>
		[f.kcal, f.protein, f.carbs, f.fat].every((x) => x !== null),
	).length;
	console.log(
		`${out.length} foods (${complete} with the four macros) from ${rows} composition rows -> ${path.relative(ROOT, OUT)}`,
	);
}

if (
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	main().catch((e) => {
		console.error(e.message);
		process.exit(1);
	});
}
