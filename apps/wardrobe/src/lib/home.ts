// What every screen of the app stands on: the rack, the outfits, the collections, the person, what a picture costs,
// who dresses whom, the conversations with the stylist. The layout reads it once (src/routes/_app.tsx) and again when something changed; a screen takes its
// part with the hooks of ./data.tsx.

import { cachedRead } from "@lifewright/app/screen";

import { getStyling } from "#/friends/friends.functions";
import {
	getCollections,
	getMoney,
	getOutfits,
} from "#/outfits/outfits.functions";
import { getChoices, getProfile } from "#/profile/profile.functions";
import { getRack } from "#/rack/rack.functions";
import { getStylist } from "#/stylist/stylist.functions";

export async function readHome() {
	const [
		rack,
		outfits,
		collections,
		money,
		profile,
		choices,
		styling,
		stylist,
	] = await Promise.all([
		getRack({ data: {} }),
		getOutfits(),
		getCollections(),
		getMoney(),
		getProfile(),
		getChoices(),
		getStyling(),
		getStylist(),
	]);
	return {
		rack,
		outfits,
		collections,
		money,
		profile,
		choices,
		styling,
		stylist,
	};
}
export type Home = Awaited<ReturnType<typeof readHome>>;

/** The last answer is kept on the device: the app still opens without a signal. */
export const loadHome = () => cachedRead("home", readHome);
