// The line under what they never eat, in Settings: what it changes, and only for the words it changes
// something for.

export function neverLine(
	said: readonly string[],
	unknown: readonly string[],
): string {
	if (said.length === 0) return "Every dish of the recipe book is shown.";
	// one answer may hold several things ("pork and eggs"): a word is lost only as unknown gives it back
	const all = unknown.length > 0 && said.every((s) => unknown.includes(s));
	if (all) return "Every dish of the recipe book is still shown.";
	return unknown.length
		? "The recipe book and the ideas leave out the dishes with it, but not for the words below."
		: "The recipe book and the ideas leave out the dishes with it. Recipes you saved stay.";
}
