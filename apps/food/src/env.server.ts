// The app's own environment variables, next to the ones every app has. The one file that reads the
// environment.

import { defineEnv, text } from "@lifewright/app/env";

export const appEnv = defineEnv({
	/** where packaged products come from: "off" (Open Food Facts, also when unset) or "mock" (some real
	 * products kept in the code, for the tests and to work without a connection) */
	FOOD_SOURCE: text(),
});
