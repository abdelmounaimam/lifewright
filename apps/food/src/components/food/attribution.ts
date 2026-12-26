// The licence line shown under every product and in Settings.

import type { FoodSource } from "#/food/contract";
import { ATTRIBUTION } from "#/food/sources/attribution";

export { ATTRIBUTION };

export function attributionFor(source: FoodSource): string {
	if (source === "off") return ATTRIBUTION.off.text;
	if (source === "ciqual") return ATTRIBUTION.ciqual.text;
	return "Your own food: values as you typed them";
}
