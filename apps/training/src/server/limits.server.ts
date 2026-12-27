// What the coach tab may spend of the key it runs on (@lifewright/chat counts it).

import { createLimits } from "@lifewright/chat";

import { appEnv } from "#/env.server";

export const { start: startAnswer } = createLimits({
	name: "The coach",
	dailyUsd: () => appEnv.get("DAILY_USD_CAP"),
	turnUsd: () => appEnv.get("MAX_TURN_USD"),
	perHour: () => appEnv.get("MESSAGES_PER_HOUR"),
});
