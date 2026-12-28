import type { Family, Sort } from "#/lib/contract";

// The words and the swatches of the filters. What they mean is in src/rack/search.ts, which the assistant's tools use too.

export const FAMILY_LABEL: Record<Family, string> = {
	black: "Black",
	grey: "Grey",
	white: "White",
	beige: "Beige",
	brown: "Brown",
	blue: "Blue",
	green: "Green",
	red: "Red & pink",
	other: "Other",
};

/** The square chip of each family in the filter sheet: colours of clothes, the same in light and dark. */
export const FAMILY_SWATCH: Record<Family, string> = {
	black: "#111111",
	grey: "#8c8c8c",
	white: "#f1ede4",
	beige: "#cbb59a",
	brown: "#6a4a34",
	blue: "#2c3d64",
	green: "#5b6a45",
	red: "#a33540",
	other: "conic-gradient(#d9a53b, #c8623a, #8a5aa8, #d9a53b)",
};

export const SORT_LABEL: Record<Sort, string> = {
	featured: "Newest",
	"price-asc": "Price ↑",
	"price-desc": "Price ↓",
};
