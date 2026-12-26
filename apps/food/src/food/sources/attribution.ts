// The licence lines of the food data. A module of its own, with no data import, so screens can use it
// without shipping the Ciqual table to the phone. Keep it in step with src/food/data/ciqual.json
// (a test checks it).
export const ATTRIBUTION = {
	off: {
		name: "Open Food Facts",
		text: "Food data: Open Food Facts (ODbL)",
		url: "https://world.openfoodfacts.org",
		license: "ODbL 1.0",
		licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
	},
	ciqual: {
		name: "Ciqual (ANSES)",
		text: "Generic foods: ANSES Ciqual 2025 food composition table (CC BY 4.0)",
		version: "ciqual-2025",
		revision: "2025-11-03",
		url: "https://zenodo.org/records/17550133",
		doi: "10.57745/RDMHWY",
		license: "CC BY 4.0",
		licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
		citation: "Anses. 2025. Ciqual French food composition table",
	},
} as const;
