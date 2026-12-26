// The language the foods and the recipes are read in. The Ciqual table and the recipe book exist in
// French and in English: someone who reads French gets the French names, anyone else the English ones.
// Search matches both, whatever the language, and a food someone types themselves keeps their words.

export type FoodLanguage = "fr" | "en";

/** From a language or locale tag ("fr", "fr-CA", "de"). */
export const foodLanguageOf = (tag: string | null | undefined): FoodLanguage =>
	/^fr\b/i.test(tag ?? "") ? "fr" : "en";
